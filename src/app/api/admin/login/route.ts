import { NextResponse, type NextRequest } from "next/server";
import { json, readJson } from "@/lib/api";
import {
  ADMIN_COOKIE, checkPassword, clearLoginFailures, createSessionValue, isAdminConfigured,
  isSameOrigin, loginRateLimited, recordLoginFailure,
} from "@/lib/auth";

export async function POST(req: NextRequest) {
  if (!isAdminConfigured())
    return json({ error: "서버에 ADMIN_PASSWORD 가 설정되지 않았습니다. README 의 실행 방법을 확인하세요." }, 500);
  if (!isSameOrigin(req)) return json({ error: "허용되지 않은 요청입니다." }, 403);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
  if (loginRateLimited(ip)) return json({ error: "로그인 시도가 너무 많습니다. 10분 후 다시 시도해 주세요." }, 429);

  const body = await readJson(req);
  if (!checkPassword(String(body.password ?? ""))) {
    recordLoginFailure(ip);
    return json({ error: "비밀번호가 올바르지 않습니다." }, 401);
  }
  clearLoginFailures(ip);
  const { value, maxAge } = createSessionValue();
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  });
  return res;
}
