import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { openD1 } from "../lib/d1-node.mjs";
import { createStore, DEFAULTS } from "../lib/store.mjs";
import { SECURITY } from "../lib/api.mjs";
import { createServer } from "../server.mjs";
import worker from "../worker.mjs";
import { kstEpoch, kstParts, addDays } from "../public/shared.js";

const DAY = "2027-03-10", NEXT = "2027-03-11";
const CFG = { ...structuredClone(DEFAULTS), bank: { bankName: "테스트은행", accountNumber: "000-00", accountHolder: "테스트" }, access: { roomNumber: "T1", doorPassword: "0000", usageGuide: "안내" } };
async function setup(hour = 9) {
  const clock = { t: kstEpoch(DAY, hour) }, db = openD1(":memory:"), s = createStore(db, { now: () => clock.t });
  await s.init(); await s.saveSettings(CFG);
  return { s, clock, db };
}
let seq = 0;
const req = (o = {}) => {
  const r = { date: NEXT, start: 10, end: 12, people: 2, name: "테스트", phone: `010${String(10000000 + seq++)}`, purpose: "합주", ...o };
  return { expected: (r.end - r.start) * 5000, ...r };
};
const code = c => e => e.code === c;
const slot = async (s, h, d = NEXT) => (await s.day(d)).slots.find(x => x.hour === h).status;
const all = async s => (await s.adminList({ tab: "ALL" })).rows;
const idOf = async s => (await all(s))[0].id;
const count = (db, table) => db.raw.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;

test("겹치는 시간은 예약할 수 없고, 실패한 신청은 흔적이 남지 않는다", async () => {
  const { s, db } = await setup(); await s.create(req({ start: 11, end: 13 }));
  for (const [start, end] of [[11, 13], [10, 12], [12, 14], [12, 13], [10, 22]]) await assert.rejects(s.create(req({ start, end })), code("SLOT_TAKEN"));
  await s.create(req({ start: 13, end: 14 }));
  assert.deepEqual(["reservations", "slots", "notifications"].map(t => count(db, t)), [2, 3, 2]);
});

test("입금 기한이 지나면 만료되고 시간이 다시 열린다", async () => {
  const { s, clock } = await setup(), { token } = await s.create(req());
  clock.t += 60 * 60e3 - 1; assert.equal(await slot(s, 10), "held");
  clock.t += 1; assert.equal(await slot(s, 10), "available");
  await s.create(req());   // 정리 작업이 따로 돌지 않아도 바로 예약된다
  const v = await s.view(token); assert.equal(v.status, "EXPIRED"); assert.equal(v.bank, null);
  await assert.rejects(s.report(token), code("EXPIRED"));
  assert.equal(await slot(s, 10), "held", "만료된 예약을 조회해도 새 예약의 시간은 그대로다");
});

test("만료된 신청은 확정하거나 입금 신고할 수 없다", async () => {
  const { s, clock } = await setup(), { token } = await s.create(req()), id = await idOf(s);
  clock.t += 3600e3; await assert.rejects(s.report(token), code("EXPIRED")); await assert.rejects(s.confirm(id), code("STATE")); await assert.rejects(s.cancel(id), code("STATE"));
});

test("입금 기한은 이용 시작 시각을 넘지 않는다", async () => {
  const { s, clock } = await setup(); clock.t = kstEpoch(DAY, 10) - 10 * 60e3;
  const { token } = await s.create(req({ date: DAY })); assert.equal((await s.view(token)).hold, kstEpoch(DAY, 10));
});

test("입금 신고 후에는 만료되지 않고, 출입 정보는 확정 후 이용 종료 전에만 보인다", async () => {
  const { s, clock } = await setup(), { token } = await s.create(req());
  assert.equal((await s.view(token)).access, null);
  await Promise.all([s.report(token), s.report(token), s.report(token)]); clock.t += 5 * 3600e3;
  let v = await s.view(token); assert.equal(v.status, "PAYMENT_REPORTED"); assert.equal(v.access, null);
  assert.equal((await s.adminList()).notifications.length, 2, "여러 번 눌러도 알림은 한 번");
  await s.confirm(await idOf(s)); v = await s.view(token);
  assert.equal(v.access.doorPassword, "0000"); assert.ok(!("token" in v)); assert.equal(await slot(s, 11), "booked");
  clock.t = kstEpoch(NEXT, 12); v = await s.view(token); assert.equal(v.access, null); assert.equal(v.ended, true);
});

