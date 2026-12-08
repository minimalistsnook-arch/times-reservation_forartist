import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { SITE } from "@/config/site";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: SITE.name, template: `%s · ${SITE.name}` },
  description: SITE.description,
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f6f3ee",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body>
        <header className="site-header">
          <div className="container header-inner">
            <Link href="/" className="brand">
              <span className="brand-mark" aria-hidden />
              {SITE.name}
            </Link>
            <nav className="header-nav">
              <Link href="/#tour">둘러보기</Link>
              <Link href="/reserve" className="header-cta">
                예약하기
              </Link>
            </nav>
          </div>
        </header>
        <main>{children}</main>
        <footer className="site-footer">
          <div className="container">
            <p>
              {SITE.name} · 1시간 단위 예약 · 한국 시간 기준
            </p>
            <p className="muted">예약 조회는 신청 후 받은 조회 링크로 확인할 수 있습니다.</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
