import type { NextRequest } from "next/server";
import { errorResponse, json } from "@/lib/api";
import { reportDeposit, toCustomerView } from "@/lib/reservations";
import { getSettings } from "@/lib/settings";

// 고객이 '입금했어요'를 누름 → 관리자 입금 확인 대기 (+ 관리자 알림)
export async function POST(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await ctx.params;
    const now = Date.now();
    const r = reportDeposit(token, undefined, now);
    return json(toCustomerView(r, getSettings(), now));
  } catch (err) {
    return errorResponse(err);
  }
}
