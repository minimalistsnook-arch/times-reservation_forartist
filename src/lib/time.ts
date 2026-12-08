// 한국 시간(Asia/Seoul, UTC+9, 서머타임 없음) 기준 날짜·시간 유틸리티.
// 서버와 브라우저 양쪽에서 쓰기 때문에 Node 전용 모듈을 import 하지 않는다.

export const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type KstParts = {
  date: string; // YYYY-MM-DD
  hour: number;
  minute: number;
  weekday: number; // 0=일 ... 6=토
};

function pad(n: number) {
  return String(n).padStart(2, "0");
}

export function kstParts(ms: number): KstParts {
  const d = new Date(ms + KST_OFFSET_MS);
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    weekday: d.getUTCDay(),
  };
}

export function isValidDate(date: string): boolean {
  const m = DATE_RE.exec(date);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** 한국 시간 date의 hour시 정각을 epoch ms로 */
export function kstToMs(date: string, hour = 0): number {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`잘못된 날짜 형식: ${date}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hour) - KST_OFFSET_MS;
}

export function weekdayOf(date: string): number {
  return new Date(kstToMs(date) + KST_OFFSET_MS).getUTCDay();
}

export function addDays(date: string, days: number): string {
  return kstParts(kstToMs(date) + days * DAY_MS).date;
}

export function diffDays(from: string, to: string): number {
  return Math.round((kstToMs(to) - kstToMs(from)) / DAY_MS);
}

export function hourLabel(hour: number): string {
  return `${pad(hour)}:00`;
}

export const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"];

export function formatDateKo(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${y}년 ${m}월 ${d}일 (${WEEKDAY_KO[weekdayOf(date)]})`;
}

export function formatDateTimeKo(ms: number): string {
  const p = kstParts(ms);
  const [, m, d] = p.date.split("-").map(Number);
  return `${m}월 ${d}일 (${WEEKDAY_KO[p.weekday]}) ${pad(p.hour)}:${pad(p.minute)}`;
}

export function formatWon(n: number): string {
  return `${n.toLocaleString("ko-KR")}원`;
}
