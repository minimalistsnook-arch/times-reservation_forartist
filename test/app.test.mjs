import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { openD1 } from "../lib/d1-node.mjs";
import { createStore, DEFAULTS } from "../lib/store.mjs";
import { SECURITY, handleApi } from "../lib/api.mjs";
import { mailerOf, sendMail, compose, guideMail } from "../lib/mail.mjs";
import { createServer } from "../server.mjs";
import worker from "../worker.mjs";
import { encrypt, fromB64, toB64, validSubscription } from "../lib/push.mjs";
import { KAKAO, kstEpoch, kstParts, addDays } from "../public/shared.js";

const DAY = "2027-03-10", NEXT = "2027-03-11";
const CFG = { ...structuredClone(DEFAULTS), bank: { bankName: "테스트은행", accountNumber: "000-00", accountHolder: "테스트" }, access: { roomNumber: "T1", doorPassword: "0000", usageGuide: "안내" } };
async function setup(hour = 9) {
  const clock = { t: kstEpoch(DAY, hour) }, db = openD1(":memory:"), s = createStore(db, { now: () => clock.t });
  await s.init(); await s.saveSettings(CFG);
  return { s, clock, db };
}
let seq = 0;
const req = (o = {}) => {
  const r = { date: NEXT, start: 10, end: 12, people: 2, name: "테스트", phone: `010${String(10000000 + seq++)}`, purpose: "악기 연습", ...o };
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
    return { s: createStore(db), base, env, send: (path, init, ip) => worker.fetch(new Request(base + path, { ...init, headers: { ...init.headers, "CF-Connecting-IP": ip } }), env, { waitUntil() {} }) };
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

// ---------------- 휴대폰 알림
const b = s => fromB64(s);
test("알림 암호화가 표준 문서(RFC 8291)의 예제와 같은 결과를 낸다", async () => {
  const pub = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8", raw = b(pub), EC = { name: "ECDH", namedCurve: "P-256" };
  const jwk = { kty: "EC", crv: "P-256", x: toB64(raw.slice(1, 33)), y: toB64(raw.slice(33)), d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" };
  const pair = { privateKey: await crypto.subtle.importKey("jwk", jwk, EC, false, ["deriveBits"]), publicKey: await crypto.subtle.importKey("raw", raw, EC, true, []) };
  const sub = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };
  assert.equal(toB64(await encrypt("When I grow up, I want to be a watermelon", sub, { pair, salt: b("DGv6ra1nlYgDCS1FRnbzlw") })),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

/** 휴대폰 역할: 받은 알림을 풀어 본다 */
async function phone(n) {
  const EC = { name: "ECDH", namedCurve: "P-256" }, pair = await crypto.subtle.generateKey(EC, true, ["deriveBits"]), auth = crypto.getRandomValues(new Uint8Array(16)), pub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const te = new TextEncoder(), hkdf = async (ikm, salt, info, len) => new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), len * 8));
  return {
    sub: { endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, p256dh: toB64(pub), auth: toB64(auth) },
    async open(body) {
      const salt = body.slice(0, 16), from = body.slice(21, 86), shared = await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", from, EC, false, []) }, pair.privateKey, 256);
      const ikm = await hkdf(shared, auth, Buffer.concat([te.encode("WebPush: info\0"), pub, from]), 32), k = await crypto.subtle.importKey("raw", await hkdf(ikm, salt, te.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
      const out = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: await hkdf(ikm, salt, te.encode("Content-Encoding: nonce\0"), 12) }, k, body.slice(86)));
      return JSON.parse(new TextDecoder().decode(out.slice(0, -1)));
    },
  };
}

