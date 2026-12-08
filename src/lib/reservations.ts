import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { db } from "./db";
import { getSettings, isBankTransferReady, type Settings } from "./settings";
import { notifyAdmin } from "./notify";
import { isKakaoPayEnabled, KAKAOPAY_HOLD_MINUTES } from "./payments/kakaopay";
import { diffDays, formatDateKo, hourLabel, isValidDate, kstParts, kstToMs, weekdayOf } from "./time";

export type ReservationStatus = "PENDING_PAYMENT" | "DEPOSIT_REPORTED" | "CONFIRMED" | "CANCELLED" | "EXPIRED";
export type PaymentMethod = "BANK_TRANSFER" | "KAKAOPAY";
export type SlotStatus = "available" | "held" | "booked" | "past";

export const ACTIVE_STATUSES: ReservationStatus[] = ["PENDING_PAYMENT", "DEPOSIT_REPORTED", "CONFIRMED"];

export type ReservationRow = {
  id: number;
  code: string;
  token_hash: string;
  name: string;
  phone: string;
  people: number;
  purpose: string;
  date: string;
  start_hour: number;
  end_hour: number;
  hours: number;
  unit_price: number;
  amount: number;
  payment_method: PaymentMethod;
  status: ReservationStatus;
  hold_expires_at: number | null;
  created_at: number;
  deposit_reported_at: number | null;
  confirmed_at: number | null;
  cancelled_at: number | null;
  cancel_reason: string | null;
  provider_tid: string | null;
};

