import type Database from "better-sqlite3";
import { db } from "../db";
import { getById, releaseExpiredHolds, type ReservationRow } from "../reservations";

// 결제 결과 처리 (카카오페이 등 온라인 결제 공통).
// 결제사에서 받은 결과는 반드시 이 함수 하나로만 반영한다.
//  - (provider, providerTxId) UNIQUE → 같은 결제 결과가 여러 번 들어와도 한 번만 처리 (멱등)
//  - 서버 DB의 예약 금액과 실제 승인 금액이 같을 때만 자동 확정
//  - 이미 만료/취소된 예약에 결제가 들어오면 확정하지 않고 NEEDS_REFUND 로 남긴다

export type PaymentResultInput = {
  provider: "KAKAOPAY";
  providerTxId: string;
  reservationId: number;
  success: boolean;
  amount: number;
  raw?: unknown;
};

export type PaymentOutcome =
  | { kind: "CONFIRMED"; reservation: ReservationRow }
  | { kind: "DUPLICATE"; reservation: ReservationRow }
  | { kind: "FAILED"; reservation: ReservationRow }
  | { kind: "AMOUNT_MISMATCH"; reservation: ReservationRow }
  | { kind: "NEEDS_REFUND"; reservation: ReservationRow };

export function applyPaymentResult(input: PaymentResultInput, conn: Database.Database = db(), now = Date.now()): PaymentOutcome {
  return conn
    .transaction((): PaymentOutcome => {
      releaseExpiredHolds(conn, now);
      const r = getById(input.reservationId, conn);
      if (!r) throw new Error(`예약 ${input.reservationId} 없음`);

      let result: "APPROVED" | "FAILED" | "AMOUNT_MISMATCH" | "NEEDS_REFUND";
      if (!input.success) result = "FAILED";
      else if (input.amount !== r.amount) result = "AMOUNT_MISMATCH";
      else if (r.status === "PENDING_PAYMENT" || r.status === "CONFIRMED") result = "APPROVED";
      else result = "NEEDS_REFUND";

      const ins = conn
        .prepare(
          `INSERT INTO payments (reservation_id, provider, provider_tx_id, amount, result, raw, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(provider, provider_tx_id) DO NOTHING`,
        )
        .run(r.id, input.provider, input.providerTxId, input.amount, result, JSON.stringify(input.raw ?? null), now);
      if (ins.changes === 0) return { kind: "DUPLICATE", reservation: r };

      if (result === "APPROVED" && r.status === "PENDING_PAYMENT") {
        conn
          .prepare("UPDATE reservations SET status = 'CONFIRMED', confirmed_at = ?, hold_expires_at = NULL WHERE id = ? AND status = 'PENDING_PAYMENT'")
          .run(now, r.id);
        return { kind: "CONFIRMED", reservation: getById(r.id, conn)! };
      }
      if (result === "APPROVED") return { kind: "CONFIRMED", reservation: r };
      return { kind: result, reservation: r };
    })
    .immediate();
}
