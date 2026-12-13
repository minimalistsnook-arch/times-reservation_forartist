"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdminNav from "./AdminNav";
import { api, ApiError } from "@/lib/client";
import { formatDateKo, formatDateTimeKo, formatWon, hourLabel, kstParts } from "@/lib/time";

type Status = "PENDING_PAYMENT" | "DEPOSIT_REPORTED" | "CONFIRMED" | "CANCELLED" | "EXPIRED";
type Row = {
  id: number;
  code: string;
  name: string;
  phone: string;
  people: number;
  purpose: string;
  date: string;
  start_hour: number;
  end_hour: number;
  hours: number;
  amount: number;
  payment_method: "BANK_TRANSFER" | "KAKAOPAY";
  status: Status;
  hold_expires_at: number | null;
  created_at: number;
  deposit_reported_at: number | null;
  cancel_reason: string | null;
};
type Notification = {
  id: number;
  type: "NEW_RESERVATION" | "DEPOSIT_REPORTED";
  reservationId: number;
  message: string;
  createdAt: number;
  readAt: number | null;
};
type Filter = "ACTION" | "CONFIRMED" | "ALL" | "CANCELLED" | "EXPIRED";

const STATUS: Record<Status, { label: string; cls: string }> = {
  PENDING_PAYMENT: { label: "입금 대기", cls: "badge-held" },
  DEPOSIT_REPORTED: { label: "입금 확인 대기", cls: "badge-dark" },
  CONFIRMED: { label: "예약 확정", cls: "badge-ok" },
  CANCELLED: { label: "취소", cls: "badge-danger" },
  EXPIRED: { label: "기한 만료", cls: "badge-gray" },
};
const FILTERS: { key: Filter; label: string }[] = [
  { key: "ACTION", label: "처리 필요" },
  { key: "CONFIRMED", label: "확정" },
  { key: "ALL", label: "전체" },
  { key: "CANCELLED", label: "취소" },
  { key: "EXPIRED", label: "만료" },
];