test("확정 예약을 취소하면 시간이 열리고 출입 정보가 사라진다", async () => {
  const { s } = await setup(), { token } = await s.create(req()), id = await idOf(s);
  await s.confirm(id); await s.cancel(id, "점검"); assert.equal(await slot(s, 10), "available");
  const v = await s.view(token); assert.equal(v.access, null); assert.equal(v.cancelReason, "점검");
  await s.create(req()); await assert.rejects(s.cancel(id), code("STATE"));
  assert.equal(await slot(s, 10), "held", "이미 취소된 예약을 또 취소해도 새 예약은 그대로다");
});

test("잘못된 신청은 거절한다", async () => {
  const { s } = await setup(11);
  for (const o of [{ date: "2027-02-30" }, { date: "2027-03-09" }, { date: "2028-01-01" }, { date: DAY, start: 10, end: 11 }, { date: DAY, start: 11, end: 12 }, { start: 9, end: 10 }, { start: 21, end: 23 },
    { start: 12, end: 12 }, { start: 10.5, end: 12 }, { people: 0 }, { people: 5 }, { people: "2" }, { name: " " }, { name: "가".repeat(31) }, { name: {} }, { phone: "123" }, { purpose: "" }])
    await assert.rejects(s.create(req(o)), e => e.status === 400, JSON.stringify(o));
  await assert.rejects(s.create(req({ expected: 1 })), code("PRICE_CHANGED"));
  await s.saveSettings({ ...CFG, closedDates: [NEXT] }); await assert.rejects(s.create(req()), /휴무/);
  await assert.rejects(s.saveSettings({ ...CFG, openHour: 12, closeHour: 12 }));
  await s.saveSettings({ ...CFG, bank: DEFAULTS.bank }); await assert.rejects(s.create(req()), code("NOT_READY"));
});

test("한 연락처로 입금 대기를 2건까지만, 동시에 보내도 잡을 수 있다", async () => {
  const { s } = await setup(), phone = "01099998888";
  const rs = await Promise.allSettled([10, 11, 12, 13, 14].map(start => s.create(req({ phone, start, end: start + 1 }))));
  assert.equal(rs.filter(r => r.status === "fulfilled").length, 2);
  assert.ok(rs.filter(r => r.reason).every(r => r.reason.code === "TOO_MANY_PENDING"));
});

test("24시 마감과 달력 요약", async () => {
  const { s } = await setup(); await s.saveSettings({ ...CFG, openHour: 22, closeHour: 24 });
  await s.create(req({ start: 22, end: 24 })); const m = await s.month("2027-03");
  assert.equal(m[NEXT], "full"); assert.equal(m["2027-03-09"], "past"); assert.equal(m["2027-03-12"], "available");
});

test("관리자 검색과 내보내기", async () => {
  const { s } = await setup(); await s.create(req({ name: "가나다", phone: "01012345678" })); await s.create(req({ name: "라%마", start: 13, end: 14 }));
  const n = async q => (await s.adminList({ tab: "ALL", q })).rows.length;
  assert.deepEqual(await Promise.all(["가나", "010-1234", "%", "없음", ""].map(n)), [1, 1, 1, 0, 2]);
  const rows = await s.exportRows(0); assert.equal(rows.length, 2); assert.ok(!("token" in rows[0])); assert.equal((await s.exportRows(rows[1].id)).length, 0);
});

test("보관 기간이 지난 이름·연락처만 지우고 금액 기록은 남긴다", async () => {
  const { s, clock } = await setup(), { token } = await s.create(req());
  await s.create(req({ date: "2027-03-20" })); await s.confirm((await all(s)).find(r => r.date === NEXT).id);
  clock.t = kstEpoch("2027-06-09", 12); assert.equal(await s.cleanup(), 0, "설정하지 않으면 지우지 않는다");
  await s.saveSettings({ ...CFG, privacy: { operator: "가", officer: "나", contact: "다", retentionDays: 90 } });
  assert.equal(await s.cleanup(), 0, "90일째에는 아직 남는다");
  clock.t = kstEpoch("2027-06-10", 12); assert.equal(await s.cleanup(), 1); assert.equal(await s.cleanup(), 0);
  const rows = await all(s), old = rows.find(r => r.date === NEXT);
  assert.deepEqual([old.phone, old.purpose, old.amount, old.status], ["", "", 10000, "CONFIRMED"]);
  assert.equal(rows.find(r => r.date === "2027-03-20").name, "테스트");
  assert.equal((await s.adminList()).notifications.length, 1); await assert.rejects(s.view(token), code("NOT_FOUND"));
  await assert.rejects(s.saveSettings({ ...CFG, privacy: { retentionDays: 1 } }));
});

