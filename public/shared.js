// 서버와 브라우저가 함께 쓰는 시간·표시 도우미. 모든 시간은 한국 시간(UTC+9) 고정.
const KST = 9 * 3600e3;
/** 손님 문의용 카카오톡 아이디 */
export const KAKAO = "dleodlf3";
export const WD = ["일", "월", "화", "수", "목", "금", "토"];
export const pad = n => String(n).padStart(2, "0");

const parts = date => date.split("-").map(Number);
const ymd = t => `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;

/** 시각(ms) → 한국 날짜·시 */
export const kstParts = ms => {
  const d = new Date(ms + KST);
  return { date: ymd(d), hour: d.getUTCHours(), minute: d.getUTCMinutes(), wd: d.getUTCDay() };
};
/** 한국 날짜 + 시 → 시각(ms). 24시는 다음 날 0시 */
export const kstEpoch = (date, h) => { const [y, m, d] = parts(date); return Date.UTC(y, m - 1, d, h) - KST; };
export const wdOf = date => { const [y, m, d] = parts(date); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
export const addDays = (date, n) => { const [y, m, d] = parts(date); return ymd(new Date(Date.UTC(y, m - 1, d + n))); };
export const monthDays = m => {
  const [y, mo] = parts(m);
  return Array.from({ length: new Date(Date.UTC(y, mo, 0)).getUTCDate() }, (_, i) => `${m}-${pad(i + 1)}`);
};
export const shiftMonth = (m, n) => { const [y, mo] = parts(m); return ymd(new Date(Date.UTC(y, mo - 1 + n, 1))).slice(0, 7); };
export const isDate = s => typeof s === "string" && /^20\d\d-\d\d-\d\d$/.test(s) && addDays(s, 0) === s;
export const isMonth = s => typeof s === "string" && /^20\d\d-(0[1-9]|1[0-2])$/.test(s);

export const hl = h => `${pad(h)}:00`;
export const dko = date => { const [y, m, d] = parts(date); return `${y}년 ${m}월 ${d}일 (${WD[wdOf(date)]})`; };
export const dtko = ms => {
  const p = kstParts(ms), [, m, d] = parts(p.date);
  return `${m}월 ${d}일 (${WD[p.wd]}) ${pad(p.hour)}:${pad(p.minute)}`;
};
export const won = n => `${n.toLocaleString("ko-KR")}원`;
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const fmtPhone = d => d.length === 11 ? `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}` : `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
export const validEmail = s => typeof s === "string" && s.length <= 254 && /^[\w.!#$%&'*+/=?^`{|}~-]{1,64}@([A-Za-z0-9-]{1,63}\.)+[A-Za-z]{2,24}$/.test(s);
export const validPhone = d => /^0\d{8,10}$/.test(d);
