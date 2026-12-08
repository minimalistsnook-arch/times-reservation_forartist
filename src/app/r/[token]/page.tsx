import type { Metadata } from "next";
import { Suspense } from "react";
import ReservationView from "./ReservationView";

export const metadata: Metadata = {
  title: "예약 조회",
  robots: { index: false, follow: false }, // 개인 조회 링크는 검색에 노출하지 않음
  referrer: "no-referrer", // 다른 사이트로 이동할 때 조회 링크가 Referer 로 새지 않도록
};

export default function Page() {
  return (
    <Suspense fallback={<div className="container narrow page-head muted">예약 정보를 불러오는 중…</div>}>
      <ReservationView />
    </Suspense>
  );
}
