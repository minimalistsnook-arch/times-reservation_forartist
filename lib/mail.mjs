// 확정 안내 메일. 운영자의 지메일로 보낸다(Google Apps Script 또는 SMTP + 앱 비밀번호). 외부 패키지 없음.
import { hl, dko, won, validEmail } from "../public/shared.js";

const HOST = "smtp.gmail.com", PORT = 465, TIMEOUT = 15_000;
const utf8 = s => new TextEncoder().encode(s);
const b64 = bytes => { let s = ""; for (const x of bytes) s += String.fromCharCode(x); return btoa(s); };
const wrap = s => s.replace(/.{1,76}/g, "$&\r\n");
/** 한글 제목·이름을 메일 헤더 형식으로. 한 조각이 75자를 넘지 않게 나눈다 */
const header = s => (Array.from(s.replace(/[\r\n]+/g, " ")).join("").match(/.{1,12}/gsu) ?? [""]).map(x => `=?UTF-8?B?${b64(utf8(x))}?=`).join("\r\n ");

export class MailError extends Error { constructor(message, code = "SEND") { super(message); this.code = code; } }

const SCRIPT_URL = /^https:\/\/script\.google\.com\/(?:a\/)?macros\/[\w./-]+\/exec$/;

/**
 * 환경변수로 발송 설정을 만든다. 주소와 함께 스크립트(URL + 키)나 앱 비밀번호가 있어야 켜진다. 둘 다 있으면 스크립트를 쓴다.
 * open(host, port) 는 암호화 연결을 연다
 */
export function mailerOf(env, open, post = (...a) => fetch(...a)) {
  const user = env.GMAIL_USER?.trim(), pass = env.GMAIL_APP_PASSWORD?.replace(/\s/g, ""), url = env.MAIL_SCRIPT_URL?.trim(), key = env.MAIL_SCRIPT_KEY?.trim();
  if (!user || !validEmail(user)) return null;
  if (key && SCRIPT_URL.test(url ?? "")) return { user, script: { url, key, post } };
  return pass ? { user, pass, open } : null;
}

/** mail-script.gs 로 보낸다. 구글은 결과를 다른 주소로 넘겨서(302) 돌려주므로 따라간다 */
async function viaScript({ url, key, post }, { to, subject, text, image }) {
  let body;
  try {
    const r = await post(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, to, subject, text, image: image ?? null, name: SENDER }), signal: AbortSignal.timeout(30_000) });
    body = await r.text();
  } catch (e) { throw new MailError(e.name === "TimeoutError" ? "메일 서버가 응답하지 않아요." : e.message); }
  let r; try { r = JSON.parse(body); } catch { throw new MailError("스크립트 대신 다른 화면이 응답함", "SCRIPT"); }   // 로그인 화면 등
  if (r?.ok === true) return;
  const error = String(r?.error ?? "알 수 없는 응답").slice(0, 200);
  throw new MailError(error, error === "KEY" ? "SCRIPT" : /too many times|quota|한도/i.test(error) ? "LIMIT" : /invalid email/i.test(error) ? "ADDRESS" : "SEND");
}

const SENDER = "For Artist 건대점";

/** image 는 JPEG의 base64. 있으면 첨부한다 */
export function compose({ from, to, subject, text, image = null, now = Date.now() }) {
  const body = ["Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", wrap(b64(utf8(text.replace(/\r?\n/g, "\r\n"))))], edge = `=_${crypto.randomUUID()}`;
  return [`From: ${header(SENDER)} <${from}>`, `To: <${to}>`, `Subject: ${header(subject)}`, `Date: ${new Date(now).toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${crypto.randomUUID()}@${from.split("@")[1]}>`, "MIME-Version: 1.0",
    ...(!image ? body : [`Content-Type: multipart/mixed; boundary="${edge}"`, "", `--${edge}`, ...body, `--${edge}`, 'Content-Type: image/jpeg; name="guide.jpg"', "Content-Transfer-Encoding: base64", 'Content-Disposition: attachment; filename="guide.jpg"', "", wrap(image), `--${edge}--`, ""])].join("\r\n");
}

