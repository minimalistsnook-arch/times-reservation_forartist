import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import {
  adminCancel, adminConfirm, BookingError, createReservation, findByToken, getDayAvailability,
  reportDeposit, toCustomerView,
} from "../src/lib/reservations";
import { applyPaymentResult } from "../src/lib/payments";
import { getSettings } from "../src/lib/settings";
import { kstToMs } from "../src/lib/time";
import { input, setupDb } from "./helpers";

const DATE = "2027-03-10";
const NOW = kstToMs("2027-03-09", 12); // 예약일 전날 정오(한국 시간)
const MIN = 60_000;

function code(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    if (e instanceof BookingError) return e.code;
    throw e;
  }
  return "OK";
}

test("연속 시간 요금: 시간 수 × 5,000원을 서버가 계산한다", () => {
  const { conn } = setupDb();
  const one = createReservation(input(DATE, 10, 11), conn, NOW).reservation;
  const three = createReservation(input(DATE, 13, 16), conn, NOW).reservation;
  assert.equal(one.hours, 1);
  assert.equal(one.amount, 5000);
  assert.equal(three.hours, 3);
  assert.equal(three.amount, 15000);
  // 화면이 보낸 금액이 서버 계산과 다르면 거절
  assert.equal(code(() => createReservation(input(DATE, 18, 20, { expectedAmount: 5000 }), conn, NOW)), "PRICE_CHANGED");
  assert.equal(code(() => createReservation(input(DATE, 18, 20, { expectedAmount: 10000 }), conn, NOW)), "OK");
});

test("겹침 규칙: 14~16 예약이 있으면 15~17은 막히고 16~18은 가능", () => {
  const { conn } = setupDb();
  createReservation(input(DATE, 14, 16), conn, NOW);
  assert.equal(code(() => createReservation(input(DATE, 15, 17), conn, NOW)), "SLOT_TAKEN");
  assert.equal(code(() => createReservation(input(DATE, 13, 15), conn, NOW)), "SLOT_TAKEN");
  assert.equal(code(() => createReservation(input(DATE, 16, 18), conn, NOW)), "OK");
  assert.equal(code(() => createReservation(input(DATE, 12, 14), conn, NOW)), "OK");
});

test("여러 시간 신청 중 하나라도 겹치면 전체가 실패하고 일부만 잡히지 않는다", () => {
  const { conn } = setupDb();
  createReservation(input(DATE, 15, 16), conn, NOW);
  assert.equal(code(() => createReservation(input(DATE, 13, 17), conn, NOW)), "SLOT_TAKEN");
  const slots = conn.prepare("SELECT slot FROM reservation_slots ORDER BY slot").all() as { slot: string }[];
  assert.deepEqual(slots.map((s) => s.slot), [`${DATE} 15`]);
  const count = conn.prepare("SELECT COUNT(*) AS n FROM reservations").get() as { n: number };
  assert.equal(count.n, 1, "실패한 신청의 예약 행도 롤백되어야 한다");
});

test("DB 수준 보장: 화면/서비스 로직을 우회해 직접 INSERT 해도 겹치는 시간대는 거부된다", () => {
  const { conn } = setupDb();
  const a = createReservation(input(DATE, 14, 16), conn, NOW).reservation;
  assert.throws(() => conn.prepare("INSERT INTO reservation_slots (slot, reservation_id) VALUES (?, ?)").run(`${DATE} 15`, a.id + 999));
  assert.throws(() => conn.prepare("INSERT INTO reservation_slots (slot, reservation_id) VALUES (?, ?)").run(`${DATE} 15`, a.id));
});

test("동시 신청: 여러 프로세스가 같은 시간을 동시에 신청해도 한 건만 확보된다", async () => {
  const { file, conn } = setupDb();
  const N = 8;
  const startAt = Date.now() + 1500;
  const worker = path.join(__dirname, "concurrency-worker.ts");
  const runs = Array.from({ length: N }, (_, i) =>
    new Promise<{ ok: boolean; code?: string }>((resolve, reject) => {
      // 절반은 14~16, 절반은 15~17 → 15시가 겹친다
      const [s, e] = i % 2 === 0 ? ["14", "16"] : ["15", "17"];
      const p = spawn(process.execPath, ["--import", "tsx", worker, file, String(startAt), String(NOW), DATE, s, e]);
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => process.stderr.write(d));
      p.on("close", () => {
        try {
          resolve(JSON.parse(out.trim().split("\n").pop() ?? ""));
        } catch (err) {
          reject(new Error(`worker 출력 파싱 실패: ${out} ${err}`));
        }
      });
    }),
  );
  const results = await Promise.all(runs);
  const ok = results.filter((r) => r.ok);
  assert.equal(ok.length, 1, `성공 ${ok.length}건: ${JSON.stringify(results)}`);
  assert.ok(results.filter((r) => !r.ok).every((r) => r.code === "SLOT_TAKEN"));
  const rows = conn.prepare("SELECT COUNT(*) AS n FROM reservations").get() as { n: number };
  assert.equal(rows.n, 1);
});

