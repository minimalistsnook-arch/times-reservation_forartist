"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";

export default function AdminLogin() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/admin/login", { method: "POST", json: { password } });
      router.replace("/admin");
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="card login-box" onSubmit={submit}>
      <h1 className="card-title">관리자 로그인</h1>
      {error && <div className="alert alert-error">{error}</div>}
      <label className="field">
        <span className="field-label">비밀번호</span>
        <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus autoComplete="current-password" />
      </label>
      <button className="btn btn-primary btn-block" disabled={busy || !password}>
        {busy ? "확인 중…" : "로그인"}
      </button>
    </form>
  );
}
