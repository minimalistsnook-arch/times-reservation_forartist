import { connection } from "next/server";
import { json } from "@/lib/api";
import { getSettings, isBankTransferReady } from "@/lib/settings";
import { isKakaoPayEnabled } from "@/lib/payments/kakaopay";
import { kstParts } from "@/lib/time";

// 공개 설정. 계좌번호·출입 정보는 포함하지 않는다.
export async function GET() {
  await connection();
  const s = getSettings();
  const now = Date.now();
  return json({
    pricePerHour: s.pricePerHour,
    openHour: s.openHour,
    closeHour: s.closeHour,
    closedWeekdays: s.closedWeekdays,
    closedDates: s.closedDates,
    maxPeople: s.maxPeople,
    bookingWindowDays: s.bookingWindowDays,
    depositDeadlineMinutes: s.depositDeadlineMinutes,
    bankTransferReady: isBankTransferReady(s),
    kakaoPayEnabled: isKakaoPayEnabled(),
    today: kstParts(now).date,
    serverNow: now,
  });
}