test("임시 확보 만료: 입금 기한이 지나면 시간대가 다시 열린다", () => {
  const { conn } = setupDb();
  const { reservation, token } = createReservation(input(DATE, 14, 16), conn, NOW);
  assert.equal(reservation.hold_expires_at, NOW + 60 * MIN);

  // 기한 전: 임시 확보 중으로 표시되고 다른 고객은 선택 불가
  const before = getDayAvailability(DATE, conn, NOW + 59 * MIN);
  assert.equal(before.slots.find((s) => s.hour === 14)?.status, "held");
  assert.equal(code(() => createReservation(input(DATE, 15, 16), conn, NOW + 59 * MIN)), "SLOT_TAKEN");

  // 기한 경과: 다시 예약 가능
  const after = getDayAvailability(DATE, conn, NOW + 61 * MIN);
  assert.equal(after.slots.find((s) => s.hour === 14)?.status, "available");
  assert.equal(code(() => createReservation(input(DATE, 15, 16), conn, NOW + 61 * MIN)), "OK");

  // 만료된 예약은 입금했어요 / 확정 불가
  assert.equal(findByToken(token, conn, NOW + 61 * MIN)?.status, "EXPIRED");
  assert.equal(code(() => reportDeposit(token, conn, NOW + 62 * MIN)), "EXPIRED");
  assert.equal(code(() => adminConfirm(reservation.id, conn, NOW + 62 * MIN)), "EXPIRED");
});

test("기한 안에 '입금했어요'를 누르면 기한이 지나도 관리자 처리 전까지 시간대 유지", () => {
  const { conn } = setupDb();
  const { reservation, token } = createReservation(input(DATE, 14, 16), conn, NOW);
  assert.equal(reportDeposit(token, conn, NOW + 30 * MIN).status, "DEPOSIT_REPORTED");
  // 하루가 지나도 유지
  assert.equal(getDayAvailability(DATE, conn, NOW + 20 * 60 * MIN).slots.find((s) => s.hour === 14)?.status, "held");
  assert.equal(code(() => createReservation(input(DATE, 14, 15), conn, NOW + 20 * 60 * MIN)), "SLOT_TAKEN");
  // 관리자 확정 → 예약 마감 표시
  adminConfirm(reservation.id, conn, NOW + 21 * 60 * MIN);
  assert.equal(getDayAvailability(DATE, conn, NOW + 21 * 60 * MIN).slots.find((s) => s.hour === 15)?.status, "booked");
});

test("관리자 취소 시 시간대가 즉시 반환되고, 취소된 예약은 되살릴 수 없다", () => {
  const { conn } = setupDb();
  const { reservation, token } = createReservation(input(DATE, 14, 16), conn, NOW);
  reportDeposit(token, conn, NOW + MIN);
  adminCancel(reservation.id, "미입금", conn, NOW + 2 * MIN);
  assert.equal(code(() => createReservation(input(DATE, 14, 16), conn, NOW + 3 * MIN)), "OK");
  assert.equal(code(() => adminConfirm(reservation.id, conn, NOW + 4 * MIN)), "CANCELLED");
  assert.throws(() => conn.prepare("UPDATE reservations SET status = 'CONFIRMED' WHERE id = ?").run(reservation.id));
});

test("출입 정보: 확정 전·취소·이용 종료 후에는 응답에 포함되지 않는다", () => {
  const { conn } = setupDb();
  const s = getSettings(conn);
  const { reservation, token } = createReservation(input(DATE, 14, 16), conn, NOW);

  const check = (now: number, state: string) => {
    const view = toCustomerView(findByToken(token, conn, now)!, s, now);
    const body = JSON.stringify(view);
    assert.equal(view.entryState, state);
    if (state === "visible") {
      assert.equal(view.entry?.password, "TEST-CODE");
    } else {
      assert.equal(view.entry, null);
      assert.ok(!body.includes("TEST-CODE"), `비밀번호가 노출됨 (${state})`);
      assert.ok(!body.includes("B101"), `방 번호가 노출됨 (${state})`);
    }
    assert.ok(!body.includes("token_hash"));
  };

  check(NOW, "locked"); // 입금 대기
  reportDeposit(token, conn, NOW + MIN);
  check(NOW + MIN, "locked"); // 입금 확인 대기
  adminConfirm(reservation.id, conn, NOW + 2 * MIN);
  check(NOW + 2 * MIN, "visible"); // 확정
  check(kstToMs(DATE, 16), "ended"); // 이용 종료 시각 이후
  adminCancel(reservation.id, "", conn, NOW + 3 * MIN);
  check(NOW + 3 * MIN, "closed"); // 취소
});

