import { connection, type NextRequest } from "next/server";
import { errorResponse, json } from "@/lib/api";
import { getDayAvailability, getMonthSummary } from "@/lib/reservations";
import { isValidDate } from "@/lib/time";

// GET /api/availability?date=YYYY-MM-DD  → 시간대별 상태 (예약 가능 / 임시 확보 중 / 예약 마감 / 지난 시간)
// GET /api/availability?month=YYYY-MM    → 달력용 날짜별 상태
// 다른 고객의 이름·연락처는 응답에 포함되지 않는다.
export async function GET(req: NextRequest) {
  await connection(); // 항상 요청 시점의 최신 상태로 응답 (사전 렌더링 안 함)
  try {
    const date = req.nextUrl.searchParams.get("date");
    const month = req.nextUrl.searchParams.get("month");
    if (date) {
      if (!isValidDate(date)) return json({ error: "날짜 형식이 올바르지 않습니다." }, 400);
      return json(getDayAvailability(date));
    }
    if (month) return json({ month, days: getMonthSummary(month) });
    return json({ error: "date 또는 month 가 필요합니다." }, 400);
  } catch (err) {
    return errorResponse(err);
  }
}
