import type Database from "better-sqlite3";
import { db } from "./db";
import { isValidDate } from "./time";

// 관리자 화면에서 바꾸는 운영 설정. DB의 settings 테이블에 저장된다.
// 계좌 정보와 출입 비밀번호는 소스 코드에 넣지 않고 여기(DB)에만 보관한다.

export type Settings = {
  pricePerHour: number;
  openHour: number; // 0~23
  closeHour: number; // 1~24 (24 = 자정)
  closedWeekdays: number[]; // 정기 휴무 요일 0=일 ... 6=토
  closedDates: string[]; // 임시 휴무일 YYYY-MM-DD
  maxPeople: number;
  bookingWindowDays: number; // 오늘부터 며칠 뒤까지 예약 가능
  depositDeadlineMinutes: number; // 계좌이체 입금 기한(분)
  bankName: string;
  bankAccount: string;
  bankHolder: string;
  entryRoom: string; // 방 번호
  entryPassword: string; // 출입 비밀번호
  entryGuide: string; // 이용 방법
};

export const DEFAULT_SETTINGS: Settings = {
  pricePerHour: 5000,
  openHour: 10,
  closeHour: 22,
  closedWeekdays: [],
  closedDates: [],
  maxPeople: 4,
  bookingWindowDays: 60,
  depositDeadlineMinutes: 60,
  bankName: "",
  bankAccount: "",
  bankHolder: "",
  entryRoom: "",
  entryPassword: "",
  entryGuide: "",
};

const KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[];

export function getSettings(conn: Database.Database = db()): Settings {
  const rows = conn.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  const s: Settings = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    if ((KEYS as string[]).includes(row.key)) {
      try {
        (s as Record<string, unknown>)[row.key] = JSON.parse(row.value);
      } catch {
        /* 손상된 값은 기본값 유지 */
      }
    }
  }
  return s;
}

export class SettingsError extends Error {}

function int(v: unknown, name: string, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new SettingsError(`${name} 값은 ${min}~${max} 사이의 정수여야 합니다.`);
  }
  return n;
}

function str(v: unknown, name: string, max: number): string {
  if (typeof v !== "string") throw new SettingsError(`${name} 값이 올바르지 않습니다.`);
  const t = v.trim();
  if (t.length > max) throw new SettingsError(`${name}은(는) ${max}자 이하로 입력해 주세요.`);
  return t;
}

/** 일부 항목만 받아 검증 후 저장한다. */
export function updateSettings(input: Partial<Record<keyof Settings, unknown>>, conn: Database.Database = db()): Settings {
  const next: Settings = { ...getSettings(conn) };

  if (input.pricePerHour !== undefined) next.pricePerHour = int(input.pricePerHour, "시간당 요금", 0, 1_000_000);
  if (input.openHour !== undefined) next.openHour = int(input.openHour, "운영 시작 시각", 0, 23);
  if (input.closeHour !== undefined) next.closeHour = int(input.closeHour, "운영 종료 시각", 1, 24);
  if (input.maxPeople !== undefined) next.maxPeople = int(input.maxPeople, "최대 인원", 1, 100);
  if (input.bookingWindowDays !== undefined) next.bookingWindowDays = int(input.bookingWindowDays, "예약 가능 기간", 1, 365);
  if (input.depositDeadlineMinutes !== undefined)
    next.depositDeadlineMinutes = int(input.depositDeadlineMinutes, "입금 기한", 5, 60 * 24 * 3);
  if (input.closedWeekdays !== undefined) {
    if (!Array.isArray(input.closedWeekdays)) throw new SettingsError("정기 휴무 요일 값이 올바르지 않습니다.");
    next.closedWeekdays = [...new Set(input.closedWeekdays.map((d) => int(d, "휴무 요일", 0, 6)))].sort();
  }
  if (input.closedDates !== undefined) {
    if (!Array.isArray(input.closedDates)) throw new SettingsError("휴무일 값이 올바르지 않습니다.");
    const dates = input.closedDates.map((d) => String(d).trim()).filter(Boolean);
    for (const d of dates) if (!isValidDate(d)) throw new SettingsError(`휴무일 날짜 형식이 올바르지 않습니다: ${d}`);
    next.closedDates = [...new Set(dates)].sort();
  }
  if (input.bankName !== undefined) next.bankName = str(input.bankName, "은행명", 30);
  if (input.bankAccount !== undefined) next.bankAccount = str(input.bankAccount, "계좌번호", 40);
  if (input.bankHolder !== undefined) next.bankHolder = str(input.bankHolder, "예금주", 30);
  if (input.entryRoom !== undefined) next.entryRoom = str(input.entryRoom, "방 번호", 50);
  if (input.entryPassword !== undefined) next.entryPassword = str(input.entryPassword, "출입 비밀번호", 50);
  if (input.entryGuide !== undefined) next.entryGuide = str(input.entryGuide, "이용 방법", 2000);

  if (next.closeHour <= next.openHour) throw new SettingsError("운영 종료 시각은 시작 시각보다 늦어야 합니다.");

  const upsert = conn.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );
  conn.transaction(() => {
    for (const k of KEYS) upsert.run(k, JSON.stringify(next[k]));
  })();
  return next;
}

export function isBankTransferReady(s: Settings): boolean {
  return Boolean(s.bankName && s.bankAccount && s.bankHolder);
}
