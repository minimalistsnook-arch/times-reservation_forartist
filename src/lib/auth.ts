import crypto from "node:crypto";
import type { NextRequest } from "next/server";

// 관리자 인증. 비밀번호는 환경변수 ADMIN_PASSWORD (.env.local) 로만 설정한다.
// 세션 쿠키 = "만료시각.HMAC" (서버 비밀키로 서명, httpOnly)

export const ADMIN_COOKIE = "admin_session";
const SESSION_HOURS = 12;

function secret(): string {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) throw new Error("ADMIN_PASSWORD 환경변수가 설정되지 않았습니다. .env.local 을 확인하세요.");
  // SESSION_SECRET 이 없으면 비밀번호에서 파생 (비밀번호를 바꾸면 기존 세션이 모두 무효화됨)
  return process.env.SESSION_SECRET || `pw:${pw}`;
}

function sign(payload: string) {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
}

function safeEqual(a: string, b: string) {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function isAdminConfigured() {
  return Boolean(process.env.ADMIN_PASSWORD);
}

export function checkPassword(input: string): boolean {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return false;
  return safeEqual(input, pw);
}

export function createSessionValue(now = Date.now()) {
  const exp = String(now + SESSION_HOURS * 3600_000);
  return { value: `${exp}.${sign(exp)}`, maxAge: SESSION_HOURS * 3600 };
}

export function verifySessionValue(value: string | undefined, now = Date.now()): boolean {
  if (!value || !isAdminConfigured()) return false;
  const [exp, sig] = value.split(".");
  if (!exp || !sig || !/^\d+$/.test(exp)) return false;
  if (Number(exp) < now) return false;
  return safeEqual(sig, sign(exp));
}

export function isAdminRequest(req: NextRequest): boolean {
  return verifySessionValue(req.cookies.get(ADMIN_COOKIE)?.value);
}

/** 상태를 바꾸는 요청은 같은 출처에서 온 것만 허용 (CSRF 방지) */
export function isSameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // 일부 환경(curl 등)은 Origin 을 보내지 않음. SameSite=Lax 쿠키가 1차 방어.
  try {
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

// 로그인 시도 제한 (프로세스 메모리)
const attempts = new Map<string, { count: number; until: number }>();
export function loginRateLimited(key: string, now = Date.now()): boolean {
  const a = attempts.get(key);
  return Boolean(a && a.count >= 5 && a.until > now);
}
export function recordLoginFailure(key: string, now = Date.now()) {
  const a = attempts.get(key);
  if (!a || a.until <= now) attempts.set(key, { count: 1, until: now + 10 * 60_000 });
  else a.count++;
}
export function clearLoginFailures(key: string) {
  attempts.delete(key);
}