/** 메일 한 통을 보낸다. 실패하면 MailError */
export async function sendMail(mailer, { to, subject, text, image }) {
  if (!validEmail(to)) throw new MailError("받는 주소가 올바르지 않아요.", "ADDRESS");
  if (mailer.script) return viaScript(mailer.script, { to, subject, text, image });
  let socket, timer;
  const talk = async () => {
    socket = await mailer.open(HOST, PORT);
    const reader = socket.readable.getReader(), writer = socket.writable.getWriter(), dec = new TextDecoder(); let buf = "";
    const reply = async () => {   // 여러 줄 응답은 "250 " 처럼 빈칸이 오는 줄에서 끝난다
      for (;;) {
        const m = /^(?:\d{3}-.*\r\n)*(\d{3}) .*\r\n/.exec(buf);
        if (m) { buf = buf.slice(m[0].length); return { code: Number(m[1]), text: m[0].trim() }; }
        const { value, done } = await reader.read();
        if (done) throw new MailError("메일 서버와의 연결이 끊겼어요.");
        buf += dec.decode(value, { stream: true });
      }
    };
    const step = async (line, want, code) => {
      if (line !== null) await writer.write(utf8(line + "\r\n"));
      const r = await reply();
      if (r.code !== want) throw new MailError(`메일 서버 응답 ${r.code}`, code);
    };
    await step(null, 220);
    await step("EHLO booking", 250);
    await step(`AUTH PLAIN ${b64(utf8(`\0${mailer.user}\0${mailer.pass}`))}`, 235, "AUTH");
    await step(`MAIL FROM:<${mailer.user}>`, 250);
    await step(`RCPT TO:<${to}>`, 250, "ADDRESS");
    await step("DATA", 354);
    await step(`${compose({ from: mailer.user, to, subject, text, image })}\r\n.`, 250);   // 여기까지 오면 접수 완료
    await writer.write(utf8("QUIT\r\n")).catch(() => {});
  };
  try {
    await Promise.race([talk(), new Promise((_, no) => { timer = setTimeout(() => no(new MailError("메일 서버가 응답하지 않아요.")), TIMEOUT); })]);
  } catch (e) {
    throw e instanceof MailError ? e : new MailError(e.message);
  } finally {
    clearTimeout(timer);
    try { Promise.resolve(socket?.close()).catch(() => {}); } catch { /* 이미 닫힘 */ }
  }
}

/** 예약 확정 안내. 관리자가 설정에 적은 '이용 방법'을 그대로 넣고, 첫 "■" 앞(인사말) 다음에 예약 내용을 끼워 넣는다 */
export function guideMail(r, settings, site, image) {
  const { access, privacy } = settings, guide = access.usageGuide.trim(), at = guide.search(/^■/m), hello = at > 0 ? guide.slice(0, at).trim() : "", rest = at > 0 ? guide.slice(at) : guide;
  return {
    to: r.email, image, subject: `[${SENDER}] 예약이 확정되었어요 · ${dko(r.date)} ${hl(r.start)}`,
    text: [...(hello ? [`${r.name}님,`, hello] : [`${r.name}님, 안녕하세요.`, "입금이 확인되어 연습실 예약이 확정되었습니다."]), "",
      "■ 예약 내용", `예약번호: ${r.code}`, `날짜: ${dko(r.date)}`, `시간: ${hl(r.start)} ~ ${hl(r.end)} (${r.end - r.start}시간)`, `인원: ${r.people}명`, `금액: ${won(r.amount)}`, ...(access.roomNumber ? [`방 번호: ${access.roomNumber}`] : []),
      ...(r.token ? [`예약 조회: ${site}/r/${r.token}`, "(링크를 아는 사람은 예약 정보를 볼 수 있으니 다른 분과 공유하지 마세요)"] : []), "",
      ...(rest ? [rest, ""] : []), ...(privacy.contact ? [`문의: ${privacy.contact}`] : []), "예약할 때 적어 주신 주소로 보낸 메일입니다."].join("\n"),
  };
}
