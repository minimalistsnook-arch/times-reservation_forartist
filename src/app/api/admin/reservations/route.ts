import type { NextRequest } from "next/server";
import { errorResponse, json, requireAdmin } from "@/lib/api";
import { listReservations, type AdminListFilter } from "@/lib/reservations";
import { db } from "@/lib/db";

export async function GET(req: NextRequest) {
  const denied = requireAdmin(req);
  if (denied) return denied;
  try {
    const p = req.nextUrl.searchParams;
    const rows = listReservations({
      status: (p.get("status") as AdminListFilter["status"]) || "ALL",
      from: p.get("from") || undefined,
      to: p.get("to") || undefined,
    });
    const counts = db()
      .prepare("SELECT status, COUNT(*) AS n FROM reservations GROUP BY status")
      .all() as { status: string; n: number }[];
    // token_hash 는 관리자에게도 보내지 않는다.
    const reservations = rows.map(({ token_hash: _omit, ...rest }) => (void _omit, rest));
    return json({ reservations, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])), serverNow: Date.now() });
  } catch (err) {
    return errorResponse(err);
  }
}
