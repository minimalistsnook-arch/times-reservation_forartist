// /api 요청 처리. Cloudflare Workers와 Node가 같은 코드를 쓴다.
import { BizError, sha } from "./store.mjs";
import { sendPush } from "./push.mjs";
import { sendMail, guideMail, MailError } from "./mail.mjs";

// 화면 파일에는 public/_headers 로 같은 값을 붙인다 (테스트가 둘이 같은지 확인)
export const SECURITY = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; connect-src 'self'; manifest-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; font-src https://cdn.jsdelivr.net; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
};
const MIN15 = 15 * 60e3, HOUR = 3600e3;
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { ...SECURITY, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
});

async function readBody(req, max = 50_000) {
  if (!/^application\/json\b/.test(req.headers.get("content-type") ?? "")) throw new BizError("잘못된 요청이에요.", "BAD_REQUEST", 415);
  const chunks = []; let size = 0;
  if (req.body) for await (const c of req.body) {
    if ((size += c.length) > max) throw new BizError("내용이 너무 길어요.", "TOO_LARGE", 413);
    chunks.push(c);
  }
  const all = new Uint8Array(size); let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  let v; try { v = JSON.parse(new TextDecoder().decode(all)); } catch { v = null; }
  if (!v || typeof v !== "object") throw new BizError("잘못된 요청이에요.", "BAD_REQUEST");
  return v;
}

/** 등록된 기기에 알림을 보내고, 알림이 꺼진 기기는 목록에서 지운다 */
async function notify(store, site, alert, list) {
  list ??= await store.devices();
  if (!list.length) return [];
  const vapid = await store.vapid();
  return Promise.all(list.map(async d => {
    const r = await sendPush(d, alert, vapid, site);
    if (r === "gone") await store.removeDevice(d.endpoint);
    return r;
  }));
}

const MAIL_FAIL = { SCRIPT: "구글 스크립트에 연결하지 못했어요. 코드의 KEY와, 배포할 때 액세스 권한을 ‘모든 사용자’로 골랐는지 확인해주세요.", LIMIT: "오늘 지메일로 보낼 수 있는 양을 다 썼어요. 내일 다시 보내주세요.", AUTH: "지메일 로그인에 실패했어요. 지메일 주소와 앱 비밀번호를 확인해주세요.", ADDRESS: "받는 주소로 보낼 수 없어요." };
const mailFail = e => MAIL_FAIL[e.code] ?? e.message;
/** 확정 안내 메일. "none"(이메일 안 적음) | "off"(발송 설정 없음) | "sent" | "failed". 실패해도 예약 확정은 그대로다 */
async function mailGuide(store, mailer, site, id) {
  const job = await store.mailJob(id);
  if (!job) return { mail: "none" };
  if (!mailer) return { mail: "off" };
  try { await sendMail(mailer, guideMail(job.row, job.settings, site, job.image)); } catch (e) {
    if (!(e instanceof MailError)) throw e;
    console.error("메일 발송 실패", e.code, e.message);
    await store.setMail(id, "FAILED", mailFail(e));
    return { mail: "failed", reason: mailFail(e) };
  }
  await store.setMail(id, "SENT");
  return { mail: "sent" };
}

