import type { NextRequest } from "next/server";
import { json, requireAdmin } from "@/lib/api";
import { db } from "@/lib/db";

// 관리자 알림함: 새 예약 신청 / 입금했어요
export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  const items = db()
    .prepare(
      `SELECT n.id, n.type, n.reservation_id AS reservationId, n.message, n.created_at AS createdAt, n.read_at AS readAt,
              r.status AS reservationStatus
         FROM notifications n LEFT JOIN reservations r ON r.id = n.reservation_id
        ORDER BY n.id DESC LIMIT 50`,
    )
    .all();
  const unread = (db().prepare("SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL").get() as { n: number }).n;
  return json({ items, unread });
}

// 모두 읽음 처리
export async function POST(req: NextRequest) {
  const denied = requireAdmin(req, true);
  if (denied) return denied;
  db().prepare("UPDATE notifications SET read_at = ? WHERE read_at IS NULL").run(Date.now());
  return json({ ok: true });
}
