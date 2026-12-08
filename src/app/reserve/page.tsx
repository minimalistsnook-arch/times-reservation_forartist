import type { Metadata } from "next";
import ReserveClient from "./ReserveClient";

export const metadata: Metadata = { title: "예약하기" };

export default function Page() {
  return <ReserveClient />;
}