export class BookingError extends Error {
  constructor(
    public code: string,
    message: string,
    public httpStatus = 400,
  ) {
    super(message);
  }
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function slotKey(date: string, hour: number) {
  return `${date} ${String(hour).padStart(2, "0")}`;
}

/** 입금 기한이 지난 미입금 예약을 만료시키고 시간대를 다시 연다. (트리거가 slot 행을 지움) */
export function releaseExpiredHolds(conn: Database.Database = db(), now = Date.now()): number {
  return conn
    .prepare("UPDATE reservations SET status = 'EXPIRED' WHERE status = 'PENDING_PAYMENT' AND hold_expires_at <= ?")
    .run(now).changes;
}

/** 날짜 전체가 예약 불가능한 이유. 가능하면 null */
export function dayClosedReason(s: Settings, date: string, now = Date.now()): string | null {
  if (!isValidDate(date)) return "날짜 형식이 올바르지 않습니다.";
  const today = kstParts(now).date;
  const d = diffDays(today, date);
  if (d < 0) return "지난 날짜입니다.";
  if (d > s.bookingWindowDays) return `오늘부터 ${s.bookingWindowDays}일 이내만 예약할 수 있습니다.`;
  if (s.closedWeekdays.includes(weekdayOf(date))) return "정기 휴무일입니다.";
  if (s.closedDates.includes(date)) return "휴무일입니다.";
  return null;
}

export type DayAvailability = {
  date: string;
  closedReason: string | null;
  openHour: number;
  closeHour: number;
  slots: { hour: number; status: SlotStatus }[];
};

function occupiedSlots(conn: Database.Database, from: string, to: string) {
  // 다른 고객의 이름·연락처는 조회하지 않는다. 시간대와 상태만.
  return conn
    .prepare(
      `SELECT s.slot AS slot, r.status AS status
         FROM reservation_slots s JOIN reservations r ON r.id = s.reservation_id
        WHERE s.slot >= ? AND s.slot <= ?`,
    )
    .all(`${from} 00`, `${to} 23`) as { slot: string; status: ReservationStatus }[];
}

export function getDayAvailability(date: string, conn: Database.Database = db(), now = Date.now()): DayAvailability {
  releaseExpiredHolds(conn, now);
  const s = getSettings(conn);
  const closedReason = dayClosedReason(s, date, now);
  const result: DayAvailability = { date, closedReason, openHour: s.openHour, closeHour: s.closeHour, slots: [] };
  if (closedReason) return result;

  const taken = new Map(occupiedSlots(conn, date, date).map((r) => [r.slot, r.status]));
  for (let h = s.openHour; h < s.closeHour; h++) {
    const st = taken.get(slotKey(date, h));
    let status: SlotStatus = "available";
    if (st === "CONFIRMED") status = "booked";
    else if (st) status = "held";
    else if (kstToMs(date, h) <= now) status = "past";
    result.slots.push({ hour: h, status });
  }
  return result;
}

export type DaySummary = "closed" | "past" | "full" | "open";

/** 달력 표시용: 해당 월의 날짜별 상태 */
export function getMonthSummary(month: string, conn: Database.Database = db(), now = Date.now()) {
  if (!/^\d{4}-\d{2}$/.test(month) || !isValidDate(`${month}-01`)) throw new BookingError("BAD_MONTH", "월 형식이 올바르지 않습니다.");
  releaseExpiredHolds(conn, now);
  const s = getSettings(conn);
  const [y, m] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = `${month}-${String(lastDay).padStart(2, "0")}`;
  const taken = new Set(occupiedSlots(conn, `${month}-01`, last).map((r) => r.slot));
  const days: Record<string, DaySummary> = {};
  for (let d = 1; d <= lastDay; d++) {
    const date = `${month}-${String(d).padStart(2, "0")}`;
    const reason = dayClosedReason(s, date, now);
    if (reason) {
      days[date] = diffDays(kstParts(now).date, date) < 0 ? "past" : "closed";
      continue;
    }
    let free = 0;
    let future = 0;
    for (let h = s.openHour; h < s.closeHour; h++) {
      if (kstToMs(date, h) <= now) continue;
      future++;
      if (!taken.has(slotKey(date, h))) free++;
    }
    days[date] = future === 0 ? "past" : free === 0 ? "full" : "open";
  }
  return days;
}

export type CreateReservationInput = {
  name: unknown;
  phone: unknown;
  people: unknown;
  purpose: unknown;
  date: unknown;
  startHour: unknown;
  endHour: unknown;
  paymentMethod: unknown;
  /** 화면에 표시된 금액. 서버 계산값과 다르면 거절한다. */
  expectedAmount?: unknown;
};

export function normalizePhone(v: string): string | null {
  const digits = v.replace(/[^0-9]/g, "");
  if (!/^0\d{8,10}$/.test(digits)) return null;
  if (digits.length === 11) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  if (digits.startsWith("02")) {
    return digits.length === 9
      ? `02-${digits.slice(2, 5)}-${digits.slice(5)}`
      : `02-${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
}

function text(v: unknown, label: string, max: number): string {
  if (typeof v !== "string" || !v.trim()) throw new BookingError("INVALID_INPUT", `${label}을(를) 입력해 주세요.`);
  const t = v.trim();
  if (t.length > max) throw new BookingError("INVALID_INPUT", `${label}은(는) ${max}자 이하로 입력해 주세요.`);
  return t;
}

export function calculateAmount(startHour: number, endHour: number, pricePerHour: number) {
  const hours = endHour - startHour;
  return { hours, amount: hours * pricePerHour };
}

function randomCode(now: number) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(6);
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return `${kstParts(now).date.slice(2).replace(/-/g, "")}-${out}`;
}

/**
 * 예약 신청 = 시간대 임시 확보.
 * BEGIN IMMEDIATE 트랜잭션 안에서 (1) 만료 정리 (2) 요금·가능 여부 재검증 (3) 예약 + 시간대 행 삽입을 한 번에 한다.
 * reservation_slots.slot 이 PRIMARY KEY 이므로 동시에 같은 시간을 신청해도 한 건만 성공하고,
 * 여러 시간 중 하나라도 겹치면 트랜잭션 전체가 롤백된다.
 */
export function createReservation(
  input: CreateReservationInput,
  conn: Database.Database = db(),
  now = Date.now(),
): { reservation: ReservationRow; token: string } {
  const name = text(input.name, "이름", 30);
  const phoneRaw = text(input.phone, "연락처", 20);
  const phone = normalizePhone(phoneRaw);
  if (!phone) throw new BookingError("INVALID_INPUT", "연락처 형식이 올바르지 않습니다. 예) 010-1234-5678");
  const purpose = text(input.purpose, "사용 목적", 200);
  const people = Number(input.people);
  const date = String(input.date ?? "");
  const startHour = Number(input.startHour);
  const endHour = Number(input.endHour);
  const method = input.paymentMethod as PaymentMethod;

  if (!isValidDate(date)) throw new BookingError("INVALID_INPUT", "이용 날짜를 선택해 주세요.");
  if (!Number.isInteger(startHour) || !Number.isInteger(endHour) || endHour <= startHour)
    throw new BookingError("INVALID_INPUT", "이용 시간을 선택해 주세요.");
  if (!Number.isInteger(people) || people < 1) throw new BookingError("INVALID_INPUT", "사용 인원을 선택해 주세요.");
  if (method !== "BANK_TRANSFER" && method !== "KAKAOPAY") throw new BookingError("INVALID_INPUT", "결제 방법을 선택해 주세요.");

  const token = crypto.randomBytes(24).toString("base64url"); // 192비트, 추측 불가
  const tokenHash = hashToken(token);

  const run = conn.transaction((): ReservationRow => {
    releaseExpiredHolds(conn, now);
    const s = getSettings(conn);

    const reason = dayClosedReason(s, date, now);
    if (reason) throw new BookingError("DAY_CLOSED", reason, 409);
    if (startHour < s.openHour || endHour > s.closeHour)
      throw new BookingError("OUT_OF_HOURS", `운영시간(${hourLabel(s.openHour)}~${hourLabel(s.closeHour)}) 안에서 선택해 주세요.`, 409);
    if (kstToMs(date, startHour) <= now) throw new BookingError("PAST_TIME", "이미 지난 시간은 예약할 수 없습니다.", 409);
    if (people > s.maxPeople) throw new BookingError("TOO_MANY_PEOPLE", `최대 ${s.maxPeople}명까지 이용할 수 있습니다.`, 409);

    const { hours, amount } = calculateAmount(startHour, endHour, s.pricePerHour);
    if (input.expectedAmount !== undefined && Number(input.expectedAmount) !== amount) {
      throw new BookingError("PRICE_CHANGED", `요금이 변경되었습니다. 결제 금액은 ${amount.toLocaleString("ko-KR")}원입니다. 다시 확인해 주세요.`, 409);
    }

    let holdMinutes: number;
    if (method === "BANK_TRANSFER") {
      if (!isBankTransferReady(s)) throw new BookingError("BANK_NOT_READY", "계좌이체 정보가 아직 준비되지 않았습니다.", 409);
      holdMinutes = s.depositDeadlineMinutes;
    } else {
      if (!isKakaoPayEnabled()) throw new BookingError("KAKAOPAY_NOT_READY", "카카오페이는 준비 중입니다.", 409);
      holdMinutes = KAKAOPAY_HOLD_MINUTES;
    }

    const info = conn
      .prepare(
        `INSERT INTO reservations
           (code, token_hash, name, phone, people, purpose, date, start_hour, end_hour, hours, unit_price, amount,
            payment_method, status, hold_expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_PAYMENT', ?, ?)`,
      )
      .run(
        randomCode(now), tokenHash, name, phone, people, purpose, date, startHour, endHour, hours,
        s.pricePerHour, amount, method, now + holdMinutes * 60_000, now,
      );
    const id = Number(info.lastInsertRowid);

    const insertSlot = conn.prepare("INSERT INTO reservation_slots (slot, reservation_id) VALUES (?, ?)");
    try {
      for (let h = startHour; h < endHour; h++) insertSlot.run(slotKey(date, h), id);
    } catch (err) {
      if ((err as { code?: string }).code?.startsWith("SQLITE_CONSTRAINT")) {
        throw new BookingError("SLOT_TAKEN", "방금 다른 고객이 선택한 시간이 포함되어 있습니다. 다른 시간을 선택해 주세요.", 409);
      }
      throw err;
    }
    return conn.prepare("SELECT * FROM reservations WHERE id = ?").get(id) as ReservationRow;
  });

