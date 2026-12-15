// PC와 Railway에서 실행하는 시작점. (Cloudflare는 worker.mjs) 외부 패키지 없이 Node.js만으로 동작한다.
// 옵션: --port 3000  --data ./data  --open(브라우저 열기)  --reset-admin(관리자 비밀번호 초기화)
// 환경변수: PORT, HOST, DATA_DIR, SETUP_CODE(없으면 실행할 때 만들어 보여줌), TRUST_PROXY=1 (HTTPS 프록시 뒤에서만),
//           CLIENT_IP_HEADER (프록시가 손님 IP를 담아 주는 헤더, 기본 x-forwarded-for)
//           GMAIL_USER 와 MAIL_SCRIPT_URL + MAIL_SCRIPT_KEY 또는 GMAIL_APP_PASSWORD (확정 안내 메일을 보낼 때만)
import http from "node:http";
import tls from "node:tls";
import { Duplex } from "node:stream";
import { readFile, mkdir, readdir, unlink, access } from "node:fs/promises";
import { join, dirname, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { openD1 } from "./lib/d1-node.mjs";
import { createStore, randomToken } from "./lib/store.mjs";
import { handleApi, SECURITY } from "./lib/api.mjs";
import { mailerOf } from "./lib/mail.mjs";
import { kstParts, addDays } from "./public/shared.js";

const ROOT = dirname(fileURLToPath(import.meta.url));
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".jpg": "image/jpeg", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const STATIC = new Set(["/app.css", "/extra.css", "/app.js", "/admin.js", "/shared.js", "/sw.js", "/admin.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/badge.png", ...[1, 2, 3, 4].map(n => `/photos/room-0${n}.jpg`)]);

const openTls = (host, port) => new Promise((ok, no) => {
  const s = tls.connect({ host, port, servername: host }, () => { s.off("error", no); s.on("error", () => {}); ok({ ...Duplex.toWeb(s), close: () => s.destroy() }); }).once("error", no);
});

/** Node 요청을 웹 표준 Request/Response 로 바꿔 Workers와 같은 코드로 처리한다 */
export function createServer(store, { trustProxy = false, ipHeader = "x-forwarded-for", setupCode, hosting = null, mailer = null } = {}) {
  return http.createServer(async (req, res) => {
    try {
      const proto = trustProxy && req.headers["x-forwarded-proto"] === "https" ? "https" : "http";
      const url = new URL(req.url, `${proto}://${req.headers.host}`), path = url.pathname;
      if (path.startsWith("/api/")) {
        const ip = (trustProxy && req.headers[ipHeader]?.split(",").at(-1).trim()) || req.socket.remoteAddress || "unknown";
        const post = req.method === "POST";
        const headers = new Headers(Object.entries(req.headers).filter(([, v]) => typeof v === "string"));
        const r = await handleApi(new Request(url, { method: req.method, headers, ...(post && { body: req, duplex: "half" }) }), { store, ip, setupCode, hosting, mailer });
        res.writeHead(r.status, Object.fromEntries(r.headers));
        return res.end(Buffer.from(await r.arrayBuffer()));
      }
      const file = STATIC.has(path) ? path : path === "/admin" ? "/admin.html"
        : ["/", "/reserve", "/privacy"].includes(path) || /^\/r\/[\w-]{32}$/.test(path) ? "/index.html" : null;
      if (!file || !["GET", "HEAD"].includes(req.method)) { res.writeHead(404, { ...SECURITY, "Content-Type": "text/plain; charset=utf-8" }); return res.end("페이지를 찾을 수 없어요."); }
      const data = await readFile(join(ROOT, "public", file));
      res.writeHead(200, {
        ...SECURITY, "Content-Type": MIME[extname(file)], "Cache-Control": file.startsWith("/photos/") ? "public, max-age=86400" : "no-cache",
        ...((path === "/admin" || path.startsWith("/r/")) && { "X-Robots-Tag": "noindex, nofollow" }),
      });
      res.end(req.method === "HEAD" ? undefined : data);
    } catch (e) {
      console.error(new Date().toISOString(), e);
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
}

/** 하루 한 번 백업, 14일이 지난 것은 삭제. 관리자 비밀번호와 로그인 정보는 뺀다 */
async function backupDaily(db, dir) {
  const today = kstParts(Date.now()).date, folder = join(dir, "backup"), file = join(folder, `backup-${today}.db`);
  await mkdir(folder, { recursive: true });
  if (!await access(file).then(() => true, () => false)) {
    db.raw.prepare("VACUUM INTO ?").run(file);
    const copy = openD1(file);
    copy.raw.exec("PRAGMA journal_mode = DELETE; DELETE FROM meta WHERE key IN ('admin', 'vapid'); DELETE FROM devices; DELETE FROM sessions; DELETE FROM attempts; VACUUM;");
    copy.raw.close();
  }
  for (const f of await readdir(folder))
    if (/^backup-\d{4}-\d\d-\d\d\.db$/.test(f) && f.slice(7, 17) <= addDays(today, -14)) await unlink(join(folder, f));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = n => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };
  const flag = n => process.argv.includes(`--${n}`);
  const port = Number(arg("port") ?? process.env.PORT ?? 3000), host = process.env.HOST ?? "127.0.0.1";
  // Railway에서 디스크(볼륨) 없이 켜지면 재배포할 때 예약이 모두 사라지므로 아예 시작하지 않는다
  const railway = !!process.env.RAILWAY_ENVIRONMENT_ID, volume = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  if (railway && !volume) { console.error("볼륨이 연결되지 않아 시작하지 않습니다. Railway에서 이 서비스에 볼륨을 먼저 연결해주세요."); process.exit(1); }
  const dir = resolve(ROOT, arg("data") ?? volume ?? process.env.DATA_DIR ?? "data");
  await mkdir(dir, { recursive: true });
  const db = openD1(join(dir, "reservations.db")), store = createStore(db);
  await store.init();
  if (flag("reset-admin")) { await store.resetAdmin(); db.raw.close(); console.log("관리자 비밀번호를 초기화했습니다. 서버를 다시 시작해 새로 정해주세요."); process.exit(0); }

  const setupCode = process.env.SETUP_CODE || randomToken(12), needsSetup = !await store.admin();
  const server = createServer(store, {
    trustProxy: railway || process.env.TRUST_PROXY === "1", setupCode, mailer: mailerOf(process.env, openTls),
    ipHeader: process.env.CLIENT_IP_HEADER?.toLowerCase() ?? (railway ? "x-real-ip" : undefined),
    hosting: railway ? { name: "railway", region: process.env.RAILWAY_REPLICA_REGION ?? "" } : null,
  });
  server.on("error", e => {
    console.error(e.code === "EADDRINUSE" ? `\n  이미 실행 중입니다. 브라우저에서 http://localhost:${port} 를 열어주세요.\n` : e);
    process.exit(1);
  });
  server.listen(port, host, () => {
    const base = `http://localhost:${port}`, adminUrl = needsSetup ? `${base}/admin#setup=${setupCode}` : `${base}/admin`;
    console.log(`\n  연습실 예약이 실행 중입니다. (이 창을 닫으면 꺼집니다)\n\n  예약 사이트 : ${base}\n  관리자      : ${adminUrl}\n`);
    if (needsSetup) console.log(`  처음 실행이라 관리자 비밀번호를 정해야 합니다.\n  위 관리자 주소를 열거나 설정 코드를 입력하세요: ${setupCode}\n`);
    if (flag("open") && process.platform === "win32") spawn("cmd", ["/c", "start", "", adminUrl], { stdio: "ignore", detached: true }).unref();
  });
  const daily = async () => {
    try { await store.cleanup(); await backupDaily(db, dir); } catch (e) { console.error("백업·정리 실패:", e.message); }
  };
  daily(); setInterval(daily, 3600e3).unref();
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { server.close(); db.raw.close(); process.exit(0); });
}
