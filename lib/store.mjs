// 예약 규칙과 저장소. Cloudflare D1 방식의 DB를 받는다 (Node에서는 d1-node.mjs 가 같은 모양을 흉내 낸다).
// D1은 여러 요청에 걸친 트랜잭션이 없으므로, 함께 성공하거나 실패해야 하는 쓰기는 반드시 batch 하나로 묶는다.
import { newVapid, vapidPublic, validSubscription } from "./push.mjs";
import { kstParts, kstEpoch, addDays, wdOf, monthDays, isDate, isMonth, hl, dko, won, validPhone, validEmail } from "../public/shared.js";

const SESSION_MS = 7 * 24 * 3600e3, PENDING_PER_PHONE = 2, LIST_LIMIT = 200, SCHEMA_VERSION = "5", IMAGE_MAX = 600_000, MAX_DEVICES = 5;
const RETENTION = [0, 90, 180, 365, 1825];

export class BizError extends Error {
  constructor(message, code = "INVALID", status = 400) { super(message); this.code = code; this.status = status; }
}
export const DEFAULTS = {
  price: 5000, openHour: 10, closeHour: 22, closedWeekdays: [], closedDates: [],
  maxPeople: 4, bookingWindowDays: 60, depositDeadlineMinutes: 60,
  bank: { bankName: "", accountNumber: "", accountHolder: "" },
  access: { roomNumber: "", doorPassword: "", usageGuide: "" },
  // 개인정보 안내. retentionDays 0 = 자동으로 지우지 않음
  privacy: { operator: "", officer: "", contact: "", retentionDays: 0 },
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS reservations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT NOT NULL UNIQUE, code TEXT NOT NULL UNIQUE,
    date TEXT NOT NULL, start INTEGER NOT NULL, "end" INTEGER NOT NULL,
    name TEXT NOT NULL, phone TEXT NOT NULL, people INTEGER NOT NULL, purpose TEXT NOT NULL,
    amount INTEGER NOT NULL, status TEXT NOT NULL, hold INTEGER NOT NULL, createdAt INTEGER NOT NULL,
    reportedAt INTEGER, confirmedAt INTEGER, closedAt INTEGER, cancelReason TEXT)`,
  `CREATE INDEX IF NOT EXISTS res_status ON reservations (status, date, start)`,
  `CREATE INDEX IF NOT EXISTS res_date ON reservations (date, start)`,
  // 한 시간 칸에는 예약이 하나만 들어갈 수 있다 (중복 예약을 DB가 직접 막음)
  `CREATE TABLE IF NOT EXISTS slots (date TEXT NOT NULL, hour INTEGER NOT NULL,
    reservationId INTEGER NOT NULL REFERENCES reservations(id), PRIMARY KEY (date, hour)) WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS slots_res ON slots (reservationId)`,
  `CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, reservationId INTEGER NOT NULL, msg TEXT NOT NULL, at INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS noti_unread ON notifications (id) WHERE read = 0`,
  `CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, expiresAt INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS attempts (key TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS attempts_key ON attempts (key, at)`,
  `CREATE TABLE IF NOT EXISTS devices (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, createdAt INTEGER NOT NULL)`,
  // 이메일을 적은 예약만. mailState: null(아직) | SENT | FAILED
  `CREATE TABLE IF NOT EXISTS mails (rid INTEGER PRIMARY KEY REFERENCES reservations(id), email TEXT NOT NULL, mailState TEXT, mailAt INTEGER, mailError TEXT)`,
  // 이용 안내 사진(JPEG, base64). 비밀번호가 적혀 있을 수 있어 공개 폴더가 아니라 DB에 둔다
  `CREATE TABLE IF NOT EXISTS files (name TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)`,
  // 날짜별 방문자 수. 누가 왔는지는 남기지 않고 숫자만 센다. firsts 는 처음 온 사람, date = 'total' 은 전체 합계
  `CREATE TABLE IF NOT EXISTS visits (date TEXT PRIMARY KEY, people INTEGER NOT NULL, firsts INTEGER NOT NULL) WITHOUT ROWID`,
];

const random = n => crypto.getRandomValues(new Uint8Array(n));
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, "0")).join("");
const b64url = b => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const sha = async s => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
export const randomToken = n => b64url(random(n));
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(random(6), b => ALPHA[b % 32]).join("");

const int = (v, min, max, label) => {
  if (!Number.isInteger(v) || v < min || v > max) throw new BizError(`${label}은(는) ${min}~${max} 사이의 숫자로 입력해주세요.`);
  return v;
};
const text = (v, max, label, required = false) => {
  if (typeof v !== "string") throw new BizError(`${label}을(를) 확인해주세요.`);
  const s = v.trim();
  if (required && !s) throw new BizError(`${label}을(를) 입력해주세요.`);
  if (s.length > max) throw new BizError(`${label}은(는) ${max}자까지 입력할 수 있어요.`);
  return s;
};
const isKey = k => typeof k === "string" && /^[0-9a-f]{64}$/.test(k);
const isSalt = s => typeof s === "string" && /^[0-9a-f]{32}$/.test(s);

const bankReady = s => !!(s.bank.bankName && s.bank.accountNumber && s.bank.accountHolder);
const privacyReady = s => !!(s.privacy.operator && s.privacy.officer && s.privacy.contact);
const parseSettings = row => ({ ...structuredClone(DEFAULTS), ...(row ? JSON.parse(row.value) : {}) });

export function createStore(db, { now = Date.now } = {}) {
  const q = (sql, ...a) => a.length ? db.prepare(sql).bind(...a) : db.prepare(sql);
  const one = (sql, ...a) => q(sql, ...a).first();
  const changes = r => r.meta.changes;
  let ready;
  /** 처음이거나 구조가 바뀌었을 때만 표를 만든다 */
  const init = () => ready ??= (async () => {
    const ok = await one("SELECT value FROM meta WHERE key = 'schema'").catch(() => null);
    if (ok?.value !== SCHEMA_VERSION) await db.batch([...SCHEMA.map(s => q(s)),
      q("INSERT OR IGNORE INTO meta (key, value) VALUES ('ipSalt', ?)", hex(random(16))),
      q("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema', ?)", SCHEMA_VERSION)]);
  })().catch(e => { ready = undefined; throw e; });

  // ---------- 설정
  const qSettings = () => q("SELECT value FROM meta WHERE key = 'settings'");
  const settings = async () => parseSettings(await qSettings().first());
  async function saveSettings(i) {
    if (!i || typeof i !== "object") throw new BizError("설정 내용을 확인해주세요.");
    const p = { ...DEFAULTS.privacy, ...i.privacy };
    const s = {
      price: int(i.price, 0, 10_000_000, "이용요금"),
      openHour: int(i.openHour, 0, 23, "시작 시각"),
      closeHour: int(i.closeHour, 1, 24, "종료 시각"),
      closedWeekdays: [...new Set(Array.isArray(i.closedWeekdays) ? i.closedWeekdays : [])].map(d => int(d, 0, 6, "휴무 요일")).sort(),
      closedDates: [...new Set(Array.isArray(i.closedDates) ? i.closedDates : [])].sort(),
      maxPeople: int(i.maxPeople, 1, 100, "최대 인원"),
      bookingWindowDays: int(i.bookingWindowDays, 1, 365, "예약 가능 기간"),
      depositDeadlineMinutes: int(i.depositDeadlineMinutes, 1, 10080, "입금 기한"),
      bank: {
        bankName: text(i.bank?.bankName, 40, "은행명"), accountNumber: text(i.bank?.accountNumber, 40, "계좌번호"),
        accountHolder: text(i.bank?.accountHolder, 40, "예금주"),
      },
      access: {
        roomNumber: text(i.access?.roomNumber, 60, "방 번호"), doorPassword: text(i.access?.doorPassword, 60, "출입 비밀번호"),
        usageGuide: text(i.access?.usageGuide, 2000, "이용 방법"),
      },
      privacy: {
        operator: text(p.operator, 60, "운영자 이름"), officer: text(p.officer, 40, "개인정보 담당자"),
        contact: text(p.contact, 60, "문의 연락처"), retentionDays: p.retentionDays,
      },
    };
    if (!RETENTION.includes(p.retentionDays)) throw new BizError("개인정보 보관 기간을 확인해주세요.");
    if (s.closeHour <= s.openHour) throw new BizError("운영 종료 시각은 시작 시각보다 늦어야 해요.");
    if (s.closedDates.length > 366 || !s.closedDates.every(isDate)) throw new BizError("임시 휴무일을 확인해주세요.");
    await q("INSERT INTO meta (key, value) VALUES ('settings', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", JSON.stringify(s)).run();
    return s;
  }
  async function publicInfo() {
    const { bank, access, ...s } = await settings();   // 계좌와 출입 정보는 공개하지 않는다
    return { ...s, ready: bankReady({ bank }), privacyReady: privacyReady(s), today: kstParts(now()).date };
  }

  // ---------- 시간표
  const expireStatements = t => [
    q("DELETE FROM slots WHERE reservationId IN (SELECT id FROM reservations WHERE status = 'PENDING_PAYMENT' AND hold <= ?)", t),
    q("UPDATE reservations SET status = 'EXPIRED', closedAt = ? WHERE status = 'PENDING_PAYMENT' AND hold <= ?", t, t),
  ];
  async function expire() {
    const t = now();
    if (await one("SELECT 1 x FROM reservations WHERE status = 'PENDING_PAYMENT' AND hold <= ? LIMIT 1", t)) await db.batch(expireStatements(t));
  }
  function closedReason(s, date) {
    const t = kstParts(now()).date;
    if (date < t) return "지난 날짜예요.";
    if (date > addDays(t, s.bookingWindowDays)) return `오늘부터 ${s.bookingWindowDays}일 이내만 예약할 수 있어요.`;
    if (s.closedWeekdays.includes(wdOf(date))) return "정기 휴무일이에요.";
    if (s.closedDates.includes(date)) return "휴무일이에요.";
    return null;
  }
  function buildDay(s, date, taken) {
    const reason = closedReason(s, date), slots = [];
    for (let h = s.openHour; h < s.closeHour; h++) {
      const st = taken.get(`${date} ${h}`);
      slots.push({ hour: h, status: st === "CONFIRMED" ? "booked" : st ? "held" : reason ? "closed" : kstEpoch(date, h) <= now() ? "past" : "available" });
    }
    return { date, closed: !!reason, reason, slots };
  }
  /** 설정과 찬 시간을 한 번에 읽는다. 기한이 지난 임시 확보는 쓰기 없이 걸러서 본다 */
  async function calendar(a, b) {
    const [s, t] = await db.batch([qSettings(), q(`SELECT s.date, s.hour, r.status FROM slots s JOIN reservations r ON r.id = s.reservationId
      WHERE s.date BETWEEN ? AND ? AND NOT (r.status = 'PENDING_PAYMENT' AND r.hold <= ?)`, a, b, now())]);
    return { s: parseSettings(s.results[0]), taken: new Map(t.results.map(r => [`${r.date} ${r.hour}`, r.status])) };
  }
  async function day(date) {
    if (!isDate(date)) throw new BizError("날짜를 확인해주세요.");
    const { s, taken } = await calendar(date, date);
    return buildDay(s, date, taken);
  }
  async function month(m) {
    if (!isMonth(m)) throw new BizError("월을 확인해주세요.");
    const days = monthDays(m), { s, taken } = await calendar(days[0], days.at(-1)), t = kstParts(now()).date, out = {};
    for (const d of days) {
      if (d < t) out[d] = "past";
      else if (closedReason(s, d)) out[d] = "closed";
      else out[d] = buildDay(s, d, taken).slots.some(x => x.status === "available") ? "available" : "full";
    }
    return out;
  }

  // ---------- 예약
  const message = (head, r) => `[${head}] ${r.code} ${r.name} / ${dko(r.date)} ${hl(r.start)}~${hl(r.end)} / ${r.people}명 / ${won(r.amount)}`;

  // 휴대폰 알림 문구. 잠금 화면에 보일 수 있으므로 이름과 연락처는 넣지 않는다
  const alertOf = (title, r) => ({ title, body: `${dko(r.date)} ${hl(r.start)}~${hl(r.end)} · ${r.people}명 · ${won(r.amount)}`, tag: r.code });

  /** 예약을 만들고 { token, alert } 를 돌려준다 */
  async function create(i) {
    if (!i || typeof i !== "object") throw new BizError("예약 내용을 확인해주세요.");
    const s = await settings(), t = now();
    if (!bankReady(s)) throw new BizError("아직 예약을 받을 준비 중이에요.", "NOT_READY", 503);
    if (!isDate(i.date)) throw new BizError("날짜를 확인해주세요.");
    const closed = closedReason(s, i.date);
    if (closed) throw new BizError(closed);
    const { start, end } = i;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start >= end) throw new BizError("시간을 확인해주세요.");
    if (start < s.openHour || end > s.closeHour) throw new BizError("운영시간 안에서 선택해주세요.");
    if (kstEpoch(i.date, start) <= t) throw new BizError("이미 지난 시간은 예약할 수 없어요.");
    if (!Number.isInteger(i.people) || i.people < 1 || i.people > s.maxPeople) throw new BizError(`최대 ${s.maxPeople}명까지 이용할 수 있어요.`);
    const name = text(i.name, 30, "이름", true), purpose = text(i.purpose, 200, "사용 목적", true);
    const email = i.email === undefined ? "" : text(i.email, 254, "이메일");
    if (email && !validEmail(email)) throw new BizError("이메일 주소를 확인해주세요.");
    const phone = String(i.phone ?? "").replace(/\D/g, "");
    if (!validPhone(phone)) throw new BizError("연락처를 정확히 입력해주세요.");
    const amount = (end - start) * s.price;      // 금액은 항상 서버가 계산한다
    if (i.expected !== amount) throw new BizError("이용요금이 바뀌었어요. 금액을 다시 확인해주세요.", "PRICE_CHANGED", 409);

    const hold = Math.min(t + s.depositDeadlineMinutes * 60e3, kstEpoch(i.date, start));
    const hours = JSON.stringify(Array.from({ length: end - start }, (_, n) => start + n));
    for (let attempt = 1; ; attempt++) {
      const r = { token: randomToken(24), code: newCode(), date: i.date, start, end, name, people: i.people, amount };
      try {
        // 하나라도 실패하면 전부 취소된다. 예약이 한도에 걸려 안 들어가면 reservationId 가 비어 slots 에서 실패한다
        await db.batch([
          ...expireStatements(t),
          q(`INSERT INTO reservations (token, code, date, start, "end", name, phone, people, purpose, amount, status, hold, createdAt)
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_PAYMENT', ?, ?
             WHERE (SELECT COUNT(*) FROM reservations WHERE status = 'PENDING_PAYMENT' AND phone = ?) < ?`,
            r.token, r.code, r.date, start, end, name, phone, r.people, purpose, amount, hold, t, phone, PENDING_PER_PHONE),
          q("INSERT INTO slots (date, hour, reservationId) SELECT ?, value, (SELECT id FROM reservations WHERE token = ?) FROM json_each(?)", r.date, r.token, hours),
          q("INSERT INTO notifications (reservationId, msg, at) SELECT id, ?, ? FROM reservations WHERE token = ?", message("새 예약 신청", r), t, r.token),
          ...(email ? [q("INSERT INTO mails (rid, email) SELECT id, ? FROM reservations WHERE token = ?", email, r.token)] : []),
        ]);
        return { token: r.token, alert: alertOf("연습실 새 예약 신청", r) };
      } catch (e) {
        const m = String(e?.message);
        if (/UNIQUE constraint failed: slots/.test(m)) throw new BizError("방금 다른 분이 먼저 신청한 시간대가 포함되어 있어요. 다른 시간을 선택해주세요.", "SLOT_TAKEN", 409);
        if (/NOT NULL constraint failed: slots/.test(m)) throw new BizError(`입금 대기 중인 신청이 이미 ${PENDING_PER_PHONE}건 있어요. 먼저 입금을 마쳐주세요.`, "TOO_MANY_PENDING", 409);
        if (!/UNIQUE constraint failed: reservations/.test(m) || attempt === 3) throw e;   // 예약번호가 우연히 겹치면 다시 뽑는다
      }
    }
  }

  const WITH_MAIL = "SELECT * FROM reservations LEFT JOIN mails ON rid = id";
  async function byToken(token) {
    const r = typeof token === "string" ? await one(`${WITH_MAIL} WHERE token = ?`, token) : null;
    if (!r) throw new BizError("예약을 찾을 수 없어요.", "NOT_FOUND", 404);
    return r;
  }
  // 이용 안내 사진. 확정되고 이용이 끝나지 않은 예약의 손님과 관리자만 볼 수 있다
  const image = async () => (await one("SELECT data FROM files WHERE name = 'guide'"))?.data ?? null;
  async function setImage(data) {
    if (data === null) return q("DELETE FROM files WHERE name = 'guide'").run();
    if (typeof data !== "string" || data.length > IMAGE_MAX || !data.startsWith("/9j/") || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new BizError("사진을 확인해주세요. JPG 사진만 넣을 수 있어요.");
    return q("INSERT INTO files (name, data, at) VALUES ('guide', ?, ?) ON CONFLICT (name) DO UPDATE SET data = excluded.data, at = excluded.at", data, now()).run();
  }
  async function guestImage(token) {
    const r = await byToken(token);
    if (r.status !== "CONFIRMED" || kstEpoch(r.date, r.end) <= now()) throw new BizError("이용 안내를 볼 수 없는 예약이에요.", "NOT_FOUND", 404);
    return image();
  }
  async function view(token) {
    const [{ id, token: _t, rid, mailError, ...r }, s, pic] = await Promise.all([byToken(token), settings(), one("SELECT 1 x FROM files WHERE name = 'guide'")]);
    if (r.status === "PENDING_PAYMENT" && r.hold <= now()) { await expire(); r.status = "EXPIRED"; }
    const ended = kstEpoch(r.date, r.end) <= now();
    return {
      ...r, ended, now: now(),
      bank: ["PENDING_PAYMENT", "PAYMENT_REPORTED"].includes(r.status) ? s.bank : null,
      access: r.status === "CONFIRMED" && !ended ? { ...s.access, image: !!pic } : null,   // 출입 정보는 확정 + 이용 종료 전에만
    };
  }
  /** 입금 신고. { view, alert } 를 돌려주며, alert 는 처음 눌렀을 때만 있다 */
  async function report(token) {
    const r = await byToken(token), t = now(); let first = false;
    // 알림과 상태 변경을 묶어, 여러 번 눌러도 한 번만 처리한다
    if (r.status === "PENDING_PAYMENT" && r.hold > t) first = changes((await db.batch([
      q("INSERT INTO notifications (reservationId, msg, at) SELECT id, ?, ? FROM reservations WHERE id = ? AND status = 'PENDING_PAYMENT' AND hold > ?", message("입금했어요 · 확인 필요", r), t, r.id, t),
      q("UPDATE reservations SET status = 'PAYMENT_REPORTED', reportedAt = ? WHERE id = ? AND status = 'PENDING_PAYMENT' AND hold > ?", t, r.id, t),
    ]))[1]) > 0;
    const v = await view(token);
    if (v.status === "EXPIRED") throw new BizError("입금 기한이 지나 신청이 만료되었어요. 다시 예약해주세요.", "EXPIRED", 409);
    return { view: v, alert: first ? alertOf("연습실 계좌이체 확인하기", r) : null };
  }

  // ---------- 방문자 수
  const visit = first => db.batch([kstParts(now()).date, "total"].map(d => q(`INSERT INTO visits (date, people, firsts) VALUES (?, 1, ?)
    ON CONFLICT (date) DO UPDATE SET people = people + 1, firsts = firsts + excluded.firsts`, d, first ? 1 : 0)));
  const VISIT_DAYS = 14;
  function visitStats(rows, since) {
    const today = kstParts(now()).date, by = new Map(rows.map(r => [r.date, r])), total = by.get("total");
    const days = Array.from({ length: VISIT_DAYS }, (_, i) => addDays(today, i + 1 - VISIT_DAYS)).map(date => ({ date, people: by.get(date)?.people ?? (since && date >= since ? 0 : null) }));   // null = 세기 전
    return { since, days, today: days.at(-1).people ?? 0, week: days.slice(-7).reduce((n, d) => n + (d.people ?? 0), 0), total: total?.people ?? 0, firsts: total?.firsts ?? 0 };
  }

  // ---------- 관리자
  const ACTION = "('PENDING_PAYMENT','PAYMENT_REPORTED')";
  async function adminList({ tab = "ACTION", q: search = "" } = {}) {
    await expire();
    const where = [], args = [];
    if (tab === "ACTION") where.push(`status IN ${ACTION}`);
    else if (tab !== "ALL") { where.push("status = ?"); args.push(tab); }
    const word = search.trim().slice(0, 50), digits = word.replace(/\D/g, "");
    if (word) {
      const or = ["instr(name, ?) > 0", "instr(code, ?) > 0"];
      args.push(word, word.toUpperCase());
      if (digits && /^[\d\s-]+$/.test(word)) { or.push("instr(phone, ?) > 0"); args.push(digits); }
      where.push(`(${or.join(" OR ")})`);
    }
    // 무료 한도는 '읽은 행 수'로 세므로, 색인을 타는 순서로만 정렬하고 개수를 제한한다
    const count = (sql, ...a) => q(`SELECT COUNT(*) n FROM reservations WHERE ${sql}`, ...a);
    const [rows, reported, pending, today, noti, unread, set, visits, since] = await db.batch([
      q(`${WITH_MAIL} ${where.length ? "WHERE " + where.join(" AND ") : ""}
        ORDER BY ${tab === "ACTION" ? "status = 'PENDING_PAYMENT', " : ""}date DESC, start DESC LIMIT ${LIST_LIMIT}`, ...args),
      count("status = 'PAYMENT_REPORTED'"), count("status = 'PENDING_PAYMENT'"), count("status = 'CONFIRMED' AND date = ?", kstParts(now()).date),
      q("SELECT id, msg, at, read FROM notifications ORDER BY id DESC LIMIT 15"), q("SELECT COUNT(*) n FROM notifications WHERE read = 0"), qSettings(),
      q("SELECT date, people, firsts FROM visits WHERE date = 'total' OR date BETWEEN ? AND ?", addDays(kstParts(now()).date, 1 - VISIT_DAYS), kstParts(now()).date), q("SELECT date FROM visits WHERE date < 'total' ORDER BY date LIMIT 1"),
    ]);
    const n = r => r.results[0].n, s = parseSettings(set.results[0]);
    return {
      rows: rows.results, limited: rows.results.length === LIST_LIMIT,
      counts: { reported: n(reported), pending: n(pending), today: n(today) }, notifications: noti.results, unread: n(unread), visits: visitStats(visits.results, since.results[0]?.date ?? null),
      missing: [!bankReady(s) && "bank", !(s.access.roomNumber && s.access.doorPassword) && "access", !privacyReady(s) && "privacy"].filter(Boolean),
    };
  }
  async function confirm(id) {
    await expire();
    if (!changes(await q(`UPDATE reservations SET status = 'CONFIRMED', confirmedAt = ? WHERE id = ? AND status IN ${ACTION}`, now(), id).run()))
      throw new BizError("확정할 수 없는 상태예요. 목록을 새로 확인해주세요.", "STATE", 409);
  }
  async function cancel(id, reason = "") {
    const why = text(reason, 200, "취소 사유") || null;
    await expire();
    const [r] = await db.batch([
      q("UPDATE reservations SET status = 'CANCELLED', closedAt = ?, cancelReason = ? WHERE id = ? AND status IN ('PENDING_PAYMENT','PAYMENT_REPORTED','CONFIRMED')", now(), why, id),
      q("DELETE FROM slots WHERE reservationId = (SELECT id FROM reservations WHERE id = ? AND status = 'CANCELLED')", id),
    ]);
    if (!changes(r)) throw new BizError("취소할 수 없는 상태예요. 목록을 새로 확인해주세요.", "STATE", 409);
  }
  /** 확정된 예약의 메일 발송에 필요한 내용. 이메일이 없으면 null */
  async function mailJob(id) {
    const [r, s, f] = await db.batch([q(`${WITH_MAIL} WHERE id = ? AND status = 'CONFIRMED' AND email IS NOT NULL`, id), qSettings(), q("SELECT data FROM files WHERE name = 'guide'")]);
    return r.results[0] ? { row: r.results[0], settings: parseSettings(s.results[0]), image: f.results[0]?.data ?? null } : null;
  }
  const setMail = (id, state, error = null) => q("UPDATE mails SET mailState = ?, mailAt = ?, mailError = ? WHERE rid = ?", state, now(), error, id).run();
  const readAll = () => q("UPDATE notifications SET read = 1 WHERE read = 0").run();
  /** 백업용: 예약을 500건씩 차례로 */
  const exportRows = async after => (await q(`${WITH_MAIL} WHERE id > ? ORDER BY id LIMIT 500`, after).all()).results.map(({ token, ...r }) => r);

  /** 매일 실행: 보관 기간이 지난 이름·연락처·사용 목적을 지우고(날짜·금액은 남김) 오래된 로그인 기록을 정리한다 */
  async function cleanup() {
    const t = now(), { retentionDays: days } = (await settings()).privacy;
    await db.batch([q("DELETE FROM attempts WHERE at <= ?", t - 3600e3), q("DELETE FROM sessions WHERE expiresAt <= ?", t)]);
    if (!days) return 0;
    const before = addDays(kstParts(t).date, -days);
    const [, , r] = await db.batch([
      q("DELETE FROM mails WHERE rid IN (SELECT id FROM reservations WHERE date < ? AND phone <> '')", before),
      q("DELETE FROM notifications WHERE reservationId IN (SELECT id FROM reservations WHERE date < ? AND phone <> '')", before),
      q("UPDATE reservations SET name = '(삭제됨)', phone = '', purpose = '', cancelReason = NULL, token = 'deleted-' || lower(hex(randomblob(16))) WHERE date < ? AND phone <> ''", before),
    ]);
    return changes(r);
  }

  // ---------- 휴대폰 알림을 받을 기기
  const readVapid = async () => { const r = await one("SELECT value FROM meta WHERE key = 'vapid'"); return r ? JSON.parse(r.value) : null; };
  async function vapid() {   // 알림 서명 열쇠. 처음 쓸 때 한 번 만든다
    const k = await readVapid(); if (k) return k;
    await q("INSERT OR IGNORE INTO meta (key, value) VALUES ('vapid', ?)", JSON.stringify(await newVapid())).run();
    return readVapid();
  }
  const pushKey = async () => vapidPublic(await vapid());
  const devices = async () => (await q("SELECT endpoint, p256dh, auth FROM devices LIMIT ?", MAX_DEVICES).all()).results;
  async function addDevice(d) {
    if (!validSubscription(d)) throw new BizError("이 브라우저의 알림은 지원하지 않아요. 휴대폰의 크롬에서 다시 해주세요.");
    const [, r] = await db.batch([
      q("UPDATE devices SET p256dh = ?, auth = ? WHERE endpoint = ?", d.p256dh, d.auth, d.endpoint),
      q("INSERT OR IGNORE INTO devices (endpoint, p256dh, auth, createdAt) SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM devices) < ?", d.endpoint, d.p256dh, d.auth, now(), MAX_DEVICES),
    ]);
    if (!changes(r) && !await one("SELECT 1 x FROM devices WHERE endpoint = ?", d.endpoint)) throw new BizError(`알림은 기기 ${MAX_DEVICES}대까지 받을 수 있어요. 안 쓰는 기기에서 먼저 꺼주세요.`, "LIMIT", 409);
  }
  const removeDevice = endpoint => q("DELETE FROM devices WHERE endpoint = ?", String(endpoint ?? "")).run();

  // ---------- 시도 횟수 제한. 서버가 여러 곳에서 돌아도 맞도록 DB에서 센다
  const ipKey = async (kind, ip) => {
    const net = ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip;   // IPv6 는 한 사람이 여러 주소를 쓰므로 앞부분만
    return `${kind}:${await sha((await one("SELECT value FROM meta WHERE key = 'ipSalt'")).value + net)}`;
  };
  /** 한도 안이면 한 번 세고 true */
  async function hit(key, max, windowMs) {
    const t = now();
    return changes(await q("INSERT INTO attempts (key, at) SELECT ?, ? WHERE (SELECT COUNT(*) FROM attempts WHERE key = ? AND at > ?) < ?", key, t, key, t - windowMs, max).run()) > 0;
  }
  const clearHits = key => q("DELETE FROM attempts WHERE key = ?", key).run();

  // ---------- 관리자 로그인
  // 느린 비밀번호 계산(PBKDF2)은 브라우저가 하고, 서버는 그 결과를 한 번 더 해시해서 보관한다 (무료 요금제의 CPU 10ms 제한)
  const admin = async () => { const r = await one("SELECT value FROM meta WHERE key = 'admin'"); return r ? JSON.parse(r.value) : null; };
  const adminValue = async (salt, key) => {
    if (!isSalt(salt) || !isKey(key)) throw new BizError("비밀번호를 확인해주세요.");
    return JSON.stringify({ salt, hash: await sha(key) });
  };
  /** 관리자가 아직 없을 때만 만든다 */
  const createAdmin = async (salt, key) => changes(await q("INSERT OR IGNORE INTO meta (key, value) VALUES ('admin', ?)", await adminValue(salt, key)).run()) > 0;
  const changePassword = async (salt, key) => {
    await db.batch([q("UPDATE meta SET value = ? WHERE key = 'admin'", await adminValue(salt, key)), q("DELETE FROM sessions")]);   // 다른 기기는 로그아웃
  };
  const checkKey = async key => { const a = await admin(); return !!a && isKey(key) && await sha(key) === a.hash; };
  async function newSession() {
    const t = randomToken(32);
    await q("INSERT INTO sessions (hash, expiresAt) VALUES (?, ?)", await sha(t), now() + SESSION_MS).run();
    return { token: t, maxAge: SESSION_MS / 1000 };
  }
  const validSession = async t => !!t && !!await one("SELECT 1 x FROM sessions WHERE hash = ? AND expiresAt > ?", await sha(t), now());
  const endSession = async t => { if (t) await q("DELETE FROM sessions WHERE hash = ?", await sha(t)).run(); };
  const resetAdmin = () => db.batch([q("DELETE FROM meta WHERE key = 'admin'"), q("DELETE FROM sessions"), q("DELETE FROM devices")]);

  return {
    init, settings, saveSettings, publicInfo, day, month, create, view, report, adminList, confirm, cancel, mailJob, setMail, image, setImage, guestImage, visit, readAll, exportRows, cleanup,
    vapid, pushKey, devices, addDevice, removeDevice, ipKey, hit, clearHits, admin, createAdmin, changePassword, checkKey, newSession, validSession, endSession, resetAdmin,
  };
}