  const reservation = run.immediate();
  notifyAdmin(
    "NEW_RESERVATION",
    reservation.id,
    `새 예약 신청: ${reservation.name} · ${formatDateKo(reservation.date)} ${hourLabel(reservation.start_hour)}~${hourLabel(reservation.end_hour)} · ${reservation.people}명 · ${reservation.amount.toLocaleString("ko-KR")}원`,
    conn,
    now,
  );
  return { reservation, token };
}

export function findByToken(token: string, conn: Database.Database = db(), now = Date.now()): ReservationRow | null {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  releaseExpiredHolds(conn, now);
  return (conn.prepare("SELECT * FROM reservations WHERE token_hash = ?").get(hashToken(token)) as ReservationRow) ?? null;
}

/** 고객이 '입금했어요'를 누름 → 관리자 입금 확인 대기. 입금 기한 안에만 가능하며, 이후에는 관리자 처리 전까지 시간대 유지 */
export function reportDeposit(token: string, conn: Database.Database = db(), now = Date.now()): ReservationRow {
  const run = conn.transaction(() => {
    const r = findByToken(token, conn, now);
    if (!r) throw new BookingError("NOT_FOUND", "예약을 찾을 수 없습니다.", 404);
    if (r.status === "DEPOSIT_REPORTED" || r.status === "CONFIRMED") return { r, changed: false };
    if (r.status === "EXPIRED") throw new BookingError("EXPIRED", "입금 기한이 지나 예약이 취소되었습니다. 다시 신청해 주세요.", 410);
    if (r.status !== "PENDING_PAYMENT" || r.payment_method !== "BANK_TRANSFER")
      throw new BookingError("INVALID_STATE", "입금 완료를 알릴 수 없는 예약입니다.", 409);
    conn
      .prepare(
        "UPDATE reservations SET status = 'DEPOSIT_REPORTED', deposit_reported_at = ?, hold_expires_at = NULL WHERE id = ? AND status = 'PENDING_PAYMENT'",
      )
      .run(now, r.id);
    return { r: conn.prepare("SELECT * FROM reservations WHERE id = ?").get(r.id) as ReservationRow, changed: true };
  });
  const { r, changed } = run.immediate();
  if (changed) {
    notifyAdmin(
      "DEPOSIT_REPORTED",
      r.id,
      `입금 확인 요청: ${r.name} · ${r.amount.toLocaleString("ko-KR")}원 · ${formatDateKo(r.date)} ${hourLabel(r.start_hour)}~${hourLabel(r.end_hour)}`,
      conn,
      now,
    );
  }
  return r;
}

