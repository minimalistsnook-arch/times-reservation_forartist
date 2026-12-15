// Cloudflare Workers 시작점. 화면 파일은 Cloudflare가 public 폴더에서 직접 보내고, /api 요청만 여기로 온다.
import { createStore } from "./lib/store.mjs";
import { handleApi } from "./lib/api.mjs";
import { mailerOf } from "./lib/mail.mjs";

const openTls = async (hostname, port) => (await import("cloudflare:sockets")).connect({ hostname, port }, { secureTransport: "on", allowHalfOpen: false });

const stores = new WeakMap();
const storeOf = db => { if (!stores.has(db)) stores.set(db, createStore(db)); return stores.get(db); };

export default {
  fetch(req, env, ctx) {
    if (!new URL(req.url).pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    return handleApi(req, {
      store: storeOf(env.DB), ip: req.headers.get("cf-connecting-ip") ?? "unknown", setupCode: env.SETUP_CODE, hosting: { name: "cloudflare" },
      mailer: mailerOf(env, openTls), defer: p => ctx.waitUntil(p),
    });
  },
  async scheduled(_event, env) {   // 하루 한 번 정리
    const store = storeOf(env.DB);
    await store.init(); await store.cleanup();
  },
};