test("신청과 입금 신고가 켜 둔 기기로 한 번씩 가고, 꺼진 기기는 목록에서 빠진다", async t => {
  const { env, base, s } = await targets.Worker(); await s.init(); await s.saveSettings(CFG);
  const sent = [], real = globalThis.fetch; let status = 201, jobs = [];
  globalThis.fetch = async (url, o) => { sent.push({ url, ...o }); return new Response("", { status }); }; t.after(() => { globalThis.fetch = real; });
  const call = async (path, body, cookie) => {
    const r = await worker.fetch(new Request(base + path, { headers: { "Content-Type": "application/json", "CF-Connecting-IP": "10.0.0.1", ...(cookie && { Cookie: cookie }) }, ...(body && { method: "POST", body: JSON.stringify(body) }) }), env, { waitUntil: p => jobs.push(p) });
    await Promise.all(jobs); jobs = [];
    return { status: r.status, cookie: r.headers.get("set-cookie")?.split(";")[0], body: await r.json() };
  };
  const book = o => req({ date: TOMORROW, ...o }), p = await phone("a");
  assert.equal((await call("/api/admin/push", p.sub)).status, 401);
  assert.equal((await call("/api/reservations", book({ start: 20, end: 21 }))).status, 201); assert.equal(sent.length, 0, "켜 둔 기기가 없으면 보내지 않는다");
  const { cookie } = await call("/api/admin/setup", { code: CODE, salt: SALT, key: KEY });
  assert.equal((await call("/api/admin/push", { ...p.sub, test: true }, cookie)).status, 200);
  assert.equal((await p.open(sent[0].body)).tag, "test");
  // 서명이 알려준 공개 열쇠와 맞는지
  const { key } = (await call("/api/admin/push", undefined, cookie)).body, [, jwt, k] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(sent[0].headers.Authorization), [h, c, sig] = jwt.split(".");
  assert.equal(k, key);
  const pk = await crypto.subtle.importKey("raw", b(key), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pk, b(sig), new TextEncoder().encode(`${h}.${c}`)));
  assert.equal(JSON.parse(Buffer.from(c, "base64url")).aud, "https://fcm.googleapis.com");

  const { body } = await call("/api/reservations", book({ name: "비밀이름" })); assert.deepEqual(Object.keys(body), ["token"]);
  for (let i = 0; i < 3; i++) assert.equal((await call(`/api/reservations/${body.token}/report`, {})).body.status, "PAYMENT_REPORTED");
  assert.equal(sent.length, 3, "시험 + 신청 + 입금 신고");
  const [a, r] = [await p.open(sent[1].body), await p.open(sent[2].body)];
  assert.match(a.title, /새 예약 신청/); assert.match(a.body, /10:00~12:00 · 2명 · 10,000원/); assert.equal(r.title, "연습실 계좌이체 확인하기");
  assert.doesNotMatch(JSON.stringify([a, r]), /비밀이름|010/, "이름과 연락처는 넣지 않는다");

  status = 500; assert.equal((await call("/api/reservations", book({ start: 13, end: 14 }))).status, 201, "알림이 실패해도 예약은 된다"); assert.equal((await s.devices()).length, 1);
  status = 410; await call("/api/reservations", book({ start: 14, end: 15 })); assert.equal((await s.devices()).length, 0);
  status = 201; await call("/api/admin/push", p.sub, cookie); await call("/api/admin/push", { endpoint: p.sub.endpoint, on: false }, cookie); assert.equal((await s.devices()).length, 0);
  for (let i = 0; i < 5; i++) assert.equal((await call("/api/admin/push", { ...p.sub, endpoint: p.sub.endpoint + i }, cookie)).status, 200);
  assert.equal((await call("/api/admin/push", p.sub, cookie)).status, 409); assert.equal((await call("/api/admin/push", { ...p.sub, endpoint: p.sub.endpoint + 1 }, cookie)).status, 200);
});

test("알림 서버가 아닌 주소는 등록할 수 없다", async () => {
  const { sub } = await phone("x"); assert.ok(validSubscription(sub));
  for (const endpoint of ["http://fcm.googleapis.com/x", "https://evil.example/x", "https://fcm.googleapis.com.evil.example/x", "https://a@fcm.googleapis.com/x", "https://127.0.0.1/x", "x", null]) assert.ok(!validSubscription({ ...sub, endpoint }), String(endpoint));
  assert.ok(!validSubscription({ ...sub, auth: "AA" }));
});

