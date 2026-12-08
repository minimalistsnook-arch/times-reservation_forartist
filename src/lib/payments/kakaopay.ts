// ─────────────────────────────────────────────────────────────
// 카카오페이 연결 위치 (현재 '준비 중' — API 호출 없음)
// ─────────────────────────────────────────────────────────────
// 연동 순서 (카카오페이 온라인 단건결제 기준):
//   1) .env.local 에 KAKAOPAY_SECRET_KEY, KAKAOPAY_CID 를 넣는다. (소스 코드에 넣지 말 것)
//   2) readyPayment(): 예약 신청(임시 확보) 직후 '결제 준비' API 를 호출해 tid 와 결제창 URL 을 받는다.
//      → reservation code 를 partner_order_id 로, 금액은 반드시 DB의 reservations.amount 를 사용한다.
//   3) 고객이 결제를 마치면 approval_url(/api/payments/kakaopay/approve?token=...&pg_token=...)로 돌아온다.
//   4) approvePayment(): '결제 승인' API 를 서버에서 호출하고 응답의 승인 여부·금액을 받는다.
//   5) applyPaymentResult() (src/lib/payments/index.ts) 에 결과를 넘기면
//      금액 검증 → 자동 확정까지 처리된다. 같은 tid 가 여러 번 들어와도 한 번만 처리된다.
//
// 아래 함수들의 본문만 구현하면 되고, 라우트(src/app/api/payments/kakaopay/*)와
// 확정 로직은 이미 연결되어 있다.

/** 카카오페이 결제창에서 결제를 마칠 때까지 시간대를 잡아두는 시간(분) */
export const KAKAOPAY_HOLD_MINUTES = 15;

export function isKakaoPayEnabled(): boolean {
  return Boolean(process.env.KAKAOPAY_SECRET_KEY && process.env.KAKAOPAY_CID && process.env.KAKAOPAY_ENABLED === "true");
}

export type KakaoPayReadyInput = {
  reservationCode: string;
  itemName: string;
  amount: number;
  approvalUrl: string;
  cancelUrl: string;
  failUrl: string;
};

export type KakaoPayReadyResult = { tid: string; redirectUrl: string };

export async function readyPayment(input: KakaoPayReadyInput): Promise<KakaoPayReadyResult> {
  // TODO(카카오페이 연동): 결제 준비 API 호출
  // const res = await fetch("https://open-api.kakaopay.com/online/v1/payment/ready", {
  //   method: "POST",
  //   headers: { Authorization: `SECRET_KEY ${process.env.KAKAOPAY_SECRET_KEY}`, "Content-Type": "application/json" },
  //   body: JSON.stringify({
  //     cid: process.env.KAKAOPAY_CID,
  //     partner_order_id: input.reservationCode,
  //     partner_user_id: input.reservationCode,
  //     item_name: input.itemName,
  //     quantity: 1,
  //     total_amount: input.amount,
  //     tax_free_amount: 0,
  //     approval_url: input.approvalUrl,
  //     cancel_url: input.cancelUrl,
  //     fail_url: input.failUrl,
  //   }),
  // });
  // const json = await res.json(); return { tid: json.tid, redirectUrl: json.next_redirect_pc_url /* 모바일은 next_redirect_mobile_url */ };
  void input;
  throw new Error("카카오페이는 아직 연동되지 않았습니다.");
}

export type KakaoPayApproveResult = {
  success: boolean;
  tid: string;
  amount: number; // 실제 승인된 금액 (응답의 amount.total)
  raw: unknown;
};

export async function approvePayment(params: { tid: string; pgToken: string; reservationCode: string }): Promise<KakaoPayApproveResult> {
  // TODO(카카오페이 연동): 결제 승인 API 호출
  // POST https://open-api.kakaopay.com/online/v1/payment/approve
  //   body: { cid, tid, partner_order_id: reservationCode, partner_user_id: reservationCode, pg_token }
  // 응답 json.amount.total 을 amount 로 돌려준다. 성공 여부는 HTTP 상태와 응답 내용으로 판단한다.
  void params;
  throw new Error("카카오페이는 아직 연동되지 않았습니다.");
}