test("고객 응답에 다른 고객 정보가 없고, 본인 정보도 마스킹된다", () => {
  const { conn } = setupDb();
  createReservation(input(DATE, 14, 16, { name: "김비밀", phone: "010-9999-8888" }), conn, NOW);
  const avail = JSON.stringify(getDayAvailability(DATE, conn, NOW));
  assert.ok(!avail.includes("김비밀") && !avail.includes("9999"));
  const { token } = createReservation(input(DATE, 18, 19, { name: "홍길동", phone: "010-1234-5678" }), conn, NOW);
  const view = toCustomerView(findByToken(token, conn, NOW)!, getSettings(conn), NOW);
  assert.equal(view.name, "홍*동");
  assert.equal(view.phone, "010-****-5678");
});

test("지난 시간·휴무일·운영시간 밖·인원 초과는 서버에서 거절", () => {
  const { conn } = setupDb();
  assert.equal(code(() => createReservation(input("2027-03-09", 12, 13), conn, NOW)), "PAST_TIME");
  assert.equal(code(() => createReservation(input("2027-03-09", 11, 13), conn, NOW)), "PAST_TIME");
  assert.equal(code(() => createReservation(input("2027-03-09", 13, 14), conn, NOW)), "OK");
  assert.equal(code(() => createReservation(input(DATE, 10, 11, { people: 7 }), conn, NOW)), "TOO_MANY_PEOPLE");
  conn.prepare("UPDATE settings SET value = ? WHERE key = 'closedDates'").run(JSON.stringify([DATE]));
  assert.equal(code(() => createReservation(input(DATE, 10, 11), conn, NOW)), "DAY_CLOSED");
  conn.prepare("UPDATE settings SET value = '[]' WHERE key = 'closedDates'").run();
  conn.prepare("UPDATE settings SET value = '9' WHERE key = 'openHour'").run();
  assert.equal(code(() => createReservation(input(DATE, 8, 10), conn, NOW)), "OUT_OF_HOURS");
  assert.equal(code(() => createReservation(input(DATE, 10, 11, { paymentMethod: "KAKAOPAY" }), conn, NOW)), "KAKAOPAY_NOT_READY");
});

test("결제 결과 처리: 금액 검증 후 자동 확정, 같은 결과는 한 번만 처리", () => {
  const { conn } = setupDb();
  const { reservation } = createReservation(input(DATE, 14, 16), conn, NOW);
  const base = { provider: "KAKAOPAY" as const, reservationId: reservation.id, success: true };

  // 금액이 다르면 확정하지 않음
  assert.equal(applyPaymentResult({ ...base, providerTxId: "T-bad", amount: 100 }, conn, NOW).kind, "AMOUNT_MISMATCH");
  assert.equal(findByToken("x".repeat(32), conn, NOW), null);

  const first = applyPaymentResult({ ...base, providerTxId: "T-1", amount: 10000 }, conn, NOW + MIN);
  assert.equal(first.kind, "CONFIRMED");
  assert.equal(first.reservation.status, "CONFIRMED");
  const again = applyPaymentResult({ ...base, providerTxId: "T-1", amount: 10000 }, conn, NOW + 2 * MIN);
  assert.equal(again.kind, "DUPLICATE");
  const n = conn.prepare("SELECT COUNT(*) AS n FROM payments WHERE provider_tx_id = 'T-1'").get() as { n: number };
  assert.equal(n.n, 1);

  // 만료된 예약에 늦게 들어온 결제는 확정하지 않고 환불 필요로 기록
  const late = createReservation(input(DATE, 20, 21), conn, NOW).reservation;
  const res = applyPaymentResult({ ...base, reservationId: late.id, providerTxId: "T-late", amount: 5000 }, conn, NOW + 2 * 60 * MIN);
  assert.equal(res.kind, "NEEDS_REFUND");
});
