"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { api, ApiError, copyText } from "@/lib/client";
import { formatDateKo, formatDateTimeKo, formatWon, hourLabel } from "@/lib/time";

type View = {
  code: string;
  status: "PENDING_PAYMENT" | "DEPOSIT_REPORTED" | "CONFIRMED" | "CANCELLED" | "EXPIRED";
  statusLabel: string;
  name: string;
  phone: string;
  people: number;
  purpose: string;
  date: string;
  startHour: number;
  endHour: number;
  hours: number;
  unitPrice: number;
  amount: number;
  paymentMethod: "BANK_TRANSFER" | "KAKAOPAY";
  holdExpiresAt: number | null;
  cancelReason: string | null;
  bank: { bankName: string; bankAccount: string; bankHolder: string } | null;
  entryState: "visible" | "locked" | "ended" | "closed" | "not_set";
  entry: { room: string; password: string; guide: string } | null;
};

const noopSubscribe = () => () => {};

function useCountdown(target: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!target) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [target]);
  if (!target) return null;
  const left = Math.max(0, target - now);
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  return { left, text: `${m}분 ${String(s).padStart(2, "0")}초` };
}

function CopyButton({ text, label = "복사" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="btn btn-ghost btn-sm"
      onClick={async () => {
        if (await copyText(text)) {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }
      }}
    >
      {done ? "복사됨" : label}
    </button>
  );
}

