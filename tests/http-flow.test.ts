// 실제로 실행 중인 서버에 HTTP 요청을 보내 전체 흐름을 확인한다.
//   BASE_URL=http://localhost:3100 ADMIN_PASSWORD=... DATABASE_PATH=<서버와 같은 DB 파일> npm run test:http
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { addDays, kstParts } from "../src/lib/time";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PW = process.env.ADMIN_PASSWORD ?? "";
const DB_PATH = process.env.DATABASE_PATH ?? "";
const DATE = addDays(kstParts(Date.now()).date, 2);
let cookie = "";

async function call(path: string, init: RequestInit & { json?: unknown } = {}) {
  const { json, ...rest } = init;
  const res = await fetch(BASE + path, {
    ...rest,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  const text = await res.text();
  return { status: res.status, text, body: text ? JSON.parse(text) : null, headers: res.headers };
}

const form = (startHour: number, endHour: number, extra: Record<string, unknown> = {}) => ({
  name: "홍길동",
  phone: "01012345678",
  people: 2,
  purpose: "보컬 연습",
  date: DATE,
  startHour,
  endHour,
  paymentMethod: "BANK_TRANSFER",
  expectedAmount: (endHour - startHour) * 5000,
  ...extra,
});

test("관리자 API 는 로그인 없이 접근할 수 없다", async () => {
  assert.equal((await call("/api/admin/reservations")).status, 401);
  assert.equal((await call("/api/admin/settings")).status, 401);
  assert.equal((await call("/api/admin/login", { method: "POST", json: { password: "wrong" } })).status, 401);
});

test("관리자 로그인 후 운영 설정 저장", async () => {
  const login = await fetch(BASE + "/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: PW }),
  });
  assert.equal(login.status, 200);
  cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  assert.ok(cookie.startsWith("admin_session="));
  const r = await call("/api/admin/settings", {
    method: "PUT",
    json: {
      openHour: 0, closeHour: 24, maxPeople: 5, depositDeadlineMinutes: 30, closedWeekdays: [], closedDates: [],
      bankName: "테스트은행", bankAccount: "111-222-333333", bankHolder: "홍예금",
      entryRoom: "B1 3번 방", entryPassword: "HTTP-SECRET-9876", entryGuide: "문을 꼭 닫아 주세요.",
    },
  });
  assert.equal(r.status, 200);
  const pub = await call("/api/config");
  assert.equal(pub.body.bankTransferReady, true);
  assert.equal(pub.body.kakaoPayEnabled, false);
  assert.ok(!pub.text.includes("HTTP-SECRET-9876"), "공개 설정에 비밀번호가 있으면 안 됨");
  assert.ok(!pub.text.includes("111-222-333333"), "공개 설정에 계좌번호가 있으면 안 됨");
});

test("동시 신청: 같은 시간대에 12건을 동시에 보내면 1건만 성공", async () => {
  const reqs = Array.from({ length: 12 }, (_, i) =>
    call("/api/reservations", { method: "POST", json: i % 2 ? form(18, 20) : form(19, 21) }),
  );
  const results = await Promise.all(reqs);
  const ok = results.filter((r) => r.status === 201);
  assert.equal(ok.length, 1, results.map((r) => r.status).join(","));
  assert.ok(results.filter((r) => r.status !== 201).every((r) => r.status === 409 && r.body.code === "SLOT_TAKEN"));
});

test("전체 흐름: 신청 → 계좌 안내 → 입금했어요 → 관리자 확정 → 출입 안내", async () => {
  // 서버가 금액을 다시 계산: 화면 금액이 틀리면 거절
  const wrong = await call("/api/reservations", { method: "POST", json: form(14, 16, { expectedAmount: 5000 }) });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.body.code, "PRICE_CHANGED");
  assert.equal((await call("/api/reservations", { method: "POST", json: form(14, 16, { paymentMethod: "KAKAOPAY" }) })).body.code, "KAKAOPAY_NOT_READY");

  const created = await call("/api/reservations", { method: "POST", json: form(14, 16) });
  assert.equal(created.status, 201);
  const token: string = created.body.token;
  assert.ok(token.length >= 32);

  // 14~16 이 있으면 15~17 은 막히고 16~17 은 가능
  assert.equal((await call("/api/reservations", { method: "POST", json: form(15, 17) })).status, 409);

  // 시간대 표시: 임시 확보 중, 다른 고객 정보 없음
  const avail = await call(`/api/availability?date=${DATE}`);
  assert.equal(avail.body.slots.find((s: { hour: number }) => s.hour === 14).status, "held");
  assert.ok(!avail.text.includes("홍길동") && !avail.text.includes("5678"));

  // 입금 대기: 계좌 안내 O, 출입 정보 X
  let view = await call(`/api/reservations/${token}`);
  assert.equal(view.body.status, "PENDING_PAYMENT");
  assert.equal(view.body.amount, 10000);
  assert.equal(view.body.bank.bankAccount, "111-222-333333");
  assert.equal(view.body.entry, null);
  assert.ok(!view.text.includes("HTTP-SECRET-9876"));
  assert.ok(!view.text.includes("B1 3번 방"));

  // 입금했어요 → 관리자 입금 확인 대기
  const dep = await call(`/api/reservations/${token}/deposit`, { method: "POST" });
  assert.equal(dep.body.status, "DEPOSIT_REPORTED");
  assert.ok(!dep.text.includes("HTTP-SECRET-9876"));

  // 관리자 화면: 알림과 목록에서 바로 확인
  const notifs = await call("/api/admin/notifications");
  const types = notifs.body.items.map((n: { type: string }) => n.type);
  assert.ok(types.includes("NEW_RESERVATION") && types.includes("DEPOSIT_REPORTED"));
  const list = await call("/api/admin/reservations?status=ACTION");
  const row = list.body.reservations.find((r: { start_hour: number; date: string }) => r.date === DATE && r.start_hour === 14);
  assert.equal(row.status, "DEPOSIT_REPORTED");
  assert.equal(row.phone, "010-1234-5678");
  assert.equal(row.purpose, "보컬 연습");
  assert.equal(row.payment_method, "BANK_TRANSFER");
  assert.ok(!list.text.includes("token_hash"));

  // 관리자 확정 → 출입 안내 공개
  const conf = await call(`/api/admin/reservations/${row.id}`, { method: "POST", json: { action: "confirm" } });
  assert.equal(conf.body.status, "CONFIRMED");
  view = await call(`/api/reservations/${token}`);
  assert.equal(view.body.status, "CONFIRMED");
  assert.equal(view.body.entry.password, "HTTP-SECRET-9876");
  assert.equal(view.body.entry.room, "B1 3번 방");
  assert.equal((await call(`/api/availability?date=${DATE}`)).body.slots.find((s: { hour: number }) => s.hour === 15).status, "booked");

  // 관리자 취소 → 출입 정보 숨김, 시간대 반환
  await call(`/api/admin/reservations/${row.id}`, { method: "POST", json: { action: "cancel", reason: "테스트" } });
  view = await call(`/api/reservations/${token}`);
  assert.equal(view.body.entryState, "closed");
  assert.ok(!view.text.includes("HTTP-SECRET-9876"));
  assert.equal((await call(`/api/availability?date=${DATE}`)).body.slots.find((s: { hour: number }) => s.hour === 15).status, "available");
});

