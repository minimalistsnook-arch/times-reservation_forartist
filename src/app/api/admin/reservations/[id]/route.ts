import type { NextRequest } from "next/server";
import { errorResponse, json, readJson, requireAdmin } from "@/lib/api";
import { adminCancel, adminConfirm } from "@/lib/reservations";

// POST { action: "confirm" }            → 입금 확인 후 예약 확정
// POST { action: "cancel", reason?: "" } → 예약 취소 (시간대 즉시 반환)
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = requireAdmin(req, true);
  if (denied) return denied;
  try {
    const id = Number((await ctx.params).id);
    if (!Number.isInteger(id)) return json({ error: "잘못된 예약 번호입니다." }, 400);
    const body = await readJson(req);
    if (body.action === "confirm") {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- token_hash 제외
      const { token_hash, ...r } = adminConfirm(id);
      return json(r);
    }
    if (body.action === "cancel") {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- token_hash 제외
      const { token_hash, ...r } = adminCancel(id, String(body.reason ?? ""));
      return json(r);
    }
    return json({ error: "알 수 없는 동작입니다." }, 400);
  } catch (err) {
    return errorResponse(err);
  }
}