// ---------------- 확정 안내 메일
/** 지메일 역할을 하는 가짜 서버. fail 에 명령 이름과 응답을 넣으면 그 단계에서 거절한다 */
function fakeGmail(fail = {}) {
  const log = { mails: [], lines: [], closed: 0 };
  const open = async (host, port) => {
    assert.deepEqual([host, port], ["smtp.gmail.com", 465]);
    let ctl, buf = "", data = false; const te = new TextEncoder(), say = s => { for (const part of s.match(/.{1,7}/gs)) ctl.enqueue(te.encode(part)); };   // 응답이 잘게 나뉘어 와도 읽어야 한다
    return {
      readable: new ReadableStream({ start(c) { ctl = c; say("220 hi\r\n"); } }), close: async () => { log.closed++; },
      writable: new WritableStream({ write(chunk) {
        buf += new TextDecoder().decode(chunk);
        for (let i; (i = buf.indexOf(data ? "\r\n.\r\n" : "\r\n")) >= 0;) {
          const line = buf.slice(0, i); buf = buf.slice(i + (data ? 5 : 2));
          if (data) { log.mails.push(line); data = false; say(fail.BODY ?? "250 ok\r\n"); continue; }
          log.lines.push(line); const cmd = line.split(/[ :]/)[0];
          if (fail[cmd] === "silent") continue;
          if (fail[cmd]) { say(fail[cmd]); continue; }
          if (cmd === "DATA") data = true;
          say({ EHLO: "250-a\r\n250-AUTH PLAIN\r\n250 ok\r\n", AUTH: "235 ok\r\n", DATA: "354 go\r\n", QUIT: "221 bye\r\n" }[cmd] ?? "250 ok\r\n");
        }
      } }),
    };
  };
  return { log, mailer: mailerOf({ GMAIL_USER: " room@gmail.com ", GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop" }, open) };
}
const words = s => s.replace(/\r\n /g, "").replace(/=\?UTF-8\?B\?(.*?)\?=/g, (_, x) => Buffer.from(x, "base64").toString());
const parse = raw => { const [h, b] = raw.split("\r\n\r\n"); return { head: words(h), raw: h, body: Buffer.from(b, "base64").toString() }; };

test("메일 설정은 주소와 앱 비밀번호가 모두 있어야 켜진다", () => {
  assert.equal(mailerOf({}), null); assert.equal(mailerOf({ GMAIL_USER: "a@gmail.com" }), null); assert.equal(mailerOf({ GMAIL_USER: "x", GMAIL_APP_PASSWORD: "y" }), null);
  assert.equal(fakeGmail().mailer.pass, "abcdefghijklmnop");
});

test("한글 제목이 길어도 메일 형식을 지키고 줄바꿈으로 헤더를 끼워 넣을 수 없다", () => {
  const raw = compose({ from: "room@gmail.com", to: "a@b.co", subject: "가나다라마바사아자차카타파하 🎵 길고 긴 제목입니다\r\nBcc: x@y.zz", text: "안녕\n.\n끝" }), m = parse(raw);
  assert.ok(raw.split("\r\n").every(l => l.length <= 78)); assert.match(m.head, /Subject: 가나다라마바사아자차카타파하 🎵 길고 긴 제목입니다 Bcc: x@y\.zz/);
  assert.doesNotMatch(m.raw, /^Bcc/m); assert.equal(m.body, "안녕\r\n.\r\n끝");
});

test("취소·만료되면 어떤 상태였든 그 시간을 바로 다시 예약할 수 있다", async () => {
  let t = Date.now(); const s = createStore(openD1(":memory:"), { now: () => t }); await s.init(); await s.saveSettings({ ...CFG, openHour: 10, closeHour: 12 });
  const book = () => s.create({ ...req({ date: TOMORROW }), start: 10, end: 12, expected: 2 * CFG.price }), look = async () => [...(await s.day(TOMORROW)).slots.map(x => x.status), (await s.month(TOMORROW.slice(0, 7)))[TOMORROW]].join();
  const FREE = "available,available,available", newest = async () => (await s.adminList({ tab: "ALL" })).rows.reduce((a, b) => a.id > b.id ? a : b).id;
  await book(); assert.equal(await look(), "held,held,full"); await s.cancel(await newest()); assert.equal(await look(), FREE, "입금 대기 중 취소");
  await s.report((await book()).token); await s.cancel(await newest()); assert.equal(await look(), FREE, "입금 신고 후 취소");
  await book(); await s.confirm(await newest()); assert.equal(await look(), "booked,booked,full"); await s.cancel(await newest()); assert.equal(await look(), FREE, "확정 후 취소");
  await book(); t += (CFG.depositDeadlineMinutes ?? 60) * 60e3 + 1; assert.equal(await look(), FREE, "입금 기한 만료"); await book();
});

test("앱 비밀번호 대신 구글 스크립트로 보낼 수 있다", async () => {
  const env = { GMAIL_USER: "room@gmail.com", MAIL_SCRIPT_URL: "https://script.google.com/macros/s/AKfy-c_1/exec", MAIL_SCRIPT_KEY: "k1" }, sent = [], src = await readFile(new URL("../mail-script.gs", import.meta.url), "utf8");
  const google = (key, fail) => new Function("MailApp", "Utilities", "ContentService", src.replace(/const KEY = ".*"/, `const KEY = "${key}"`) + "; return doPost;")(
    { sendEmail: (...a) => { if (fail) throw new Error(fail); sent.push(a); } }, { base64Decode: x => x, newBlob: (...a) => a }, { MimeType: { JSON: 1 }, createTextOutput: s => ({ setMimeType: () => s }) });
  const via = (key, fail) => mailerOf(env, null, async (url, o) => { assert.equal(url, env.MAIL_SCRIPT_URL); return new Response(google(key, fail)({ postData: { contents: o.body } })); });
  const mail = { to: "a@b.co", subject: "제목", text: "본문", image: "/9j/AAAA" }, code = c => e => e.code === c;
  await sendMail(via("k1"), mail); assert.deepEqual(sent, [["a@b.co", "제목", "본문", { name: "For Artist 건대점", attachments: [["/9j/AAAA", "image/jpeg", "guide.jpg"]] }]]);
  await sendMail(via("k1"), { ...mail, image: null }); assert.deepEqual(sent[1][3], { name: "For Artist 건대점" });
  await assert.rejects(sendMail(via("other"), mail), code("SCRIPT")); assert.equal(sent.length, 2);
  await assert.rejects(sendMail(via("k1", "Service invoked too many times for one day: email."), mail), code("LIMIT")); await assert.rejects(sendMail(via("k1", "boom"), mail), code("SEND"));
  await assert.rejects(sendMail(mailerOf(env, null, async () => new Response("<html>로그인")), mail), code("SCRIPT"));
  await assert.rejects(sendMail(mailerOf(env, null, async () => { throw new Error("net"); }), mail), code("SEND"));
  assert.ok(mailerOf({ ...env, GMAIL_APP_PASSWORD: "p" }).script, "둘 다 있으면 스크립트"); assert.equal(mailerOf({ ...env, GMAIL_APP_PASSWORD: "p", MAIL_SCRIPT_KEY: "" }).pass, "p");
  for (const MAIL_SCRIPT_URL of ["https://evil.example/exec", "https://script.google.com.evil.example/macros/s/a/exec", "https://script.google.com/macros/s/a/dev"]) assert.equal(mailerOf({ ...env, MAIL_SCRIPT_URL }), null);
});

test("이용 방법의 인사말 다음에 예약 내용이 들어가고, 안내 사진이 첨부된다", async () => {
  const pic = "/9j/" + "QUJD".repeat(300), { log, mailer } = fakeGmail();
  const r = { email: "a@b.co", name: "손님", code: "ABC234", date: NEXT, start: 10, end: 12, people: 2, amount: 10000, token: "t".repeat(32) };
  const s = { ...CFG, access: { ...CFG.access, usageGuide: "안녕하세요, 테스트점입니다.\n감사합니다.\n\n■ 위치\n지하 1층\n■ 비밀번호\n정문 1234*\n테스트점 드림" } };
  await sendMail(mailer, guideMail(r, s, "https://x.example", pic));
  const [, h, edge, text, file] = /^([\s\S]*?boundary="([^"]+)")\r\n\r\n--\2\r\n([\s\S]*?)\r\n--\2\r\n([\s\S]*?)\r\n--\2--/.exec(log.mails[0]), body = parse(text).body, at = x => { const i = body.indexOf(x); assert.ok(i >= 0, x); return i; };
  assert.match(words(h), /From: For Artist 건대점 <room@gmail\.com>/); assert.ok(log.mails[0].split("\r\n").every(l => l.length <= 90));
  assert.ok(at("안녕하세요, 테스트점") < at("■ 예약 내용") && at("ABC234") < at("■ 위치") && at("정문 1234*") < at("테스트점 드림") && at("테스트점 드림") < at(`문의사항은 카카오톡(KakaoTalk)으로 남겨주세요. 아이디: ${KAKAO}`)); assert.equal(body.match(/안녕하세요/g).length, 1);
  assert.match(file, /^Content-Type: image\/jpeg/); assert.equal(file.split("\r\n\r\n")[1].replace(/\r\n/g, ""), pic);
});

test("안내 사진은 관리자와 확정된 손님만 볼 수 있다", async t => {
  for (const make of Object.values(targets)) {
    const { s, base, send } = await make(t); await s.init(); await s.saveSettings(CFG); let cookie = "";
    const call = async (path, body) => { const r = await send(path, { headers: { "Content-Type": "application/json", Cookie: cookie }, ...(body && { method: "POST", body: JSON.stringify(body) }) }, "10.0.0.1"); cookie = r.headers.get("set-cookie")?.split(";")[0] ?? cookie; return { status: r.status, body: await r.json() }; };
    const pic = "/9j/" + "QUJD".repeat(100_000);
    assert.equal((await call("/api/admin/image", { data: pic })).status, 401); assert.equal((await call("/api/admin/image")).status, 401);
    const { token } = (await call("/api/reservations", req({ date: TOMORROW }))).body;
    await call("/api/admin/setup", { code: CODE, salt: SALT, key: KEY });
    assert.equal((await call("/api/admin/image", { data: pic })).status, 200, base); assert.equal((await call("/api/admin/image")).body.data, pic);
    for (const data of ["PHN2Zz4=", "/9j/<script>", 5, pic + "A".repeat(220_000)]) assert.equal((await call("/api/admin/image", { data })).status, 400);
    assert.equal((await call("/api/admin/image", { data: "A".repeat(700_000) })).status, 413);
    assert.equal((await call(`/api/reservations/${token}/image`)).status, 404, "확정 전"); const id = await idOf(s);
    await call(`/api/admin/reservations/${id}/confirm`, {}); assert.equal((await call(`/api/reservations/${token}/image`)).body.data, pic); assert.equal((await call(`/api/reservations/${token}`)).body.access.image, true);
    await call(`/api/admin/reservations/${id}/cancel`, {}); assert.equal((await call(`/api/reservations/${token}/image`)).status, 404, "취소 후");
    await call("/api/admin/image", { data: null }); assert.equal((await call("/api/admin/image")).body.data, null);
  }
});

test("확정하면 이메일을 적은 손님에게만 안내가 가고, 실패해도 예약은 확정된다", async () => {
  const s = createStore(openD1(":memory:")); await s.init(); await s.saveSettings({ ...CFG, access: { roomNumber: "B1", doorPassword: "SECRET77", usageGuide: "불을 꺼주세요" } });
  let gmail = fakeGmail(), cookie = "";
  const call = async (path, body, over = {}) => {
    const r = await handleApi(new Request(`https://booking.example${path}`, { headers: { "Content-Type": "application/json", Cookie: cookie }, ...(body && { method: "POST", body: JSON.stringify(body) }) }), { store: s, ip: "10.0.0.1", setupCode: CODE, mailer: gmail.mailer, ...over });
    cookie = r.headers.get("set-cookie")?.split(";")[0] ?? cookie; return { status: r.status, body: await r.json() };
  };
  assert.equal((await call("/api/admin/mail", {})).status, 401); assert.equal((await call("/api/admin/reservations/1/mail", {})).status, 401);
  await call("/api/admin/setup", { code: CODE, salt: SALT, key: KEY });
  const book = async o => { const { body } = await call("/api/reservations", req({ date: TOMORROW, ...o })); return { ...body, id: (await all(s)).find(r => r.token === body.token)?.id }; };
  assert.equal((await call("/api/info")).body.mail, true); assert.equal((await call("/api/info", undefined, { mailer: null })).body.mail, false);
  for (const email of ["x", "a@b", "a b@c.co", "a@b.co\r\nRCPT TO:<z@z.zz>", "a@b.co>", "<a@b.co", "a,b@c.co", 5]) assert.equal((await call("/api/reservations", req({ date: TOMORROW, email }))).status, 400, String(email));

  const a = await book({ email: "guest@example.com" }); assert.equal(gmail.log.mails.length, 0, "신청 때는 보내지 않는다");
  assert.equal((await call(`/api/admin/reservations/${a.id}/mail`, {})).body.mail, "none", "확정 전에는 보내지 않는다");
  assert.deepEqual((await call(`/api/admin/reservations/${a.id}/confirm`, {})).body, { mail: "sent" });
  const m = parse(gmail.log.mails[0]);
  assert.ok(gmail.log.lines.includes("RCPT TO:<guest@example.com>")); assert.equal(Buffer.from(gmail.log.lines[1].split(" ")[2], "base64").toString(), "\0room@gmail.com\0abcdefghijklmnop");
  assert.match(m.head, /예약이 확정되었어요/); for (const x of ["B1", "불을 꺼주세요", `https://booking.example/r/${a.token}`, "10:00 ~ 12:00"]) assert.ok(m.body.includes(x), x);
  assert.doesNotMatch(m.body, /SECRET77/, "출입 비밀번호는 메일에 적지 않는다"); assert.equal(gmail.log.closed, 1);
  assert.equal((await call(`/api/admin/reservations/${a.id}/confirm`, {})).status, 409); assert.equal(gmail.log.mails.length, 1, "두 번 눌러도 한 통");
  const v = (await call(`/api/reservations/${a.token}`)).body; assert.deepEqual([v.email, v.mailState], ["guest@example.com", "SENT"]); assert.ok(!("mailError" in v) && !("rid" in v));

  const b2 = await book({ start: 13, end: 14 }); assert.equal((await call(`/api/admin/reservations/${b2.id}/confirm`, {})).body.mail, "none"); assert.equal(gmail.log.mails.length, 1);

  for (const [fail, reason] of [[{ AUTH: "535 bad\r\n" }, /앱 비밀번호/], [{ RCPT: "550 no\r\n" }, /받는 주소/], [{ BODY: "552 no\r\n" }, /552/]]) {
    gmail = fakeGmail(fail); const c = await book({ start: 15, end: 16, email: "guest@example.com" });
    const r = (await call(`/api/admin/reservations/${c.id}/confirm`, {})).body; assert.equal(r.mail, "failed"); assert.match(r.reason, reason); assert.equal(gmail.log.closed, 1);
    const row = (await all(s)).find(x => x.id === c.id); assert.deepEqual([row.status, row.mailState], ["CONFIRMED", "FAILED"]);
    gmail = fakeGmail(); assert.equal((await call(`/api/admin/reservations/${c.id}/mail`, {})).body.mail, "sent", "다시 보내기");
    await call(`/api/admin/reservations/${c.id}/cancel`, {});
  }
  assert.equal((await call("/api/admin/mail", {})).status, 200); assert.ok(gmail.log.lines.includes("RCPT TO:<room@gmail.com>"));
  assert.equal((await call("/api/admin/export?after=0")).body[0].email, "guest@example.com");
});

test("메일 서버가 답하지 않으면 기다리다 포기한다", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] }); const { mailer, log } = fakeGmail({ MAIL: "silent" });
  const p = assert.rejects(sendMail(mailer, { to: "a@b.co", subject: "x", text: "y" }), /응답하지 않아요/);
  for (let i = 0; i < 50; i++) await new Promise(r => setImmediate(r));
  t.mock.timers.tick(15_000); await p; assert.equal(log.closed, 1);
});

