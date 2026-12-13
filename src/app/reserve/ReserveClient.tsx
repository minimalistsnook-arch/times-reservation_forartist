"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError, formatPhoneInput, isPhoneLike } from "@/lib/client";
import { addDays, formatDateKo, formatWon, hourLabel, WEEKDAY_KO } from "@/lib/time";

type PublicConfig = {
  pricePerHour: number;
  openHour: number;
  closeHour: number;
  maxPeople: number;
  bookingWindowDays: number;
  depositDeadlineMinutes: number;
  bankTransferReady: boolean;
  kakaoPayEnabled: boolean;
  today: string;
};
type SlotStatus = "available" | "held" | "booked" | "past";
type DayAvailability = {
  date: string;
  closedReason: string | null;
  slots: { hour: number; status: SlotStatus }[];
};
type DaySummary = "closed" | "past" | "full" | "open";
type Selection = { start: number; end: number } | null;

const PURPOSES = ["개인 연습", "보컬 연습", "악기 연습", "합주", "레슨", "촬영·녹음"];
const SLOT_TEXT: Record<SlotStatus, string> = {
  available: "예약 가능",
  held: "임시 확보 중",
  booked: "예약 마감",
  past: "지난 시간",
};
const DAY_TEXT: Record<DaySummary, string> = { open: "", full: "마감", closed: "휴무", past: "" };