export default function AdminReservations() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [counts, setCounts] = useState<Partial<Record<Status, number>>>({});
  const [notifs, setNotifs] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [filter, setFilter] = useState<Filter>("ACTION");
  const [from, setFrom] = useState(() => kstParts(Date.now()).date);
  const [to, setTo] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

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

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams({ status: filter });
      if (from && filter !== "ACTION") q.set("from", from);
      if (to && filter !== "ACTION") q.set("to", to);
      const [list, n] = await Promise.all([
        api<{ reservations: Row[]; counts: Partial<Record<Status, number>> }>(`/api/admin/reservations?${q}`),
        api<{ items: Notification[]; unread: number }>("/api/admin/notifications"),
      ]);
      setRows(list.reservations);
      setCounts(list.counts);
      setNotifs(n.items);
      setUnread(n.unread);
      setError(null);
    } catch (err) {
      if (!handleAuth(err)) setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [filter, from, to, handleAuth]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 비동기 조회
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);

  async function act(row: Row, action: "confirm" | "cancel") {
    let reason = "";
    if (action === "confirm") {
      const warn =
        row.status === "PENDING_PAYMENT"
          ? "\n\n※ 고객이 아직 ‘입금했어요’를 누르지 않았습니다. 실제 입금을 확인한 경우에만 확정하세요."
          : "";
      if (!window.confirm(`${row.name}님 ${formatWon(row.amount)} 입금을 확인했나요?\n예약을 확정하면 고객이 출입 안내를 볼 수 있습니다.${warn}`)) return;
    } else {
      const r = window.prompt(`${row.name}님의 예약을 취소합니다. 취소 사유 (고객 조회 화면에 표시됨)`, row.status === "CONFIRMED" ? "" : "미입금");
      if (r === null) return;
      reason = r;
    }
    setBusyId(row.id);
    try {
      await api(`/api/admin/reservations/${row.id}`, { method: "POST", json: { action, reason } });
      setMessage(action === "confirm" ? `${row.name}님 예약을 확정했습니다.` : `${row.name}님 예약을 취소했습니다. 시간대가 다시 열렸습니다.`);
      await load();
    } catch (err) {
      if (!handleAuth(err)) setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function markAllRead() {
    await api("/api/admin/notifications", { method: "POST" }).catch(handleAuth);
    load();
  }

  return (
    <>
      <AdminNav />

      <div className="stat-grid">
        <button className={`stat${counts.DEPOSIT_REPORTED ? " attention" : ""}`} onClick={() => setFilter("ACTION")}>
          <div className="n">{counts.DEPOSIT_REPORTED ?? 0}</div>
          <div className="l">입금 확인 대기</div>
        </button>
        <button className="stat" onClick={() => setFilter("ACTION")}>
          <div className="n">{counts.PENDING_PAYMENT ?? 0}</div>
          <div className="l">새 신청 · 입금 대기</div>
        </button>
        <button className={`stat${unread ? " attention" : ""}`} onClick={() => document.getElementById("notifs")?.scrollIntoView({ behavior: "smooth" })}>
          <div className="n">{unread}</div>
          <div className="l">읽지 않은 알림</div>
        </button>
      </div>

      {error && <div className="alert alert-error">{error}</div>}
      {message && (
        <div className="alert alert-ok" onClick={() => setMessage(null)}>
          {message}
        </div>
      )}

      <div className="filters">
        {FILTERS.map((f) => (
          <button key={f.key} className="chip" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label}
          </button>
        ))}
        {filter !== "ACTION" && (
          <>
            <span className="muted small" style={{ marginLeft: 8 }}>
              이용일
            </span>
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="시작일" />
            <span className="muted">~</span>
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="종료일" />
            {(from || to) && (
              <button className="link-btn" onClick={() => (setFrom(""), setTo(""))}>
                기간 해제
              </button>
            )}
          </>
        )}
      </div>

      <div className="table-wrap">
        <table className="res-table">
          <thead>
            <tr>
              <th>이용 날짜</th>
              <th>시간</th>
              <th>이름</th>
              <th>연락처</th>
              <th>인원</th>
              <th>사용 목적</th>
              <th>금액</th>
              <th>결제</th>
              <th>상태</th>
              <th>처리</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={r.status === "DEPOSIT_REPORTED" ? "attention" : ""}>
                <td style={{ whiteSpace: "nowrap" }}>
                  {formatDateKo(r.date)}
                  <div className="muted small num">{r.code}</div>
                </td>
                <td className="num" style={{ whiteSpace: "nowrap" }}>
                  {hourLabel(r.start_hour)}–{hourLabel(r.end_hour)}
                  <div className="muted small">{r.hours}시간</div>
                </td>
                <td style={{ whiteSpace: "nowrap" }}>{r.name}</td>
                <td className="num" style={{ whiteSpace: "nowrap" }}>
                  <a href={`tel:${r.phone}`}>{r.phone}</a>
                </td>
                <td>{r.people}명</td>
                <td className="purpose-cell">{r.purpose}</td>
                <td className="num" style={{ whiteSpace: "nowrap", fontWeight: 700 }}>
                  {formatWon(r.amount)}
                </td>
                <td style={{ whiteSpace: "nowrap" }}>{r.payment_method === "BANK_TRANSFER" ? "계좌이체" : "카카오페이"}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <span className={`badge ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
                  <div className="muted small num" style={{ marginTop: 4 }}>
                    {r.status === "PENDING_PAYMENT" && r.hold_expires_at && `기한 ${formatDateTimeKo(r.hold_expires_at)}`}
                    {r.status === "DEPOSIT_REPORTED" && r.deposit_reported_at && `입금 알림 ${formatDateTimeKo(r.deposit_reported_at)}`}
                    {r.status === "CANCELLED" && r.cancel_reason}
                    {(r.status === "CONFIRMED" || r.status === "EXPIRED") && `신청 ${formatDateTimeKo(r.created_at)}`}
                  </div>
                </td>
                <td>
                  <div className="actions">
                    {(r.status === "PENDING_PAYMENT" || r.status === "DEPOSIT_REPORTED") && (
                      <button className="btn btn-ok btn-sm" disabled={busyId === r.id} onClick={() => act(r, "confirm")}>
                        예약 확정
                      </button>
                    )}
                    {r.status !== "CANCELLED" && r.status !== "EXPIRED" && (
                      <button className="btn btn-danger btn-sm" disabled={busyId === r.id} onClick={() => act(r, "cancel")}>
                        취소
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={10} className="muted" style={{ textAlign: "center", padding: 32 }}>
                  {filter === "ACTION" ? "처리할 예약이 없어요." : "해당하는 예약이 없어요."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <section className="card" id="notifs" style={{ marginTop: 20 }}>
        <h2 className="card-title" style={{ justifyContent: "space-between" }}>
          <span>
            알림 {unread > 0 && <span className="badge badge-danger">{unread}</span>}
          </span>
          {unread > 0 && (
            <button className="link-btn" onClick={markAllRead}>
              모두 읽음
            </button>
          )}
        </h2>
        <p className="small muted" style={{ marginTop: -6 }}>
          새 예약 신청과 ‘입금했어요’ 알림이 여기에 쌓여요. (카카오톡 알림은 추후 연결)
        </p>
        {notifs.length === 0 ? (
          <p className="muted">아직 알림이 없어요.</p>
        ) : (
          <ul className="notif-list">
            {notifs.map((n) => (
              <li key={n.id} className={n.readAt ? "" : "unread"}>
                <span className="dot" />
                <span style={{ flex: 1 }}>
                  <span className={`badge ${n.type === "DEPOSIT_REPORTED" ? "badge-dark" : "badge-held"}`} style={{ marginRight: 6 }}>
                    {n.type === "DEPOSIT_REPORTED" ? "입금했어요" : "새 신청"}
                  </span>
                  {n.message}
                </span>
                <span className="muted small num" style={{ whiteSpace: "nowrap" }}>
                  {formatDateTimeKo(n.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