test("보관 기간이 지나면 이메일도 지운다", async () => {
  const { s, clock, db } = await setup(); await s.create(req({ email: "a@b.co" })); await s.saveSettings({ ...CFG, privacy: { operator: "", officer: "", contact: "", retentionDays: 90 } });
  clock.t = kstEpoch("2027-06-10", 12); assert.equal(await s.cleanup(), 1); assert.equal(count(db, "mails"), 0);
});

test("방문자를 한국 날짜별로 세고, 세기 전 날짜와 0명인 날을 구분한다", async () => {
  const { s, clock } = await setup(23), stats = async () => (await s.adminList()).visits;
  const none = await stats(); assert.deepEqual([none.since, none.today, none.week, none.total], [null, 0, 0, 0]); assert.ok(none.days.every(d => d.people === null));
  await Promise.all([s.visit(true), s.visit(true), s.visit(false)]); clock.t += 3600e3;   // 자정이 지나면 다음 날
  await s.visit(false); let v = await stats();
  assert.deepEqual([v.since, v.today, v.week, v.total, v.firsts], [DAY, 1, 4, 4, 2]); assert.deepEqual(v.days.slice(-3).map(d => [d.date, d.people]), [[addDays(DAY, -1), null], [DAY, 3], [NEXT, 1]]);
  clock.t += 8 * 86400e3; v = await stats(); assert.deepEqual([v.days.length, v.today, v.week, v.total], [14, 0, 0, 4]);
});

