// 별도 프로세스에서 같은 DB 파일에 동시에 예약을 시도한다.
import { openDb } from "../src/lib/db";
import { createReservation } from "../src/lib/reservations";
import { input } from "./helpers";

const [file, startAt, now, date, start, end] = process.argv.slice(2);
const conn = openDb(file);
const wait = Number(startAt) - Date.now();
setTimeout(() => {
  try {
    const { reservation } = createReservation(input(date, Number(start), Number(end)), conn, Number(now));
    process.stdout.write("\n" + JSON.stringify({ ok: true, id: reservation.id }));
  } catch (err) {
    process.stdout.write("\n" + JSON.stringify({ ok: false, code: (err as { code?: string }).code }));
  }
}, Math.max(0, wait));