test("예약이 많이 쌓여도 자주 쓰는 조회가 전체를 훑지 않는다 (무료 한도)", async () => {
  const { s, db } = await setup(), seen = [], prepare = db.prepare;
  db.prepare = sql => { seen.push(sql); return prepare(sql); };
  const { token } = await s.create(req()); await s.month("2027-03"); await s.day(NEXT); await s.view(token); await s.publicInfo();
  for (const tab of ["ACTION", "CONFIRMED", "ALL"]) await s.adminList({ tab });
  await s.hit(await s.ipKey("login", "10.0.0.1"), 8, 1000);
  for (const sql of seen) {
    const plan = db.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array((sql.match(/\?/g) ?? []).length).fill(1)).map(r => r.detail);
    for (const step of plan) if (/^SCAN (?!json_each|CONSTANT)/.test(step)) assert.ok(/USING (COVERING )?INDEX/.test(step) || /LIMIT 15/.test(sql), `${step} <- ${sql}`);
  }
});

// ---------------- HTTP: 같은 시험을 Node 서버와 Cloudflare Worker 양쪽에서 돌린다
const CODE = "unit-test-setup-code", SALT = "ab".repeat(16), KEY = "cd".repeat(32), WRONG = "ef".repeat(32);
const TOMORROW = addDays(kstParts(Date.now()).date, 1);
const targets = {
  async Node(t) {
    const db = openD1(":memory:"), s = createStore(db), server = createServer(s, { trustProxy: true, ipHeader: "x-real-ip", setupCode: CODE });
    await new Promise(r => server.listen(0, "127.0.0.1", r)); t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}`;
    return { s, base, send: (path, init, ip) => fetch(base + path, { ...init, headers: { ...init.headers, "X-Real-IP": ip } }) };
  },
  async Worker() {
    const db = openD1(":memory:"), base = "https://booking.example", env = { DB: db, SETUP_CODE: CODE, ASSETS: { fetch: async () => new Response("asset") } };
    return { s: createStore(db), base, env, send: (path, init, ip) => worker.fetch(new Request(base + path, { ...init, headers: { ...init.headers, "CF-Connecting-IP": ip } }), env) };
  },
};
for (const [name, make] of Object.entries(targets)) {
  const start = async t => {
    const x = await make(t); await x.s.init(); await x.s.saveSettings(CFG);
    x.call = async (path, body, headers = {}, ip = "10.0.0.1") => {
      const r = await x.send(path, body === undefined ? { headers } : { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) }, ip);
      return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) };
    };
    x.login = async () => ({ Cookie: (await x.call("/api/admin/setup", { code: CODE, salt: SALT, key: KEY })).headers.get("set-cookie").split(";")[0] });
    return x;
  };
  const book = o => req({ date: TOMORROW, ...o });

  test(`${name}: 동시에 30명이 같은 시간을 신청하면 1명만 성공한다`, async t => {
    const { call } = await start(t);
    const rs = await Promise.all(Array.from({ length: 30 }, (_, i) => call("/api/reservations", book(), {}, `10.0.1.${i}`)));
    assert.equal(rs.filter(r => r.status === 201).length, 1); assert.equal(rs.filter(r => r.body.code === "SLOT_TAKEN").length, 29);
  });

  test(`${name}: 공개 정보에 계좌·출입 정보가 없고, 관리자 기능은 로그인이 필요하다`, async t => {
    const { call } = await start(t), info = await call("/api/info");
    assert.ok(!("bank" in info.body) && !("access" in info.body)); assert.equal(info.headers.get("cache-control"), "no-store");
    assert.equal((await call("/api/reservations", book())).status, 201);
    assert.doesNotMatch(JSON.stringify((await call(`/api/day?d=${TOMORROW}`)).body), /테스트|010/);
    for (const p of ["list", "settings", "export"]) assert.equal((await call(`/api/admin/${p}`)).status, 401, p);
    for (const p of ["settings", "read", "password", "logout", "reservations/1/confirm", "reservations/1/cancel"]) assert.equal((await call(`/api/admin/${p}`, {})).status, 401, p);
    assert.equal((await call(`/api/reservations/${"a".repeat(32)}`)).status, 404); assert.equal((await call("/api/none")).status, 404);
  });

  test(`${name}: 최초 설정, 로그인, 비밀번호 변경, 로그아웃`, async t => {
    const { call, login, base } = await start(t), auth = { salt: SALT, key: KEY };
    assert.equal((await call("/api/admin/login", { key: KEY })).status, 401);
    assert.equal((await call("/api/admin/setup", { ...auth, code: "wrong" })).status, 403);
    assert.equal((await call("/api/admin/setup", { salt: SALT, key: "short", code: CODE })).status, 400);
    const A = await login();
    assert.equal((await call("/api/admin/setup", { ...auth, code: CODE })).status, 409, "이미 정했으면 코드를 알아도 바꿀 수 없다");
    const r = await call("/api/admin/login", { key: KEY }), set = r.headers.get("set-cookie"), B = { Cookie: set.split(";")[0] };
    assert.match(set, /HttpOnly; SameSite=Strict/); assert.equal(/Secure/.test(set), base.startsWith("https"));
    assert.equal((await call("/api/admin/password", { current: WRONG, salt: SALT, key: WRONG }, A)).status, 403);
    assert.equal((await call("/api/admin/password", { current: KEY, salt: SALT, key: WRONG }, A)).status, 200);
    assert.equal((await call("/api/admin/list", undefined, B)).status, 401, "다른 기기는 로그아웃된다");
    assert.equal((await call("/api/admin/login", { key: KEY })).status, 401);
    const C = { Cookie: (await call("/api/admin/login", { key: WRONG })).headers.get("set-cookie").split(";")[0] };
    assert.equal((await call("/api/admin/list", undefined, C)).status, 200);
    await call("/api/admin/logout", {}, C); assert.equal((await call("/api/admin/list", undefined, C)).status, 401);
  });

  test(`${name}: 동시에 여러 번 틀려도 8번에서 막히고, 다른 사람은 영향이 없다`, async t => {
    const { call, login } = await start(t); await login();
    const rs = await Promise.all(Array.from({ length: 14 }, (_, i) => call("/api/admin/login", { key: WRONG }, { "X-Forwarded-For": `9.9.9.${i}` }, "10.9.9.9")));
    assert.equal(rs.filter(r => r.status === 401).length, 8); assert.equal(rs.filter(r => r.status === 429).length, 6);
    assert.equal((await call("/api/admin/login", { key: KEY }, {}, "10.9.9.9")).status, 429); assert.equal((await call("/api/admin/login", { key: KEY }, {}, "10.9.9.8")).status, 200);
  });

  test(`${name}: 다른 사이트의 요청, JSON이 아닌 요청, 너무 큰 요청을 막는다`, async t => {
    const { call, send, base } = await start(t);
    for (const Origin of ["https://evil.example", "null"]) assert.equal((await call("/api/reservations", book(), { Origin })).status, 403);
    assert.equal((await send("/api/reservations", { method: "POST", body: "x=1" }, "10.0.0.1")).status, 415);
    assert.equal((await call("/api/reservations", book({ purpose: "x".repeat(60_000) }))).status, 413);
    assert.equal((await call("/api/reservations", book(), { Origin: base })).status, 201);
  });
}

test("Worker: 화면은 정적 파일로 보내고, 매일 정리 작업이 돈다", async () => {
  const { env, base } = await targets.Worker();
  assert.equal(await (await worker.fetch(new Request(`${base}/reserve`), env)).text(), "asset");
  await worker.scheduled({}, env); await worker.scheduled({}, env);
});

test("Node: 정해진 화면 파일만 보낸다", async t => {
  const { base } = await targets.Node(t);
  for (const p of ["/server.mjs", "/data/reservations.db", "/..%2fserver.mjs", "/lib/store.mjs", "/_headers", "/wrangler.jsonc"]) assert.equal((await fetch(base + p)).status, 404, p);
  for (const p of ["/", "/reserve", "/privacy", "/admin", "/app.js", `/r/${"a".repeat(32)}`]) assert.equal((await fetch(base + p)).status, 200, p);
});

test("Cloudflare용 _headers 가 서버의 보안 헤더와 같다", async () => {
  const text = await readFile(new URL("../public/_headers", import.meta.url), "utf8");
  for (const [k, v] of Object.entries(SECURITY)) assert.ok(text.includes(`  ${k}: ${v}`), k);
});
