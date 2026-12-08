import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

// 예약 데이터는 서버의 SQLite 파일에 저장한다. (기본: ./data/reservations.db)
// 중복 예약 방지는 화면이 아니라 아래 스키마(PRIMARY KEY + 트리거)에서 보장한다.

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reservations (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  code                TEXT NOT NULL UNIQUE,          -- 사람이 읽는 예약번호
  token_hash          TEXT NOT NULL UNIQUE,          -- 조회 링크 토큰의 SHA-256 (토큰 원문은 저장하지 않음)
  name                TEXT NOT NULL,
  phone               TEXT NOT NULL,
  people              INTEGER NOT NULL CHECK (people >= 1),
  purpose             TEXT NOT NULL,
  date                TEXT NOT NULL,                 -- YYYY-MM-DD (한국 시간)
  start_hour          INTEGER NOT NULL CHECK (start_hour BETWEEN 0 AND 23),
  end_hour            INTEGER NOT NULL CHECK (end_hour BETWEEN 1 AND 24),
  hours               INTEGER NOT NULL,
  unit_price          INTEGER NOT NULL CHECK (unit_price >= 0),
  amount              INTEGER NOT NULL,
  payment_method      TEXT NOT NULL CHECK (payment_method IN ('BANK_TRANSFER', 'KAKAOPAY')),
  status              TEXT NOT NULL CHECK (status IN ('PENDING_PAYMENT', 'DEPOSIT_REPORTED', 'CONFIRMED', 'CANCELLED', 'EXPIRED')),
  hold_expires_at     INTEGER,                       -- epoch ms. 이 시각까지 '입금했어요'를 누르지 않으면 만료
  created_at          INTEGER NOT NULL,
  deposit_reported_at INTEGER,
  confirmed_at        INTEGER,
  cancelled_at        INTEGER,
  cancel_reason       TEXT,
  provider_tid        TEXT,                          -- 온라인 결제(카카오페이) 준비 단계에서 받은 거래 ID
  CHECK (end_hour > start_hour),
  CHECK (hours = end_hour - start_hour),
  CHECK (amount = hours * unit_price)
);
CREATE INDEX IF NOT EXISTS idx_reservations_date ON reservations(date);
CREATE INDEX IF NOT EXISTS idx_reservations_status ON reservations(status, hold_expires_at);

-- 1시간 = 1행. slot 이 PRIMARY KEY 이므로 같은 시간대를 두 예약이 동시에 가질 수 없다.
-- 여러 시간에 걸친 예약은 한 트랜잭션에서 모든 행을 넣고, 하나라도 충돌하면 전체를 롤백한다.
CREATE TABLE IF NOT EXISTS reservation_slots (
  slot           TEXT PRIMARY KEY,                   -- 'YYYY-MM-DD HH'
  reservation_id INTEGER NOT NULL REFERENCES reservations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_slots_reservation ON reservation_slots(reservation_id);

-- 진행 중(임시 확보/입금 확인 대기/확정)인 예약만 시간대를 점유할 수 있다.
CREATE TRIGGER IF NOT EXISTS trg_slots_only_active
BEFORE INSERT ON reservation_slots
WHEN (SELECT status FROM reservations WHERE id = NEW.reservation_id)
     NOT IN ('PENDING_PAYMENT', 'DEPOSIT_REPORTED', 'CONFIRMED')
BEGIN
  SELECT RAISE(ABORT, 'reservation is not active');
END;

-- 취소/만료되면 시간대를 즉시 반환한다.
CREATE TRIGGER IF NOT EXISTS trg_release_slots
AFTER UPDATE OF status ON reservations
WHEN NEW.status IN ('CANCELLED', 'EXPIRED')
BEGIN
  DELETE FROM reservation_slots WHERE reservation_id = NEW.id;
END;

-- 취소/만료된 예약은 되살릴 수 없다. (되살리면 다른 사람이 잡은 시간과 겹칠 수 있음)
CREATE TRIGGER IF NOT EXISTS trg_terminal_status
BEFORE UPDATE OF status ON reservations
WHEN OLD.status IN ('CANCELLED', 'EXPIRED') AND NEW.status <> OLD.status
BEGIN
  SELECT RAISE(ABORT, 'reservation already closed');
END;

-- 결제 결과 기록. (provider, provider_tx_id) UNIQUE 로 같은 결제 결과의 중복 처리를 막는다.
CREATE TABLE IF NOT EXISTS payments (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id),
  provider       TEXT NOT NULL,
  provider_tx_id TEXT NOT NULL,
  amount         INTEGER NOT NULL,
  result         TEXT NOT NULL,   -- APPROVED | FAILED | AMOUNT_MISMATCH | NEEDS_REFUND
  raw            TEXT,
  created_at     INTEGER NOT NULL,
  UNIQUE (provider, provider_tx_id)
);

-- 관리자 알림함. 카카오톡 발송을 연결하기 전에도 관리자 화면에서 바로 확인할 수 있다.
CREATE TABLE IF NOT EXISTS notifications (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  type           TEXT NOT NULL,   -- NEW_RESERVATION | DEPOSIT_REPORTED
  reservation_id INTEGER REFERENCES reservations(id),
  message        TEXT NOT NULL,
  created_at     INTEGER NOT NULL,
  read_at        INTEGER
);
`;

type GlobalWithDb = typeof globalThis & { __reservationDb?: Database.Database };

export function getDbPath(): string {
  return process.env.DATABASE_PATH || path.join(process.cwd(), "data", "reservations.db");
}

export function openDb(file = getDbPath()): Database.Database {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000"); // 여러 프로세스가 동시에 쓰면 잠금이 풀릴 때까지 대기
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  return db;
}

/** 프로세스당 하나의 연결을 재사용 (개발 서버 핫리로드 대비 globalThis에 보관) */
export function db(): Database.Database {
  const g = globalThis as GlobalWithDb;
  if (!g.__reservationDb) g.__reservationDb = openDb();
  return g.__reservationDb;
}
