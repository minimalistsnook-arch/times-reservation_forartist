// Node 내장 SQLite를 Cloudflare D1과 같은 모양으로 감싼다 (PC·Railway 실행과 테스트용)
import { DatabaseSync } from "node:sqlite";

export function openD1(file) {
  const raw = new DatabaseSync(file);
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  const exec = ({ sql, args }) => {
    const st = raw.prepare(sql);
    if (st.columns().length) return { success: true, results: st.all(...args), meta: { changes: 0 } };
    return { success: true, results: [], meta: { changes: Number(st.run(...args).changes) } };
  };
  const statement = (sql, args = []) => ({
    sql, args,
    bind: (...a) => statement(sql, a),
    all: async () => exec({ sql, args }),
    run: async () => exec({ sql, args }),
    first: async () => exec({ sql, args }).results[0] ?? null,
  });
  return {
    prepare: sql => statement(sql),
    async batch(list) {   // D1과 같이 전부 성공하거나 전부 취소
      raw.exec("BEGIN IMMEDIATE");
      try { const out = list.map(exec); raw.exec("COMMIT"); return out; } catch (e) { raw.exec("ROLLBACK"); throw e; }
    },
    raw,
  };
}
