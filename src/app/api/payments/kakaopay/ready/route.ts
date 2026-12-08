import type { NextRequest } from "next/server";
import { errorResponse, json, readJson } from "@/lib/api";
import { db } from "@/lib/db";
import { findByToken } from "@/lib/reservations";
import { isKakaoPayEnabled, readyPayment } from "@/lib/payments/kakaopay";
import { formatDateKo, hourLabel } from "@/lib/time";

// 카카오페이 결제 준비. 예약 신청(임시 확보) 후 호출 → 결제창 URL 반환.
// 현재는 '준비 중'이라 항상 503 을 돌려준다. (src/lib/payments/kakaopay.ts 구현 후 KAKAOPAY_ENABLED=true)
export async function POST(req: NextRequest) {
  try {
    if (!isKakaoPayEnabled()) return json({ error: "카카오페이는 준비 중입니다." }, 503);
    const body = await readJson(req);
    const token = String(body.token ?? "");
    const r = findByToken(token);
    if (!r) return json({ error: "예약을 찾을 수 없습니다." }, 404);
    if (r.status !== "PENDING_PAYMENT" || r.payment_method !== "KAKAOPAY")
      return json({ error: "결제를 시작할 수 없는 예약입니다." }, 409);

    const base = req.nextUrl.origin;
    const back = `/r/${token}`;
    const ready = await readyPayment({
      reservationCode: r.code,
      itemName: `연습실 ${formatDateKo(r.date)} ${hourLabel(r.start_hour)}~${hourLabel(r.end_hour)}`,
      amount: r.amount, // 금액은 항상 서버 DB 값
      approvalUrl: `${base}/api/payments/kakaopay/approve?token=${encodeURIComponent(token)}`,
      cancelUrl: `${base}${back}?payment=cancel`,
      failUrl: `${base}${back}?payment=fail`,
    });
    db().prepare("UPDATE reservations SET provider_tid = ? WHERE id = ?").run(ready.tid, r.id);
    return json({ redirectUrl: ready.redirectUrl });
  } catch (err) {
    return errorResponse(err);
  }
}
