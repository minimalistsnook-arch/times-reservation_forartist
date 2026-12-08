import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../src/lib/db";
import { updateSettings } from "../src/lib/settings";

export function tempDbPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "practice-room-test-"));
  return path.join(dir, "test.db");
}

export function setupDb(file = tempDbPath()) {
  const conn = openDb(file);
  updateSettings(
    {
      openHour: 0,
      closeHour: 24,
      maxPeople: 6,
      depositDeadlineMinutes: 60,
      bankName: "테스트은행",
      bankAccount: "000-0000-0000",
      bankHolder: "테스트",
      entryRoom: "B101",
      entryPassword: "TEST-CODE",
      entryGuide: "테스트 안내",
    },
    conn,
  );
  return { conn, file };
}

export function input(date: string, startHour: number, endHour: number, extra: Record<string, unknown> = {}) {
  return {
    name: "홍길동",
    phone: "010-1234-5678",
    people: 2,
    purpose: "밴드 합주",
    date,
    startHour,
    endHour,
    paymentMethod: "BANK_TRANSFER",
    ...extra,
  };
}
