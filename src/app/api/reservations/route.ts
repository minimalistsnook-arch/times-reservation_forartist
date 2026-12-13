import type { NextRequest } from "next/server";
import { errorResponse, json, readJson } from "@/lib/api";
import { createReservation } from "@/lib/reservations";

// 같은 IP에서 짧은 시간에 너무 많은 임시 확보를 만들지 못하게 제한 (달력 점유 방지)
const recent = new Map<string, number[]>();
const WINDOW_MS = 10 * 60_000;
// 10분당 IP별 최대 신청 수. RESERVATION_RATE_LIMIT=0 이면 제한 없음
const MAX_PER_WINDOW = Number(process.env.RESERVATION_RATE_LIMIT ?? 10);

function limited(ip: string, now: number) {
  const list = (recent.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= MAX_PER_WINDOW) {
    recent.set(ip, list);
    return true;
  }
  list.push(now);
  recent.set(ip, list);
  return false;
}

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
    if (process.env.NODE_ENV === "production" && MAX_PER_WINDOW > 0 && limited(ip, Date.now())) {
      return json({ error: "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요." }, 429);
    }
    const body = await readJson(req);
    const { reservation, token } = createReservation({
      name: body.name,
      phone: body.phone,
      people: body.people,
      purpose: body.purpose,
      date: body.date,
      startHour: body.startHour,
      endHour: body.endHour,
      paymentMethod: body.paymentMethod,
      expectedAmount: body.expectedAmount,
    });
    return json({ token, code: reservation.code, url: `/r/${token}` }, 201);
  } catch (err) {
    return errorResponse(err);
  }
}
