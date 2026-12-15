// 관리자 휴대폰 알림 (Web Push). 외부 패키지 없이 표준 암호 기능만 쓴다.
// 내용은 RFC 8291 방식으로 암호화해서, 중간에서 전달하는 구글·애플 서버는 읽을 수 없다.
const enc = new TextEncoder(), EC = { name: "ECDH", namedCurve: "P-256" }, SIGN = { name: "ECDSA", namedCurve: "P-256" };
export const toB64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromB64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

// 정해진 알림 서버로만 보낸다 (서버가 엉뚱한 주소로 요청하지 않도록)
const HOSTS = /^(fcm\.googleapis\.com|web\.push\.apple\.com|([\w-]+\.)+push\.apple\.com|([\w-]+\.)+push\.services\.mozilla\.com|([\w-]+\.)+notify\.windows\.com)$/;
export function validSubscription(s) {
  try {
    const u = new URL(s.endpoint), p = fromB64(s.p256dh);
    return s.endpoint.length < 1000 && u.protocol === "https:" && !u.port && !u.username && HOSTS.test(u.hostname) && p.length === 65 && p[0] === 4 && fromB64(s.auth).length === 16;
  } catch { return false; }
}

export async function newVapid() {
  const k = await crypto.subtle.exportKey("jwk", (await crypto.subtle.generateKey(SIGN, true, ["sign", "verify"])).privateKey);
  return { kty: k.kty, crv: k.crv, x: k.x, y: k.y, d: k.d };
}
export const vapidPublic = k => toB64(join(new Uint8Array([4]), fromB64(k.x), fromB64(k.y)));

/** 내용 암호화 (aes128gcm). fixed 는 표준 문서의 예제로 검사할 때만 쓴다 */
export async function encrypt(text, sub, fixed) {
  const pair = fixed?.pair ?? await crypto.subtle.generateKey(EC, true, ["deriveBits"]), salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const theirs = fromB64(sub.p256dh), ours = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", theirs, EC, false, []) }, pair.privateKey, 256);
  const hkdf = async (ikm, s, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: s, info }, await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));
  const ikm = await hkdf(shared, fromB64(sub.auth), join(enc.encode("WebPush: info\0"), theirs, ours), 32);
  const key = await crypto.subtle.importKey("raw", await hkdf(ikm, salt, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const iv = await hkdf(ikm, salt, enc.encode("Content-Encoding: nonce\0"), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, join(enc.encode(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, 65]), ours, body);
}

async function authorization(endpoint, vapid, site) {
  const part = o => toB64(enc.encode(JSON.stringify(o)));
  const head = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: site })}`;
  const key = await crypto.subtle.importKey("jwk", vapid, SIGN, false, ["sign"]);
  return `vapid t=${head}.${toB64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(head)))}, k=${vapidPublic(vapid)}`;
}

/** 알림 하나를 보낸다. "ok" | "gone"(기기에서 꺼짐) | "fail" */
export async function sendPush(sub, data, vapid, site) {
  try {
    const r = await fetch(sub.endpoint, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000), body: await encrypt(JSON.stringify(data), sub),
      headers: { Authorization: await authorization(sub.endpoint, vapid, site), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high" },
    });
    if (r.ok) return "ok";
    if (r.status === 404 || r.status === 410) return "gone";
    console.error("알림 발송 실패", r.status, (await r.text()).slice(0, 200));
  } catch (e) { console.error("알림 발송 실패", e.message); }
  return "fail";
}
