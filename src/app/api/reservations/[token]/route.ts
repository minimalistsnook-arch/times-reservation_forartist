import type { NextRequest } from "next/server";
import { errorResponse, json } from "@/lib/api";
import { findByToken, toCustomerView } from "@/lib/reservations";
import { getSettings } from "@/lib/settings";

// 고객 본인 예약 조회. 출입 정보는 확정 + 이용 종료 전일 때만 포함된다. (toCustomerView 참고)
export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    const now = Date.now();
    const r = findByToken(token, undefined, now);
    if (!r) return json({ error: "예약을 찾을 수 없습니다. 링크를 다시 확인해 주세요." }, 404);
    return json(toCustomerView(r, getSettings(), now));
  } catch (err) {
    return errorResponse(err);
  }
}
