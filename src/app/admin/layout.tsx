import type { Metadata } from "next";
import { Suspense } from "react";

export const metadata: Metadata = {
  title: "관리자",
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="container">
      <Suspense fallback={<p className="muted page-head">불러오는 중…</p>}>{children}</Suspense>
    </div>
  );
}