export function getById(id: number, conn: Database.Database = db()): ReservationRow | null {
  return (conn.prepare("SELECT * FROM reservations WHERE id = ?").get(id) as ReservationRow) ?? null;
}

/** 관리자: 실제 입금 확인 후 예약 확정 */
export function adminConfirm(id: number, conn: Database.Database = db(), now = Date.now()): ReservationRow {
  return conn
    .transaction(() => {
      releaseExpiredHolds(conn, now);
      const r = getById(id, conn);
      if (!r) throw new BookingError("NOT_FOUND", "예약을 찾을 수 없습니다.", 404);
      if (r.status === "CONFIRMED") return r;
      if (r.status === "EXPIRED") throw new BookingError("EXPIRED", "입금 기한이 지나 만료된 예약입니다. 고객에게 다시 신청을 안내해 주세요.", 409);
      if (r.status === "CANCELLED") throw new BookingError("CANCELLED", "이미 취소된 예약입니다.", 409);
      conn
        .prepare("UPDATE reservations SET status = 'CONFIRMED', confirmed_at = ?, hold_expires_at = NULL WHERE id = ?")
        .run(now, id);
      return getById(id, conn)!;
    })
    .immediate();
}

/** 관리자: 미입금·잘못된 신청 취소 (확정된 예약도 취소 가능) */
export function adminCancel(id: number, reason: string, conn: Database.Database = db(), now = Date.now()): ReservationRow {
  return conn
    .transaction(() => {
      const r = getById(id, conn);
      if (!r) throw new BookingError("NOT_FOUND", "예약을 찾을 수 없습니다.", 404);
      if (r.status === "CANCELLED" || r.status === "EXPIRED") return r;
      conn
        .prepare("UPDATE reservations SET status = 'CANCELLED', cancelled_at = ?, cancel_reason = ?, hold_expires_at = NULL WHERE id = ?")
        .run(now, reason.slice(0, 200) || null, id);
      return getById(id, conn)!;
    })
    .immediate();
}

