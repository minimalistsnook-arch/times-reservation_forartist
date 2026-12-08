import { NextResponse, type NextRequest } from "next/server";
import { BookingError } from "./reservations";
import { SettingsError } from "./settings";
import { isAdminRequest, isSameOrigin } from "./auth";

const NO_STORE = { "Cache-Control": "no-store" };

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: NO_STORE });
}

export function errorResponse(err: unknown) {
  if (err instanceof BookingError) return json({ error: err.message, code: err.code }, err.httpStatus);
  if (err instanceof SettingsError) return json({ error: err.message, code: "INVALID_SETTINGS" }, 400);
  console.error(err);
  return json({ error: "서버 오류가 발생했습니다. 잠시 후 다시 시도해 주세요." }, 500);
}

export async function readJson(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    return body && typeof body === "object" ? body : {};
  } catch {
    return {};
  }
}

/** 관리자 API 보호. 통과하면 null, 아니면 에러 응답 */
export function requireAdmin(req: NextRequest, mutating = false) {
  if (!isAdminRequest(req)) return json({ error: "관리자 로그인이 필요합니다." }, 401);
  if (mutating && !isSameOrigin(req)) return json({ error: "허용되지 않은 요청입니다." }, 403);
  return null;
}
