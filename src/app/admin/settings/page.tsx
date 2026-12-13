"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdminNav from "../AdminNav";
import { api, ApiError } from "@/lib/client";
import { formatDateKo, hourLabel, WEEKDAY_KO } from "@/lib/time";

type Settings = {
  pricePerHour: number;
  openHour: number;
  closeHour: number;
  closedWeekdays: number[];
  closedDates: string[];
  maxPeople: number;
  bookingWindowDays: number;
  depositDeadlineMinutes: number;
  bankName: string;
  bankAccount: string;
  bankHolder: string;
  entryRoom: string;
  entryPassword: string;
  entryGuide: string;
};

const HOURS = Array.from({ length: 25 }, (_, i) => i);

export default function AdminSettings() {
  const router = useRouter();
  const [s, setS] = useState<Settings | null>(null);
  const [newDate, setNewDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [showPw, setShowPw] = useState(false);

  const handleAuth = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) {
        router.replace("/admin/login");
        return true;
      }
      return false;
    },
    [router],
  );

  useEffect(() => {
    api<Settings>("/api/admin/settings")
      .then(setS)
      .catch((err) => {
        if (!handleAuth(err)) setError((err as Error).message);
      });
  }, [handleAuth]);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => {
    setSaved(false);
    setS((cur) => (cur ? { ...cur, [k]: v } : cur));
  };

  async function save() {
    if (!s) return;
    setSaving(true);
    setError(null);
    try {
      setS(await api<Settings>("/api/admin/settings", { method: "PUT", json: s }));
      setSaved(true);
    } catch (err) {
      if (!handleAuth(err)) setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (!s) {
    return (
      <>
        <AdminNav />
        {error ? <div className="alert alert-error">{error}</div> : <p className="muted">불러오는 중…</p>}
      </>
    );
  }

  return (
    <div style={{ maxWidth: 760 }}>
      <AdminNav />

      <section className="card">
        <h2 className="card-title">운영시간 · 휴무일</h2>
        <div className="field-row">
          <label className="field">
            <span className="field-label">시작</span>
            <select className="select" value={s.openHour} onChange={(e) => set("openHour", Number(e.target.value))}>
              {HOURS.slice(0, 24).map((h) => (
                <option key={h} value={h}>
                  {hourLabel(h)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">종료</span>
            <select className="select" value={s.closeHour} onChange={(e) => set("closeHour", Number(e.target.value))}>
              {HOURS.slice(1).map((h) => (
                <option key={h} value={h}>
                  {h === 24 ? "24:00 (자정)" : hourLabel(h)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="field">
          <span className="field-label">정기 휴무 요일</span>
          <div className="weekday-picks">
            {WEEKDAY_KO.map((w, i) => {
              const on = s.closedWeekdays.includes(i);
              return (
                <label key={w} className={on ? "on" : ""}>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => set("closedWeekdays", on ? s.closedWeekdays.filter((d) => d !== i) : [...s.closedWeekdays, i])}
                  />
                  {w}
                </label>
              );
            })}
          </div>
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <span className="field-label">임시 휴무일</span>
          <div style={{ display: "flex", gap: 8 }}>
            <input className="input" type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} />
            <button
              className="btn btn-ghost"
              disabled={!newDate}
              onClick={() => {
                if (!s.closedDates.includes(newDate)) set("closedDates", [...s.closedDates, newDate].sort());
                setNewDate("");
              }}
            >
              추가
            </button>
          </div>
          <div className="date-tags">
            {s.closedDates.map((d) => (
              <span key={d}>
                {formatDateKo(d)}
                <button onClick={() => set("closedDates", s.closedDates.filter((x) => x !== d))} aria-label={`${d} 삭제`}>
                  ×
                </button>
              </span>
            ))}
            {s.closedDates.length === 0 && <span className="muted small" style={{ background: "none", padding: 0 }}>등록된 휴무일이 없어요.</span>}
          </div>
        </div>
      </section>

      <section className="card">
        <h2 className="card-title">예약 규칙</h2>
        <div className="field-row">
          <label className="field">
            <span className="field-label">최대 이용 인원</span>
            <input className="input" type="number" min={1} max={100} value={s.maxPeople} onChange={(e) => set("maxPeople", Number(e.target.value))} />
          </label>
          <label className="field">
            <span className="field-label">입금 기한 (분)</span>
            <input
              className="input"
              type="number"
              min={5}
              value={s.depositDeadlineMinutes}
              onChange={(e) => set("depositDeadlineMinutes", Number(e.target.value))}
            />
            <span className="field-hint">신청 후 이 시간 안에 ‘입금했어요’를 누르지 않으면 시간대가 다시 열려요.</span>
          </label>
        </div>
        <div className="field-row">
          <label className="field">
            <span className="field-label">예약 가능 기간 (일)</span>
            <input
              className="input"
              type="number"
              min={1}
              max={365}
              value={s.bookingWindowDays}
              onChange={(e) => set("bookingWindowDays", Number(e.target.value))}
            />
            <span className="field-hint">오늘부터 며칠 뒤까지 예약을 받을지</span>
          </label>
          <label className="field">
            <span className="field-label">1시간 요금 (원)</span>
            <input className="input" type="number" min={0} step={500} value={s.pricePerHour} onChange={(e) => set("pricePerHour", Number(e.target.value))} />
            <span className="field-hint">이미 신청된 예약 금액은 바뀌지 않아요.</span>
          </label>
        </div>
      </section>

      <section className="card">
        <h2 className="card-title">입금 계좌</h2>
        <p className="small muted" style={{ marginTop: -6 }}>
          세 항목을 모두 입력해야 고객이 계좌이체를 선택할 수 있어요.
        </p>
        <div className="field-row">
          <label className="field">
            <span className="field-label">은행명</span>
            <input className="input" value={s.bankName} onChange={(e) => set("bankName", e.target.value)} placeholder="예) 국민은행" />
          </label>
          <label className="field">
            <span className="field-label">예금주</span>
            <input className="input" value={s.bankHolder} onChange={(e) => set("bankHolder", e.target.value)} />
          </label>
        </div>
        <label className="field" style={{ marginBottom: 0 }}>
          <span className="field-label">계좌번호</span>
          <input className="input num" value={s.bankAccount} onChange={(e) => set("bankAccount", e.target.value)} placeholder="123-456-789012" />
        </label>
      </section>

      <section className="card">
        <h2 className="card-title">출입 안내</h2>
        <p className="small muted" style={{ marginTop: -6 }}>
          예약이 확정된 고객의 조회 화면에만, 이용 종료 시각 전까지 표시돼요.
        </p>
        <div className="field-row">
          <label className="field">
            <span className="field-label">방 번호</span>
            <input className="input" value={s.entryRoom} onChange={(e) => set("entryRoom", e.target.value)} placeholder="예) B1 3번 방" />
          </label>
          <label className="field">
            <span className="field-label">출입 비밀번호</span>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="input num"
                type={showPw ? "text" : "password"}
                value={s.entryPassword}
                onChange={(e) => set("entryPassword", e.target.value)}
                autoComplete="off"
              />
              <button className="btn btn-ghost btn-sm" style={{ minHeight: 48 }} onClick={() => setShowPw((v) => !v)}>
                {showPw ? "숨기기" : "보기"}
              </button>
            </div>
          </label>
        </div>
        <label className="field" style={{ marginBottom: 0 }}>
          <span className="field-label">이용 방법</span>
          <textarea
            className="textarea"
            value={s.entryGuide}
            onChange={(e) => set("entryGuide", e.target.value)}
            placeholder={"예)\n1. 건물 지하 1층으로 내려오세요.\n2. 도어락에 비밀번호를 누르고 입장하세요.\n3. 퇴실 시 조명과 에어컨을 꺼 주세요."}
            rows={6}
          />
        </label>
      </section>

      <div className="save-bar">
        {error && <span style={{ color: "var(--danger)", fontSize: 14 }}>{error}</span>}
        {saved && <span style={{ color: "var(--ok)", fontSize: 14 }}>저장했어요.</span>}
        <button className="btn btn-primary" onClick={save} disabled={saving}>
          {saving ? "저장 중…" : "설정 저장"}
        </button>
      </div>
    </div>
  );
}
