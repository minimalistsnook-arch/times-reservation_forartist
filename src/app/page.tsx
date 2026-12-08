import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import RoomShowcase from "@/components/RoomShowcase";
import { DEFAULT_SETTINGS, getSettings, type Settings } from "@/lib/settings";
import { hourLabel, WEEKDAY_KO } from "@/lib/time";

function Home({ s }: { s: Settings }) {
  const closed = s.closedWeekdays.map((d) => WEEKDAY_KO[d]).join("·");
  return (
    <>
      <RoomShowcase pricePerHour={s.pricePerHour} />

      <section className="section container">
        <div className="section-head">
          <div>
            <p className="eyebrow">Guide</p>
            <h2 className="section-title">이용 안내</h2>
          </div>
        </div>
        <div className="info-grid">
          <div className="info-card">
            <div className="info-num num">{s.pricePerHour.toLocaleString("ko-KR")}원</div>
            <h3>1시간 단위 예약</h3>
            <p>연속된 시간을 골라 예약하면 총 이용 시간과 금액이 자동으로 계산돼요.</p>
          </div>
          <div className="info-card">
            <div className="info-num num">
              {hourLabel(s.openHour)}–{hourLabel(s.closeHour)}
            </div>
            <h3>운영시간</h3>
            <p>{closed ? `정기 휴무: ${closed}요일. ` : ""}휴무일은 예약 달력에 표시돼요.</p>
          </div>
          <div className="info-card">
            <div className="info-num num">최대 {s.maxPeople}명</div>
            <h3>예약 확정 후 출입 안내</h3>
            <p>입금이 확인되면 조회 링크에서 방 번호와 출입 비밀번호를 확인할 수 있어요.</p>
          </div>
        </div>

        <div className="cta-band">
          <div>
            <h2>원하는 시간을 골라 보세요</h2>
            <p style={{ margin: "6px 0 0", opacity: 0.8 }}>달력에서 날짜를 누르면 예약 가능한 시간이 보여요.</p>
          </div>
          <Link href="/reserve" className="btn">
            예약하기
          </Link>
        </div>
      </section>
    </>
  );
}

async function HomeWithSettings() {
  await connection();
  return <Home s={getSettings()} />;
}

export default function Page() {
  return (
    <Suspense fallback={<Home s={DEFAULT_SETTINGS} />}>
      <HomeWithSettings />
    </Suspense>
  );
}