async function route(req, { store, ip, setupCode, hosting, mailer = null, defer = () => {} }) {
  const url = new URL(req.url), path = url.pathname, query = url.searchParams, key = `${req.method} ${path}`;
  let body = {};
  if (req.method === "POST") {
    const origin = req.headers.get("origin");   // 다른 사이트에서 보낸 요청 차단
    let host = ""; try { host = new URL(origin).host; } catch { /* 아래에서 거절 */ }
    if (origin && host !== url.host) throw new BizError("허용되지 않은 요청이에요.", "FORBIDDEN", 403);
    body = await readBody(req, path === "/api/admin/image" ? 650_000 : undefined);
  }
  await store.init();
  // 알림은 손님을 기다리게 하지 않고 뒤에서 보낸다. 실패해도 예약에는 영향이 없다
  const later = alert => { if (alert) defer(notify(store, url.origin, alert).catch(e => console.error("알림 실패", e.message))); };

  // ---- 고객
  if (key === "GET /api/info") return json(200, { ...await store.publicInfo(), hosting, mail: !!mailer });
  if (key === "GET /api/month") return json(200, await store.month(query.get("m")));
  if (key === "GET /api/day") return json(200, await store.day(query.get("d")));
  if (key === "POST /api/visit") {   // 브라우저마다 하루 한 번 온다. 검색 로봇은 세지 않고, 한 곳에서 숫자를 부풀리지 못하게 막는다
    const robot = /bot|crawl|spider|preview|headless|scrap/i.test(req.headers.get("user-agent") ?? "");
    if (!robot && await store.hit(await store.ipKey("visit", ip), 60, HOUR)) await store.visit(body.first === true);
    return json(200, { ok: true });
  }
  if (key === "POST /api/reservations") {
    if (!await store.hit(await store.ipKey("booking", ip), 20, HOUR)) throw new BizError("신청이 너무 많아요. 잠시 후 다시 시도해주세요.", "RATE", 429);
    const r = await store.create(body); later(r.alert);
    return json(201, { token: r.token });
  }
  const m = /^\/api\/reservations\/([\w-]{32})(\/report)?$/.exec(path);
  if (m && req.method === "GET" && !m[2]) return json(200, await store.view(m[1]));
  if (m && req.method === "POST" && m[2]) { const r = await store.report(m[1]); later(r.alert); return json(200, r.view); }
  const pic = /^\/api\/reservations\/([\w-]{32})\/image$/.exec(path);
  if (pic && req.method === "GET") return json(200, { data: await store.guestImage(pic[1]) });
  if (!path.startsWith("/api/admin/")) throw new BizError("없는 주소예요.", "NOT_FOUND", 404);

  // ---- 관리자 로그인
  const sid = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.get("cookie") ?? "")?.[1], authed = await store.validSession(sid);
  const cookie = (v, age) => ({ "Set-Cookie": `sid=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${url.protocol === "https:" ? "; Secure" : ""}` });
  const login = async () => { const s = await store.newSession(); return json(200, { ok: true }, cookie(s.token, s.maxAge)); };
  const attempt = async () => {   // 비밀번호를 확인하기 전에 먼저 센다 (동시 시도 우회 방지)
    const k = await store.ipKey("login", ip);
    if (!await store.hit(k, 8, MIN15)) throw new BizError("시도가 너무 많아요. 15분 뒤에 다시 시도해주세요.", "RATE", 429);
    return k;
  };
  if (key === "GET /api/admin/me") {
    const a = await store.admin();
    return json(200, { authed, needsSetup: !a, salt: a?.salt ?? null });
  }
  if (key === "POST /api/admin/setup") {
    const k = await attempt();
    if (!setupCode || setupCode.length < 12) throw new BizError("서버에 설정 코드(SETUP_CODE, 12자 이상)가 아직 없어요.", "NO_CODE", 503);
    if (await sha(String(body.code ?? "")) !== await sha(setupCode)) throw new BizError("설정 코드가 맞지 않아요.", "BAD_CODE", 403);
    if (!await store.createAdmin(body.salt, body.key)) throw new BizError("이미 관리자 비밀번호가 설정되어 있어요.", "DONE", 409);
    await store.clearHits(k);
    return login();
  }
  if (key === "POST /api/admin/login") {
    const k = await attempt();
    if (!await store.checkKey(body.key)) throw new BizError("비밀번호가 맞지 않아요.", "BAD_LOGIN", 401);
    await store.clearHits(k);
    return login();
  }

  // ---- 관리자 기능
  if (!authed) throw new BizError("로그인이 필요해요.", "LOGIN", 401);
  if (key === "GET /api/admin/list") return json(200, await store.adminList({ tab: query.get("tab") ?? "ACTION", q: query.get("q") ?? "" }));
  if (key === "GET /api/admin/settings") return json(200, await store.settings());
  if (key === "POST /api/admin/settings") return json(200, await store.saveSettings(body));
  if (key === "GET /api/admin/export") return json(200, await store.exportRows(Number(query.get("after")) || 0));
  if (key === "GET /api/admin/push") return json(200, { key: await store.pushKey() });
  if (key === "POST /api/admin/push") {
    const d = { endpoint: body.endpoint, p256dh: body.p256dh, auth: body.auth };
    if (body.on === false) { await store.removeDevice(d.endpoint); return json(200, { ok: true }); }
    await store.addDevice(d);
    if (!body.test) return json(200, { ok: true });
    const [r] = await notify(store, url.origin, { title: "연습실 예약 알림", body: "이 휴대폰에서 예약 알림이 켜졌습니다.", tag: "test" }, [d]);
    if (r !== "ok") await store.removeDevice(d.endpoint);
    if (r !== "ok") throw new BizError("시험 알림을 보내지 못했어요. 잠시 후 다시 해주세요.", "PUSH", 502);
    return json(200, { ok: true });
  }
  if (key === "POST /api/admin/read") { await store.readAll(); return json(200, { ok: true }); }
  if (key === "POST /api/admin/logout") { await store.endSession(sid); return json(200, { ok: true }, cookie("", 0)); }
  if (key === "POST /api/admin/password") {
    const k = await attempt();
    if (!await store.checkKey(body.current)) throw new BizError("현재 비밀번호가 맞지 않아요.", "BAD_LOGIN", 403);
    await store.changePassword(body.salt, body.key); await store.clearHits(k);
    return login();
  }
  if (key === "GET /api/admin/mail") return json(200, { from: mailer?.user ?? null });
  if (key === "GET /api/admin/image") return json(200, { data: await store.image() });
  if (key === "POST /api/admin/image") { await store.setImage(body.data ?? null); return json(200, { ok: true }); }
  if (key === "POST /api/admin/mail") {   // 시험 메일은 손님이 받을 모습 그대로, 보내는 지메일 자신에게만
    if (!mailer) throw new BizError("메일 발송 설정이 아직 없어요.", "NO_MAIL", 409);
    const s = await store.settings(), sample = { email: mailer.user, name: "(시험) 홍길동", code: "TEST00", date: (await store.publicInfo()).today, start: 14, end: 16, people: 2, amount: 2 * s.price };
    try { await sendMail(mailer, guideMail(sample, s, url.origin, await store.image())); }
    catch (e) { if (e instanceof MailError) throw new BizError(mailFail(e), "MAIL", 502); throw e; }
    return json(200, { ok: true });
  }
  const a = /^\/api\/admin\/reservations\/(\d{1,12})\/(confirm|cancel|mail)$/.exec(path);
  if (a && req.method === "POST") {
    const id = Number(a[1]);
    if (a[2] === "cancel") { await store.cancel(id, body.reason ?? ""); return json(200, { ok: true }); }
    if (a[2] === "confirm") await store.confirm(id);
    return json(200, await mailGuide(store, mailer, url.origin, id));
  }
  throw new BizError("없는 주소예요.", "NOT_FOUND", 404);
}

/** 요청 하나를 처리한다. ctx = { store, ip, setupCode, hosting, mailer, defer } */
export async function handleApi(req, ctx) {
  try { return await route(req, ctx); } catch (e) {
    if (e instanceof BizError) return json(e.status, { error: e.message, code: e.code });
    console.error(e);
    return json(500, { error: "서버에 문제가 생겼어요. 잠시 후 다시 시도해주세요.", code: "SERVER" });
  }
}
