"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api } from "@/lib/client";

export default function AdminNav() {
  const path = usePathname();
  const router = useRouter();
  return (
    <>
      <div className="page-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingBottom: 8 }}>
        <h1 className="page-title">관리자</h1>
        <button
          className="link-btn"
          onClick={async () => {
            await api("/api/admin/logout", { method: "POST" }).catch(() => undefined);
            router.replace("/admin/login");
          }}
        >
          로그아웃
        </button>
      </div>
      <nav className="admin-tabs">
        <Link href="/admin" className={path === "/admin" ? "active" : ""}>
          예약 관리
        </Link>
        <Link href="/admin/settings" className={path === "/admin/settings" ? "active" : ""}>
          운영 설정
        </Link>
      </nav>
    </>
  );
}