export const STATUS_LABEL: Record<ReservationStatus, string> = {
  PENDING_PAYMENT: "입금 대기",
  DEPOSIT_REPORTED: "관리자 입금 확인 대기",
  CONFIRMED: "예약 확정",
  CANCELLED: "취소됨",
  EXPIRED: "기한 만료",
};

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  BANK_TRANSFER: "계좌이체",
  KAKAOPAY: "카카오페이",
};

function maskName(name: string) {
  const chars = [...name];
  if (chars.length <= 1) return name;
  if (chars.length === 2) return `${chars[0]}*`;
  return `${chars[0]}${"*".repeat(chars.length - 2)}${chars[chars.length - 1]}`;
}

function maskPhone(phone: string) {
  const parts = phone.split("-");
  if (parts.length !== 3) return phone.replace(/\d(?=\d{4})/g, "*");
  return `${parts[0]}-${"*".repeat(parts[1].length)}-${parts[2]}`;
}

export type EntryState = "visible" | "locked" | "ended" | "closed" | "not_set";

/**
 * 고객 조회 화면용 응답. 출입 정보(방 번호·비밀번호·이용 방법)는
 * '예약 확정' 상태이면서 이용 종료 전일 때만 포함한다. 그 외에는 필드 자체를 보내지 않는다.
 */
export function toCustomerView(r: ReservationRow, s: Settings, now = Date.now()) {
  const endMs = kstToMs(r.date, r.end_hour);
  let entryState: EntryState;
  if (r.status === "CANCELLED" || r.status === "EXPIRED") entryState = "closed";
  else if (r.status !== "CONFIRMED") entryState = "locked";
  else if (now >= endMs) entryState = "ended";
  else if (!s.entryRoom && !s.entryPassword && !s.entryGuide) entryState = "not_set";
  else entryState = "visible";

  return {
    code: r.code,
    status: r.status,
    statusLabel: STATUS_LABEL[r.status],
    name: maskName(r.name),
    phone: maskPhone(r.phone),
    people: r.people,
    purpose: r.purpose,
    date: r.date,
    startHour: r.start_hour,
    endHour: r.end_hour,
    hours: r.hours,
    unitPrice: r.unit_price,
    amount: r.amount,
    paymentMethod: r.payment_method,
    holdExpiresAt: r.status === "PENDING_PAYMENT" ? r.hold_expires_at : null,
    createdAt: r.created_at,
    cancelReason: r.status === "CANCELLED" ? r.cancel_reason : null,
    bank:
      r.status === "PENDING_PAYMENT" && r.payment_method === "BANK_TRANSFER"
        ? { bankName: s.bankName, bankAccount: s.bankAccount, bankHolder: s.bankHolder }
        : null,
    entryState,
    entry: entryState === "visible" ? { room: s.entryRoom, password: s.entryPassword, guide: s.entryGuide } : null,
  };
}

export type CustomerView = ReturnType<typeof toCustomerView>;

export type AdminListFilter = {
  status?: ReservationStatus | "ACTION" | "ALL";
  from?: string;
  to?: string;
};

export function listReservations(filter: AdminListFilter, conn: Database.Database = db(), now = Date.now()): ReservationRow[] {
  releaseExpiredHolds(conn, now);
  const where: string[] = [];
  const args: unknown[] = [];
  if (filter.status === "ACTION") where.push("status IN ('PENDING_PAYMENT', 'DEPOSIT_REPORTED')");
  else if (filter.status && filter.status !== "ALL") {
    where.push("status = ?");
    args.push(filter.status);
  }
  if (filter.from && isValidDate(filter.from)) {
    where.push("date >= ?");
    args.push(filter.from);
  }
  if (filter.to && isValidDate(filter.to)) {
    where.push("date <= ?");
    args.push(filter.to);
  }
  const sql = `SELECT * FROM reservations ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
               ORDER BY CASE status WHEN 'DEPOSIT_REPORTED' THEN 0 WHEN 'PENDING_PAYMENT' THEN 1 ELSE 2 END,
                        date ASC, start_hour ASC LIMIT 500`;
  return conn.prepare(sql).all(...args) as ReservationRow[];
}
