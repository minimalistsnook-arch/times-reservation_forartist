import type Database from "better-sqlite3";
import { db } from "./db";
import { sendKakaoTalkToAdmin, isKakaoTalkEnabled } from "./kakaotalk";

// 관리자 알림 연결 지점.
//  - NEW_RESERVATION  : 고객이 예약을 신청함 (시간 임시 확보됨)
//  - DEPOSIT_REPORTED : 고객이 '입금했어요'를 누름
// 알림은 항상 notifications 테이블에 쌓여 관리자 화면에서 바로 보이고,
// 카카오톡 연동이 설정되어 있으면 추가로 카카오톡을 보낸다. (src/lib/kakaotalk.ts)

export type NotificationType = "NEW_RESERVATION" | "DEPOSIT_REPORTED";

export function notifyAdmin(
  type: NotificationType,
  reservationId: number,
  message: string,
  conn: Database.Database = db(),
  now = Date.now(),
) {
  conn
    .prepare("INSERT INTO notifications (type, reservation_id, message, created_at) VALUES (?, ?, ?, ?)")
    .run(type, reservationId, message, now);

  if (isKakaoTalkEnabled()) {
    // 발송 실패가 예약 처리 자체를 막지 않도록 응답과 분리해 보낸다.
    sendKakaoTalkToAdmin({ type, reservationId, message }).catch((err) => {
      console.error("[notify] 카카오톡 발송 실패", err);
    });
  } else {
    console.info(`[notify] ${type} #${reservationId} ${message}`);
  }
}