test("방문 요청: 로봇은 세지 않고, 한 곳에서 너무 많이 보내면 멈추고, 숫자는 관리자만 본다", async t => {
  for (const make of Object.values(targets)) {
    const { s, send } = await make(t); await s.init(); const total = async () => (await s.adminList()).visits.total;
    const go = (ip, ua = "Mozilla/5.0", body = { first: true }) => send("/api/visit", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": ua }, body: JSON.stringify(body) }, ip);
    const r = await go("10.0.0.1"); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true });
    await go("10.0.0.2", "Mozilla/5.0 (compatible; Googlebot/2.1)"); assert.equal(await total(), 1);
    for (let i = 0; i < 65; i++) await go("10.0.0.3", "Mozilla/5.0", { first: "x" });
    const v = (await s.adminList()).visits; assert.deepEqual([v.total, v.firsts], [61, 1]);
    assert.equal((await send("/api/admin/list", { headers: {} }, "10.0.0.1")).status, 401); assert.ok(!("visits" in await (await send("/api/info", { headers: {} }, "10.0.0.1")).json()));
  }
});

test("이미 쓰던 DB(구조 1)도 예약을 그대로 두고 새 구조로 바뀐다", async () => {
  const { s, db } = await setup(); await s.create(req());
  db.raw.exec("DROP TABLE devices; DROP TABLE mails; DROP TABLE files; DROP TABLE visits; UPDATE meta SET value = '1' WHERE key = 'schema'"); const salt = db.raw.prepare("SELECT value v FROM meta WHERE key = 'ipSalt'").get().v;
  const s2 = createStore(db, { now: () => kstEpoch(DAY, 9) }); await s2.init();
  assert.equal((await s2.devices()).length, 0); assert.equal((await all(s2)).length, 1); assert.equal((await s2.settings()).bank.bankName, "테스트은행");
  assert.equal(db.raw.prepare("SELECT value v FROM meta WHERE key = 'ipSalt'").get().v, salt);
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