test("임시 확보 만료 후 같은 시간대를 다시 예약할 수 있다", { skip: !DB_PATH && "DATABASE_PATH 필요" }, async () => {
  const first = await call("/api/reservations", { method: "POST", json: form(9, 11) });
  assert.equal(first.status, 201);
  assert.equal((await call("/api/reservations", { method: "POST", json: form(10, 11) })).status, 409);

  // 입금 기한을 과거로 돌려 만료 상황을 만든다 (서버와 같은 DB 파일)
  const db = new Database(DB_PATH);
  db.prepare("UPDATE reservations SET hold_expires_at = ? WHERE date = ? AND start_hour = 9 AND status = 'PENDING_PAYMENT'").run(Date.now() - 1000, DATE);
  db.close();

  assert.equal((await call(`/api/availability?date=${DATE}`)).body.slots.find((s: { hour: number }) => s.hour === 10).status, "available");
  const view = await call(`/api/reservations/${first.body.token}`);
  assert.equal(view.body.status, "EXPIRED");
  assert.equal((await call(`/api/reservations/${first.body.token}/deposit`, { method: "POST" })).status, 410);
  assert.equal((await call("/api/reservations", { method: "POST", json: form(10, 11) })).status, 201);
});

test("잘못된 조회 링크·카카오페이 준비 중", async () => {
  assert.equal((await call("/api/reservations/not-a-real-token-aaaaaaaaaaaaaaaa")).status, 404);
  assert.equal((await call("/api/payments/kakaopay/ready", { method: "POST", json: {} })).status, 503);
});