export default function ReservationView() {
  const { token } = useParams<{ token: string }>();
  const search = useSearchParams();
  const isNew = search.get("new") === "1";
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState(false);
  const pageUrl = useSyncExternalStore(
    noopSubscribe,
    () => `${window.location.origin}/r/${token}`,
    () => "",
  );

  const load = useCallback(async () => {
    try {
      setView(await api<View>(`/api/reservations/${token}`));
    } catch (err) {
      if ((err as ApiError).status === 404) setNotFound(true);
      else setError((err as Error).message);
    }
  }, [token]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 비동기 조회
    load();
  }, [load]);

  // 진행 중인 예약은 관리자 처리 결과가 반영되도록 주기적으로 새로고침
  useEffect(() => {
    if (!view || (view.status !== "PENDING_PAYMENT" && view.status !== "DEPOSIT_REPORTED")) return;
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [view, load]);

  const countdown = useCountdown(view?.holdExpiresAt ?? null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 입금 기한이 지나면 서버 상태를 다시 조회
    if (countdown && countdown.left === 0) load();
  }, [countdown?.left === 0, load]); // eslint-disable-line react-hooks/exhaustive-deps

  async function reportDeposit() {
    if (!view) return;
    const ok = window.confirm(
      `${formatWon(view.amount)}을 입금하셨나요?\n관리자가 실제 입금을 확인한 뒤 예약이 확정됩니다.`,
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      setView(await api<View>(`/api/reservations/${token}/deposit`, { method: "POST" }));
    } catch (err) {
      setError((err as Error).message);
      load();
    } finally {
      setBusy(false);
    }
  }

  if (notFound) {
    return (
      <div className="container narrow page-head">
        <h1 className="page-title">예약을 찾을 수 없어요</h1>
        <p className="muted">조회 링크가 정확한지 확인해 주세요.</p>
        <Link className="btn btn-primary" href="/reserve">
          새로 예약하기
        </Link>
      </div>
    );
  }
  if (!view) {
    return (
      <div className="container narrow page-head">
        {error ? <div className="alert alert-error">{error}</div> : <p className="muted">예약 정보를 불러오는 중…</p>}
      </div>
    );
  }

  const timeText = `${hourLabel(view.startHour)}–${hourLabel(view.endHour)}`;

  return (
    <div className="container narrow">
      <section className="status-hero">
        {view.status === "PENDING_PAYMENT" && (
          <>
            <span className="status-icon held" aria-hidden>
              ₩
            </span>
            <h1>입금을 기다리고 있어요</h1>
            <p className="muted" style={{ margin: 0 }}>
              시간이 임시 확보되었어요. 아래 계좌로 입금한 뒤 ‘입금했어요’를 눌러 주세요.
            </p>
            {countdown && (
              <p className="countdown num">
                입금 기한까지 {countdown.text} 남음 · {formatDateTimeKo(view.holdExpiresAt!)}까지
              </p>
            )}
          </>
        )}
        {view.status === "DEPOSIT_REPORTED" && (
          <>
            <span className="status-icon held" aria-hidden>
              ⋯
            </span>
            <h1>입금을 확인하고 있어요</h1>
            <p className="muted" style={{ margin: 0 }}>
              관리자가 입금을 확인하면 예약이 확정되고, 이 페이지에서 출입 안내를 볼 수 있어요.
            </p>
          </>
        )}
        {view.status === "CONFIRMED" && (
          <>
            <span className="status-icon ok" aria-hidden>
              ✓
            </span>
            <h1>예약이 확정되었어요</h1>
            <p className="muted" style={{ margin: 0 }}>
              {formatDateKo(view.date)} {timeText}
            </p>
          </>
        )}
        {(view.status === "CANCELLED" || view.status === "EXPIRED") && (
          <>
            <span className="status-icon closed" aria-hidden>
              ✕
            </span>
            <h1>{view.status === "EXPIRED" ? "입금 기한이 지나 취소되었어요" : "예약이 취소되었어요"}</h1>
            <p className="muted" style={{ margin: 0 }}>
              {view.cancelReason ? `사유: ${view.cancelReason}` : "필요하면 다시 예약해 주세요."}
            </p>
          </>
        )}
      </section>

      {error && <div className="alert alert-error">{error}</div>}

      {isNew && (
        <div className="alert alert-warn">
          <strong>이 페이지 주소를 꼭 저장해 주세요.</strong> 예약 상태와 출입 안내를 다시 확인할 수 있는 유일한 링크예요.
        </div>
      )}

      {view.bank && (
        <section className="card">
          <h2 className="card-title">입금 계좌</h2>
          <div className="bank-box">
            <div className="bank-line">
              <span className="k">은행</span>
              <span className="v">{view.bank.bankName}</span>
            </div>
            <div className="bank-line">
              <span className="k">계좌번호</span>
              <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span className="v num">{view.bank.bankAccount}</span>
                <CopyButton text={view.bank.bankAccount.replace(/[^0-9]/g, "")} />
              </span>
            </div>
            <div className="bank-line">
              <span className="k">예금주</span>
              <span className="v">{view.bank.bankHolder}</span>
            </div>
            <div className="bank-line">
              <span className="k">입금 금액</span>
              <span className="v big num">{formatWon(view.amount)}</span>
            </div>
            {view.holdExpiresAt && (
              <div className="bank-line">
                <span className="k">입금 기한</span>
                <span className="v num">{formatDateTimeKo(view.holdExpiresAt)}</span>
              </div>
            )}
          </div>
          <p className="small muted">입금자명은 예약자 이름({view.name})과 같게 해 주세요. 금액이 다르면 확정이 늦어질 수 있어요.</p>
          <button className="btn btn-primary btn-block" onClick={reportDeposit} disabled={busy || countdown?.left === 0}>
            {busy ? "처리 중…" : "입금했어요"}
          </button>
        </section>
      )}

      {view.status === "PENDING_PAYMENT" && view.paymentMethod === "KAKAOPAY" && (
        <section className="card">
          <div className="alert alert-info" style={{ margin: 0 }}>
            카카오페이 결제는 준비 중이에요.
          </div>
        </section>
      )}

      <section className="card">
        <h2 className="card-title">출입 안내</h2>
        {view.entryState === "visible" && view.entry ? (
          <div className="entry-card">
            {view.entry.room && (
              <>
                <div className="k">방 번호</div>
                <div className="room">{view.entry.room}</div>
              </>
            )}
            {view.entry.password && (
              <>
                <div className="k">출입 비밀번호</div>
                <div className="code">{view.entry.password}</div>
              </>
            )}
            {view.entry.guide && (
              <>
                <div className="k" style={{ marginBottom: 6 }}>
                  이용 방법
                </div>
                <div className="guide">{view.entry.guide}</div>
              </>
            )}
          </div>
        ) : (
          <div className="locked-card">
            <span aria-hidden style={{ fontSize: 22 }}>
              🔒
            </span>
            <div>
              {view.entryState === "locked" && "예약이 확정되면 방 번호, 출입 비밀번호, 이용 방법이 이곳에 표시돼요."}
              {view.entryState === "ended" && "이용 시간이 끝나 출입 정보가 더 이상 표시되지 않아요. 이용해 주셔서 감사합니다."}
              {view.entryState === "closed" && "취소된 예약에는 출입 정보가 표시되지 않아요."}
              {view.entryState === "not_set" && "출입 안내를 준비하고 있어요. 이용 전까지 이 페이지에서 다시 확인해 주세요."}
            </div>
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="card-title" style={{ justifyContent: "space-between" }}>
          예약 내용
          <span className={`badge ${view.status === "CONFIRMED" ? "badge-ok" : view.status === "CANCELLED" || view.status === "EXPIRED" ? "badge-gray" : "badge-held"}`}>
            {view.statusLabel}
          </span>
        </h2>
        <dl className="kv">
          <dt>예약번호</dt>
          <dd className="num">{view.code}</dd>
          <dt>이용 날짜</dt>
          <dd>{formatDateKo(view.date)}</dd>
          <dt>이용 시간</dt>
          <dd className="num">
            {timeText} ({view.hours}시간)
          </dd>
          <dt>인원</dt>
          <dd>{view.people}명</dd>
          <dt>예약자</dt>
          <dd>
            {view.name} · {view.phone}
          </dd>
          <dt>사용 목적</dt>
          <dd>{view.purpose}</dd>
          <dt>결제 방법</dt>
          <dd>{view.paymentMethod === "BANK_TRANSFER" ? "계좌이체" : "카카오페이"}</dd>
          <dt>결제 금액</dt>
          <dd className="num">
            {formatWon(view.amount)} <span className="muted small">({formatWon(view.unitPrice)} × {view.hours}시간)</span>
          </dd>
        </dl>
      </section>

      <section className="card">
        <h2 className="card-title">예약 조회 링크</h2>
        <div className="link-box">
          <code>{pageUrl}</code>
          <CopyButton text={pageUrl} label="링크 복사" />
        </div>
        <p className="small muted" style={{ marginBottom: 0 }}>
          링크를 가진 사람은 누구나 이 예약과 출입 안내를 볼 수 있어요. 다른 사람과 공유하지 마세요.
        </p>
      </section>
    </div>
  );
}