function monthOf(date: string) {
  return date.slice(0, 7);
}
function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default function ReserveClient() {
  const router = useRouter();
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [month, setMonth] = useState<string>("");
  const [monthDays, setMonthDays] = useState<Record<string, DaySummary>>({});
  const [date, setDate] = useState<string>("");
  const [day, setDay] = useState<DayAvailability | null>(null);
  const [sel, setSel] = useState<Selection>(null);

  const [name, setName] = useState("");
  const [people, setPeople] = useState(1);
  const [phone, setPhone] = useState("");
  const [purpose, setPurpose] = useState("");

  const [step, setStep] = useState<"select" | "review">("select");
  const [method, setMethod] = useState<"BANK_TRANSFER" | "KAKAOPAY" | "">("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const loadConfig = useCallback(async () => {
    const c = await api<PublicConfig>("/api/config");
    setConfig(c);
    return c;
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 서버에서 데이터를 받아온 뒤(비동기) 상태를 갱신
    loadConfig()
      .then((c) => {
        setMonth(monthOf(c.today));
        setDate(c.today);
        if (c.bankTransferReady) setMethod("BANK_TRANSFER");
      })
      .catch(() => setError("예약 정보를 불러오지 못했습니다. 새로고침해 주세요."));
  }, [loadConfig]);

  const loadMonth = useCallback(async (m: string) => {
    const r = await api<{ days: Record<string, DaySummary> }>(`/api/availability?month=${m}`);
    setMonthDays(r.days);
  }, []);

  const loadDay = useCallback(async (d: string) => {
    {
      const r = await api<DayAvailability>(`/api/availability?date=${d}`);
      setDay(r);
      // 선택해 둔 시간이 그사이 마감되었으면 선택 해제
      setSel((cur) => {
        if (!cur) return cur;
        for (let h = cur.start; h < cur.end; h++) {
          if (r.slots.find((s) => s.hour === h)?.status !== "available") return null;
        }
        return cur;
      });
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 비동기 조회
    if (month) loadMonth(month).catch(() => undefined);
  }, [month, loadMonth]);

  useEffect(() => {
    if (!date) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 비동기 조회
    loadDay(date).catch(() => setError("시간대를 불러오지 못했습니다."));
    // 다른 고객의 신청이 반영되도록 주기적으로 새로고침
    const t = setInterval(() => loadDay(date).catch(() => undefined), 20_000);
    return () => clearInterval(t);
  }, [date, loadDay]);

  const lastDate = config ? addDays(config.today, config.bookingWindowDays) : "";
  const minMonth = config ? monthOf(config.today) : "";
  const maxMonth = lastDate ? monthOf(lastDate) : "";

  const calendarCells = useMemo(() => {
    if (!month) return [];
    const [y, m] = month.split("-").map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const cells: (string | null)[] = Array(first).fill(null);
    for (let d = 1; d <= days; d++) cells.push(`${month}-${String(d).padStart(2, "0")}`);
    return cells;
  }, [month]);

  const hours = sel ? sel.end - sel.start : 0;
  const amount = config ? hours * config.pricePerHour : 0;

  function pickDate(d: string) {
    setDate(d);
    setSel(null);
    setError(null);
  }

  function pickSlot(hour: number) {
    if (!day) return;
    const status = day.slots.find((s) => s.hour === hour)?.status;
    if (status !== "available") return;
    setError(null);
    setSel((cur) => {
      if (!cur) return { start: hour, end: hour + 1 };
      if (cur.end - cur.start === 1 && cur.start === hour) return null; // 같은 칸 다시 누르면 해제
      if (hour >= cur.start && hour < cur.end) {
        // 선택 범위 안을 누르면 그 시간까지로 줄이기
        return { start: cur.start, end: hour + 1 };
      }
      if (hour >= cur.end) {
        // 뒤쪽을 누르면 연속 구간으로 늘리기 (중간에 막힌 시간이 있으면 새로 시작)
        for (let h = cur.end; h <= hour; h++) {
          if (day.slots.find((s) => s.hour === h)?.status !== "available") return { start: hour, end: hour + 1 };
        }
        return { start: cur.start, end: hour + 1 };
      }
      // 앞쪽을 누르면 앞으로 늘리기
      for (let h = hour; h < cur.start; h++) {
        if (day.slots.find((s) => s.hour === h)?.status !== "available") return { start: hour, end: hour + 1 };
      }
      return { start: hour, end: cur.end };
    });
  }

  function validate() {
    const e: Record<string, string> = {};
    if (!sel) e.time = "이용 시간을 선택해 주세요.";
    if (!name.trim()) e.name = "이름을 입력해 주세요.";
    if (!isPhoneLike(phone)) e.phone = "연락처를 정확히 입력해 주세요. 예) 010-1234-5678";
    if (!purpose.trim()) e.purpose = "사용 목적을 입력해 주세요.";
    if (config && (people < 1 || people > config.maxPeople)) e.people = `1~${config.maxPeople}명 사이로 선택해 주세요.`;
    setFieldErrors(e);
    return Object.keys(e).length === 0;
  }

  function goReview() {
    if (!validate()) {
      setError("입력하지 않은 항목이 있어요.");
      return;
    }
    setError(null);
    setStep("review");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function submit() {
    if (!sel || !method) return;
    setSubmitting(true);
    setError(null);
    try {
      const r = await api<{ token: string }>("/api/reservations", {
        method: "POST",
        json: {
          name,
          people,
          phone,
          purpose,
          date,
          startHour: sel.start,
          endHour: sel.end,
          paymentMethod: method,
          expectedAmount: amount,
        },
      });
      router.push(`/r/${r.token}?new=1`);
    } catch (err) {
      const e = err as ApiError;
      setError(e.message);
      if (["SLOT_TAKEN", "PAST_TIME", "DAY_CLOSED", "OUT_OF_HOURS", "PRICE_CHANGED", "TOO_MANY_PEOPLE"].includes(e.code ?? "")) {
        setStep("select");
        if (e.code === "SLOT_TAKEN" || e.code === "PAST_TIME") setSel(null);
        await Promise.all([loadConfig(), loadDay(date), loadMonth(month)]).catch(() => undefined);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      setSubmitting(false);
    }
  }

  if (!config) {
    return (
      <div className="container narrow page-head">
        {error ? <div className="alert alert-error">{error}</div> : <p className="muted">예약 정보를 불러오는 중…</p>}
      </div>
    );
  }

  if (step === "review" && sel) {
    return (
      <div className="container narrow">
        <div className="page-head">
          <p className="eyebrow">Step 2 / 2</p>
          <h1 className="page-title">예약 내용 확인</h1>
        </div>
        {error && <div className="alert alert-error">{error}</div>}

        <section className="card">
          <h2 className="card-title">이용 정보</h2>
          <dl className="kv">
            <dt>이용 날짜</dt>
            <dd>{formatDateKo(date)}</dd>
            <dt>시작 시간</dt>
            <dd className="num">{hourLabel(sel.start)}</dd>
            <dt>종료 시간</dt>
            <dd className="num">{hourLabel(sel.end)}</dd>
            <dt>이용 시간</dt>
            <dd>{hours}시간</dd>
            <dt>인원</dt>
            <dd>{people}명</dd>
            <dt>예약자</dt>
            <dd>
              {name} · {phone}
            </dd>
            <dt>사용 목적</dt>
            <dd>{purpose}</dd>
          </dl>
          <div className="total-row">
            <span className="muted num">
              {formatWon(config.pricePerHour)} × {hours}시간
            </span>
            <strong className="num">{formatWon(amount)}</strong>
          </div>
        </section>

        <section className="card">
          <h2 className="card-title">결제 방법</h2>
          <div className="pay-options" role="radiogroup">
            <label
              className={`pay-option${method === "BANK_TRANSFER" ? " checked" : ""}${config.bankTransferReady ? "" : " disabled"}`}
            >
              <input
                type="radio"
                name="method"
                checked={method === "BANK_TRANSFER"}
                disabled={!config.bankTransferReady}
                onChange={() => setMethod("BANK_TRANSFER")}
              />
              <span className="bank-mark" aria-hidden>
                ₩
              </span>
              <span style={{ flex: 1 }}>
                <span className="pay-name">계좌이체</span>
                <br />
                <span className="pay-desc">
                  {config.bankTransferReady
                    ? `신청 후 ${config.depositDeadlineMinutes}분 안에 입금해 주세요. 입금 확인 후 예약이 확정돼요.`
                    : "계좌 정보 준비 중"}
                </span>
              </span>
            </label>
            <label className={`pay-option${config.kakaoPayEnabled ? "" : " disabled"}${method === "KAKAOPAY" ? " checked" : ""}`}>
              <input
                type="radio"
                name="method"
                checked={method === "KAKAOPAY"}
                disabled={!config.kakaoPayEnabled}
                onChange={() => setMethod("KAKAOPAY")}
              />
              <span className="kakao-mark" aria-hidden>
                pay
              </span>
              <span style={{ flex: 1 }}>
                <span className="pay-name">카카오페이</span>
                <br />
                <span className="pay-desc">결제 즉시 예약 확정</span>
              </span>
              {!config.kakaoPayEnabled && <span className="badge badge-gray">준비 중</span>}
            </label>
          </div>
          <p className="small muted" style={{ marginTop: 14, marginBottom: 0 }}>
            ‘예약 신청하기’를 누르면 선택한 시간이 바로 임시 확보되어 다른 고객이 선택할 수 없어요.
            {config.bankTransferReady && ` 입금 기한(${config.depositDeadlineMinutes}분) 안에 ‘입금했어요’를 누르지 않으면 자동으로 취소돼요.`}
          </p>
        </section>

        <div style={{ display: "flex", gap: 10, marginTop: 20 }}>
          <button className="btn btn-ghost" onClick={() => setStep("select")} disabled={submitting}>
            이전
          </button>
          <button className="btn btn-primary" style={{ flex: 1 }} onClick={submit} disabled={!method || submitting}>
            {submitting ? "확보 중…" : `${formatWon(amount)} 예약 신청하기`}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="container">
      <div className="page-head">
        <p className="eyebrow">Step 1 / 2</p>
        <h1 className="page-title">날짜와 시간 선택</h1>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          1시간 {formatWon(config.pricePerHour)} · 한국 시간 기준 · 연속된 시간을 이어서 선택할 수 있어요
        </p>
      </div>
      {error && <div className="alert alert-error">{error}</div>}

      <div className="reserve-layout">
        <section className="card">
          <div className="calendar-head">
            <button className="cal-nav" onClick={() => setMonth(shiftMonth(month, -1))} disabled={month <= minMonth} aria-label="이전 달">
              ‹
            </button>
            <h3 className="num">
              {month.slice(0, 4)}년 {Number(month.slice(5))}월
            </h3>
            <button className="cal-nav" onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= maxMonth} aria-label="다음 달">
              ›
            </button>
          </div>
          <div className="calendar">
            {WEEKDAY_KO.map((w, i) => (
              <div key={w} className={`cal-dow${i === 0 ? " sun" : ""}`}>
                {w}
              </div>
            ))}
            {calendarCells.map((d, i) => {
              if (!d) return <div key={`e${i}`} />;
              const summary: DaySummary = d > lastDate ? "closed" : (monthDays[d] ?? "past");
              const outOfWindow = d > lastDate;
              const selectable = summary === "open" || summary === "full";
              const cls = [
                "cal-day",
                outOfWindow ? "out" : summary,
                d === date ? "selected" : "",
                d === config.today ? "today" : "",
              ].join(" ");
              return (
                <button
                  key={d}
                  className={cls}
                  disabled={!selectable}
                  onClick={() => pickDate(d)}
                  aria-pressed={d === date}
                  aria-label={`${formatDateKo(d)} ${DAY_TEXT[summary]}`}
                >
                  <span className="d">{Number(d.slice(8))}</span>
                  <span className="s">{outOfWindow ? "" : DAY_TEXT[summary]}</span>
                </button>
              );
            })}
          </div>
        </section>

        <div>
          <section className="card">
            <h2 className="card-title">
              <span className="step-no">1</span>
              {date ? formatDateKo(date) : "날짜를 선택하세요"}
            </h2>
            <div className="legend">
              <span>
                <i className="l-available" /> 예약 가능
              </span>
              <span>
                <i className="l-selected" /> 선택
              </span>
              <span>
                <i className="l-held" /> 임시 확보 중
              </span>
              <span>
                <i className="l-booked" /> 예약 마감
              </span>
            </div>
            {!day || day.date !== date ? (
              <p className="muted">불러오는 중…</p>
            ) : day?.closedReason ? (
              <div className="empty">{day.closedReason}</div>
            ) : day && day.slots.length > 0 ? (
              <div className="slots">
                {day.slots.map((s) => {
                  const selected = sel && s.hour >= sel.start && s.hour < sel.end;
                  return (
                    <button
                      key={s.hour}
                      className={`slot ${selected ? "selected" : s.status}`}
                      disabled={s.status !== "available"}
                      onClick={() => pickSlot(s.hour)}
                      aria-pressed={Boolean(selected)}
                    >
                      <span className="t">{hourLabel(s.hour)}</span>
                      <span className="st">{selected ? "선택됨" : SLOT_TEXT[s.status]}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="empty">이 날은 예약 가능한 시간이 없어요.</div>
            )}
            {fieldErrors.time && !sel && <p className="field-hint" style={{ color: "var(--danger)" }}>{fieldErrors.time}</p>}
            <p className="field-hint">시작 시간을 누른 뒤 마지막 시간을 누르면 사이 시간이 함께 선택돼요.</p>
          </section>

          <section className="card">
            <h2 className="card-title">
              <span className="step-no">2</span>
              예약자 정보
            </h2>
            <label className="field">
              <span className="field-label">이름</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={30} autoComplete="name" placeholder="예약자 이름 (입금자명과 같게)" />
              {fieldErrors.name && <span className="field-hint" style={{ color: "var(--danger)" }}>{fieldErrors.name}</span>}
            </label>
            <div className="field">
              <span className="field-label">사용 인원</span>
              <div className="stepper">
                <button type="button" onClick={() => setPeople((p) => Math.max(1, p - 1))} disabled={people <= 1} aria-label="인원 줄이기">
                  −
                </button>
                <output aria-live="polite">{people}명</output>
                <button
                  type="button"
                  onClick={() => setPeople((p) => Math.min(config.maxPeople, p + 1))}
                  disabled={people >= config.maxPeople}
                  aria-label="인원 늘리기"
                >
                  +
                </button>
              </div>
              <span className="field-hint">최대 {config.maxPeople}명까지 이용할 수 있어요.</span>
            </div>
            <label className="field">
              <span className="field-label">연락처</span>
              <input
                className="input num"
                type="tel"
                inputMode="numeric"
                value={phone}
                onChange={(e) => setPhone(formatPhoneInput(e.target.value))}
                placeholder="010-1234-5678"
                autoComplete="tel"
              />
              {fieldErrors.phone && <span className="field-hint" style={{ color: "var(--danger)" }}>{fieldErrors.phone}</span>}
            </label>
            <div className="field">
              <span className="field-label">사용 목적</span>
              <div className="chips">
                {PURPOSES.map((p) => (
                  <button type="button" key={p} className="chip" aria-pressed={purpose === p} onClick={() => setPurpose(p)}>
                    {p}
                  </button>
                ))}
              </div>
              <input className="input" value={purpose} onChange={(e) => setPurpose(e.target.value)} maxLength={200} placeholder="직접 입력" />
              {fieldErrors.purpose && <span className="field-hint" style={{ color: "var(--danger)" }}>{fieldErrors.purpose}</span>}
            </div>
          </section>
        </div>
      </div>

      <div className="summary-bar">
        <div className="sum-main">
          {sel ? (
            <>
              <div className="num">
                {formatDateKo(date)} {hourLabel(sel.start)}–{hourLabel(sel.end)} · {hours}시간
              </div>
              <div className="sum-price num">{formatWon(amount)}</div>
            </>
          ) : (
            <span>이용 시간을 선택해 주세요</span>
          )}
        </div>
        <button className="btn btn-primary" onClick={goReview} disabled={!sel}>
          다음
        </button>
      </div>
    </div>
  );
}
