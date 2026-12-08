import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, json } from "@/lib/api";
import { findByToken } from "@/lib/reservations";
import { applyPaymentResult } from "@/lib/payments";
import { approvePayment, isKakaoPayEnabled } from "@/lib/payments/kakaopay";

// 카카오페이 결제 완료 후 돌아오는 주소 (approval_url).
// 서버에서 승인 API 를 호출해 성공 여부와 금액을 확인한 뒤 applyPaymentResult 로 확정한다.
// 같은 결과가 여러 번 들어와도 payments(provider, provider_tx_id) UNIQUE 로 한 번만 처리된다.
export async function GET(req: NextRequest) {
  try {
    if (!isKakaoPayEnabled()) return json({ error: "카카오페이는 준비 중입니다." }, 503);
    const token = req.nextUrl.searchParams.get("token") ?? "";
    const pgToken = req.nextUrl.searchParams.get("pg_token") ?? "";
    const r = findByToken(token);
    if (!r || !r.provider_tid) return json({ error: "예약을 찾을 수 없습니다." }, 404);

    const approved = await approvePayment({ tid: r.provider_tid, pgToken, reservationCode: r.code });
    const outcome = applyPaymentResult({
      provider: "KAKAOPAY",
      providerTxId: approved.tid,
      reservationId: r.id,
      success: approved.success,
      amount: approved.amount,
      raw: approved.raw,
    });
    return NextResponse.redirect(new URL(`/r/${token}?payment=${outcome.kind.toLowerCase()}`, req.nextUrl.origin));
  } catch (err) {
    return errorResponse(err);
  }
}
