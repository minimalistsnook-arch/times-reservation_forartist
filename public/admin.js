// 관리자 화면
import { WD, hl, dko, dtko, won, esc, fmtPhone } from "./shared.js";

const ASTATUS = { PENDING_PAYMENT: "새 신청 · 입금 대기", PAYMENT_REPORTED: "입금 확인 대기", CONFIRMED: "확정", CANCELLED: "취소", EXPIRED: "기한 만료" };
const BADGE = { PENDING_PAYMENT: "warn", PAYMENT_REPORTED: "accent", CONFIRMED: "ok", CANCELLED: "bad", EXPIRED: "" };
const TABS = [["ACTION", "처리 필요"], ["PAYMENT_REPORTED", "입금 확인 대기"], ["PENDING_PAYMENT", "새 신청(입금 대기)"], ["CONFIRMED", "확정"], ["CANCELLED", "취소"], ["EXPIRED", "기한 만료"], ["ALL", "전체"]];
// 비밀번호는 서버로 보내지 않는다. 브라우저에서 느린 계산(PBKDF2)을 거친 값만 보낸다
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, "0")).join("");
const newSalt = () => hex(crypto.getRandomValues(new Uint8Array(16)));
async function derive(password, salt) {
  if (!crypto.subtle) throw new Error("보안 연결(https)로 접속해야 로그인할 수 있어요.");
  const enc = new TextEncoder(), key = await crypto.subtle.importKey("raw", enc.encode(password.normalize("NFC")), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: 600_000 }, key, 256));
}
/** 예약 목록을 엑셀에서 열리는 CSV로 */
function toCsv(rows) {
  const cell = v => { const s = String(v ?? ""); return `"${(/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };   // 엑셀 수식으로 실행되지 않게
  const when = ms => ms ? dtko(ms) : "";
  return "﻿" + [["예약번호", "상태", "날짜", "시작", "종료", "이름", "연락처", "이메일", "인원", "사용 목적", "금액", "신청", "입금했어요", "확정", "취소·만료", "취소 사유"],
    ...rows.map(r => [r.code, ASTATUS[r.status], r.date, hl(r.start), hl(r.end), r.name, r.phone && fmtPhone(r.phone), r.email, r.people, r.purpose, r.amount, when(r.createdAt), when(r.reportedAt), when(r.confirmedAt), when(r.closedAt), r.cancelReason])]
    .map(r => r.map(cell).join(",")).join("\r\n");
}
const app = document.getElementById("app"), $ = id => document.getElementById(id);
const st = { view: "login", needsSetup: false, tab: "ACTION", q: "", data: null, mode: {}, msg: null, settings: null, dates: [] };

async function api(path, body) {
  let res, data;
  try {
    res = await fetch(`/api/admin/${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
    data = await res.json();
  } catch { throw new Error("서버에 연결할 수 없어요. 서버가 켜져 있는지 확인해주세요."); }
  if (!res.ok) {
    if (data.code === "LOGIN") { st.view = "login"; st.msg = { kind: "warn", text: "로그인이 풀렸어요. 다시 로그인해주세요." }; render(); }
    throw Object.assign(new Error(data.error), { code: data.code });
  }
  return data;
}
const bad = e => ({ kind: "bad", text: e.message });
const alertBox = () => st.msg ? `<div class="alert ${st.msg.kind}" role="alert">${esc(st.msg.text)}</div>` : "";

// ---------------- 휴대폰 알림. 이 기기의 상태: on | off | denied | none(지원 안 함)
const push = { state: "none", reg: null, install: null };
const pushKeys = s => { const { endpoint, keys } = s.toJSON(); return { endpoint, ...keys }; };
const standalone = () => matchMedia("(display-mode: standalone)").matches;
async function initPush() {   // 로그인한 뒤에만 부른다
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) return;
  push.reg = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
  if (Notification.permission === "denied") { push.state = "denied"; return; }
  const sub = Notification.permission === "granted" ? await push.reg.pushManager.getSubscription() : null;
  if (sub) await api("push", pushKeys(sub));   // 서버 목록에서 빠졌으면 다시 넣는다
  push.state = sub ? "on" : "off";
}
async function pushOn() {
  const p = await Notification.requestPermission();
  if (p !== "granted") { push.state = p === "denied" ? "denied" : "off"; throw new Error("알림이 허용되지 않았어요. 크롬의 사이트 설정에서 알림을 허용해주세요."); }
  const { key } = await api("push"), raw = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
  try { await api("push", { ...pushKeys(sub), test: true }); } catch (e) { await sub.unsubscribe(); throw e; }
  push.state = "on";
}
async function pushOff() {
  const sub = await push.reg.pushManager.getSubscription();
  if (sub) { await api("push", { endpoint: sub.endpoint, on: false }); await sub.unsubscribe(); }
  push.state = "off";
}
const installBtn = () => push.install && !standalone() ? `<button type="button" class="btn btn-ghost btn-sm" data-act="install">홈 화면에 추가</button>` : "";
const pushBanner = () => push.state === "off" ? `<div class="alert info push-bar"><span>새 예약이 들어오면 이 기기로 알려드릴까요?</span><button type="button" class="btn btn-dark btn-sm" data-act="pushon">알림 켜기</button>${installBtn()}</div>`
  : installBtn() ? `<div class="alert info push-bar"><span>앱처럼 바로 열 수 있어요.</span>${installBtn()}</div>` : "";
const pushPanel = () => `<div class="panel"><h2>새 예약 알림 ${push.state === "on" ? `<span class="badge ok">이 기기에서 켜짐</span>` : ""}</h2>
  <p class="muted" style="margin-top:0">${{
    on: "손님이 예약을 신청하거나 ‘입금했어요’를 누르면 화면을 닫아 두어도 알려드려요.", off: "손님이 예약을 신청하거나 ‘입금했어요’를 누르면 이 기기로 알려드려요. 기기마다 따로 켜야 해요.",
    denied: "이 사이트의 알림이 차단되어 있어요. 크롬 주소창 왼쪽 아이콘 > 권한 > 알림에서 허용한 뒤 새로고침해주세요.", none: "이 브라우저는 알림을 지원하지 않아요. 안드로이드는 크롬에서, 아이폰은 홈 화면에 추가한 뒤 열어주세요.",
  }[push.state]}</p><div class="push-bar">${push.state === "on" ? `<button type="button" class="btn btn-ghost" data-act="pushtest">시험 알림 보내기</button><button type="button" class="btn btn-ghost" data-act="pushoff">알림 끄기</button>` : push.state === "off" ? `<button type="button" class="btn btn-dark" data-act="pushon">알림 켜기</button>` : ""}${installBtn()}</div></div>`;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); push.install = e; if (st.view === "list" && st.data && !Object.values(st.mode).some(Boolean) && document.activeElement?.id !== "q") render(); });
addEventListener("appinstalled", () => { push.install = null; if (st.view === "list" && st.data) render(); });
navigator.serviceWorker?.addEventListener("message", () => refresh());

const header = () => `<header class="admin-header"><div class="container"><strong style="font-size:15px">연습실 관리자</strong>
  <nav style="display:flex;gap:2px"><button data-view="list" class="${st.view === "list" ? "on" : ""}">예약</button><button data-view="settings" class="${st.view === "settings" ? "on" : ""}">설정</button><a href="/" target="_blank" rel="noopener">사이트</a><button data-act="logout">로그아웃</button></nav></div></header>`;

// ---------------- 로그인 · 최초 설정
const vLogin = () => `<div class="login"><form class="panel" id="${st.needsSetup ? "setup" : "login"}"><h2>${st.needsSetup ? "관리자 비밀번호 정하기" : "연습실 관리자"}</h2>${alertBox()}
  ${st.needsSetup ? `<div class="field"><label for="code">설정 코드</label><input id="code" class="input" autocomplete="off" required value="${esc(new URLSearchParams(location.hash.slice(1)).get("setup") ?? "")}"><p class="muted">Cloudflare에 넣은 SETUP_CODE 값이에요. PC에서 켰다면 검은 창에 나와요.</p></div>
  <div class="field"><label for="pw">새 비밀번호 (6자 이상)</label><input id="pw" class="input" type="password" autocomplete="new-password" minlength="6" required></div>
  <div class="field"><label for="pw2">새 비밀번호 확인</label><input id="pw2" class="input" type="password" autocomplete="new-password" required></div>`
  : `<div class="field"><label for="pw">비밀번호</label><input id="pw" class="input" type="password" autocomplete="current-password" required></div>`}
  <button class="btn btn-dark btn-block">${st.needsSetup ? "비밀번호 저장하고 시작" : "로그인"}</button></form></div>`;

// ---------------- 예약 목록
function mailLine(r) {
  if (!r.email) return "";
  const confirmed = r.status === "CONFIRMED", sent = r.mailState === "SENT", failed = r.mailState === "FAILED";
  return `<div class="meta mail-line"><span>${esc(r.email)}</span>${sent ? `<span class="badge ok">안내 메일 보냄 ${dtko(r.mailAt)}</span>` : failed ? `<span class="badge bad">안내 메일 실패</span>` : confirmed ? `<span class="badge warn">안내 메일 안 보냄</span>` : ""}
    ${confirmed ? `<button class="btn btn-ghost btn-sm" data-mail="${r.id}">${sent || failed ? "다시 보내기" : "메일 보내기"}</button>` : ""}</div>${failed && r.mailError ? `<div class="muted">${esc(r.mailError)}</div>` : ""}`;
}
const mailNote = (r, done) => ({
  sent: { kind: "ok", text: `${done}이용 안내 메일을 보냈어요.` }, failed: { kind: "warn", text: `${done}하지만 안내 메일은 보내지 못했어요. ${r.reason}` },
  off: { kind: "warn", text: `${done}메일 발송 설정이 없어 안내 메일은 보내지 않았어요.` }, none: { kind: "ok", text: `${done}고객 조회 화면에 출입 안내가 표시돼요.` },
}[r.mail]);
function row(r) {
  const active = ["PENDING_PAYMENT", "PAYMENT_REPORTED"].includes(r.status), mode = st.mode[r.id];
  const acts = mode === "confirm" ? `<div class="row"><button class="btn btn-ghost btn-sm" data-mode="${r.id}:">닫기</button><button class="btn btn-ok btn-sm" data-confirm="${r.id}">${won(r.amount)} 입금 확인 · 확정</button></div>`
    : mode === "cancel" ? `<div class="reason"><input id="why-${r.id}" aria-label="취소 사유" placeholder="취소 사유 (고객에게 표시)" maxlength="200"><button class="btn btn-ghost btn-sm" data-mode="${r.id}:">닫기</button><button class="btn btn-bad btn-sm" data-cancel="${r.id}">취소 확정</button></div>${r.status === "PENDING_PAYMENT" ? "" : `<div class="muted">환불은 계좌로 직접 해주세요.</div>`}`
    : `<div class="row">${active ? `<button class="btn btn-ok btn-sm" data-mode="${r.id}:confirm">예약 확정</button>` : ""}${active || r.status === "CONFIRMED" ? `<button class="btn btn-bad btn-sm" data-mode="${r.id}:cancel">취소</button>` : ""}</div>`;
  return `<div class="res ${r.status === "PAYMENT_REPORTED" ? "reported" : ""}"><div class="when"><b>${dko(r.date)}</b><span>${hl(r.start)} ~ ${hl(r.end)} (${r.end - r.start}시간)</span><div style="margin-top:6px"><span class="badge ${BADGE[r.status]}">${ASTATUS[r.status]}</span></div></div>
    <div class="who"><div class="name">${esc(r.name)} <span class="muted">· ${r.code}</span></div><div class="meta">${r.phone ? `<a href="tel:${r.phone}">${fmtPhone(r.phone)}</a>` : "연락처 삭제됨"} · ${r.people}명 · ${won(r.amount)} · 계좌이체</div><div class="purpose">목적: ${esc(r.purpose)}</div>${mailLine(r)}
    <div class="muted">신청 ${dtko(r.createdAt)}${r.status === "PENDING_PAYMENT" ? ` · 입금 기한 ${dtko(r.hold)}` : ""}${r.reportedAt ? ` · 입금했어요 ${dtko(r.reportedAt)}` : ""}${r.cancelReason ? ` · 취소 사유: ${esc(r.cancelReason)}` : ""}</div></div>
    <div class="acts">${acts}<a class="btn btn-ghost btn-sm" href="/r/${r.token}" target="_blank" rel="noopener">고객 조회 화면 보기</a></div></div>`;
}
function visitPanel(v) {
  const n = x => x.toLocaleString("ko-KR"), [, m, d] = (v.since ?? "").split("-").map(Number);
  return `<section class="panel visits"><h2>방문자</h2><dl><div><dt>오늘</dt><dd>${n(v.today)}명</dd></div><div><dt>최근 7일</dt><dd>${n(v.week)}명</dd></div><div><dt>전체 누적</dt><dd>${n(v.total)}명</dd></div></dl>
    <ol>${v.days.map((x, i) => { const [, a, b] = x.date.split("-").map(Number); return `<li class="${i === v.days.length - 1 ? "today" : ""}"><span>${a}/${b} ${WD[new Date(x.date).getUTCDay()]}</span><b>${x.people === null ? "–" : n(x.people)}</b></li>`; }).join("")}</ol>
    <p class="muted">${v.since ? `${m}월 ${d}일부터 센 숫자예요. 누적 중 처음 온 사람은 ${n(v.firsts)}명이에요.` : "아직 방문자가 없어요. 지금부터 세기 시작해요."} 같은 사람이 하루에 여러 번 와도 1명으로 세고, 관리자로 로그인한 기기는 빼요.</p></section>`;
}
function listBody() {
  const { rows, counts: c, notifications: n, unread, missing, limited, visits } = st.data;
  const warn = missing.includes("bank") ? "입금 계좌가 비어 있어 아직 예약을 받을 수 없어요. 설정에서 계좌를 입력해주세요."
    : missing.includes("access") ? "방 번호나 출입 비밀번호가 비어 있어요. 확정된 고객에게 보이니 설정에서 입력해주세요."
    : missing.includes("privacy") ? "개인정보 안내가 비어 있어요. 손님에게 공개하기 전에 설정에서 입력해주세요." : "";
  return `${warn ? `<div class="alert warn" style="margin-top:18px">${warn} <button class="btn btn-ghost btn-sm" data-view="settings">설정 열기</button></div>` : ""}${pushBanner()}
    <div class="stat-cards"><button class="stat ${c.reported ? "hot" : ""}" data-tab="PAYMENT_REPORTED"><div class="k">입금 확인 대기</div><div class="v">${c.reported}</div></button>
      <button class="stat" data-tab="PENDING_PAYMENT"><div class="k">새 신청 · 입금 대기</div><div class="v">${c.pending}</div></button>
      <button class="stat" data-tab="CONFIRMED"><div class="k">오늘 확정 예약</div><div class="v">${c.today}</div></button></div>
    ${visitPanel(visits)}
    ${n.length ? `<div class="noti"><div style="display:flex;justify-content:space-between;align-items:center"><b>알림 ${unread ? `<span class="badge accent">새 알림 ${unread}</span>` : ""}</b>${unread ? `<button class="btn btn-ghost btn-sm" data-act="readall">모두 읽음</button>` : ""}</div>
      <ul>${n.map(x => `<li class="${x.read ? "" : "unread"}"><time>${dtko(x.at)}</time>${esc(x.msg)}</li>`).join("")}</ul></div>` : ""}
    ${alertBox()}
    <div class="tabs">${TABS.map(([k, l]) => `<button class="tab ${st.tab === k ? "on" : ""}" data-tab="${k}">${l}</button>`).join("")}</div>
    <div class="filters"><input class="input" id="q" aria-label="예약 검색" placeholder="이름·연락처·예약번호" value="${esc(st.q)}" style="min-width:180px"></div>
    <div class="res-list">${rows.length ? rows.map(row).join("") : `<div class="panel muted">해당하는 예약이 없어요.</div>`}</div>
    ${limited ? `<p class="muted">200건까지만 보여요. 검색으로 좁혀주세요.</p>` : ""}`;
}
const vList = () => `${header()}<div class="container" style="padding-bottom:60px">${st.data ? listBody() : ""}</div>`;
async function loadList() {
  const { tab, q } = st, d = await api(`list?tab=${tab}&q=${encodeURIComponent(q)}`);
  if (tab === st.tab && q === st.q) st.data = d;
}

// ---------------- 설정
/** 사진을 메일에 넣기 좋은 크기의 JPG로 줄인다 */
async function shrink(file) {
  const pic = await createImageBitmap(file).catch(() => { throw new Error("사진 파일을 열 수 없어요. JPG나 PNG 사진으로 다시 해주세요."); });
  for (const [side, quality] of [[1600, .85], [1600, .7], [1280, .7], [1000, .6]]) {
    const k = Math.min(1, side / Math.max(pic.width, pic.height)), c = Object.assign(document.createElement("canvas"), { width: Math.round(pic.width * k), height: Math.round(pic.height * k) }), x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(pic, 0, 0, c.width, c.height);
    const data = c.toDataURL("image/jpeg", quality).split(",")[1];
    if (data.length <= 600_000) return data;
  }
  throw new Error("사진이 너무 커요. 더 작은 사진으로 해주세요.");
}
const imagePanel = () => `<div class="panel" id="image-panel"><h2>이용 안내 사진 <span class="badge">확정된 고객에게만 표시</span></h2><p class="muted" style="margin-top:0">확정된 예약의 조회 화면과 확정 메일에 함께 들어가요. 고르면 바로 저장돼요.</p>
  ${st.image ? `<img class="guide-img" src="data:image/jpeg;base64,${st.image}" alt="현재 이용 안내 사진" style="margin:0 0 12px">` : ""}<div class="push-bar"><label class="btn btn-ghost" style="cursor:pointer">${st.image ? "사진 바꾸기" : "사진 고르기"}<input type="file" id="s-image" accept="image/*" style="position:absolute;width:1px;height:1px;opacity:0"></label>${st.image ? `<button type="button" class="btn btn-bad" data-act="imagedel">사진 지우기</button>` : ""}</div></div>`;
async function saveImage(get) {
  let kind = "ok", text;
  try { const data = await get(); await api("image", { data }); st.image = data; text = data ? "사진을 저장했어요." : "사진을 지웠어요."; } catch (e) { if (e.code === "LOGIN") return; kind = "bad"; text = e.message; }
  const box = document.getElementById("image-panel"); if (!box) return;
  box.outerHTML = imagePanel(); document.getElementById("image-panel").insertAdjacentHTML("beforeend", `<div class="alert ${kind}" role="alert" style="margin:12px 0 0">${esc(text)}</div>`);
}
const mailPanel = () => `<div class="panel"><h2>확정 안내 메일 ${st.mailFrom ? `<span class="badge ok">켜짐</span>` : ""}</h2><p class="muted" style="margin-top:0">${st.mailFrom
  ? `예약을 확정하면 이메일을 적은 손님에게 예약 내용과 함께 ‘이용 방법’에 적은 글과 안내 사진을 그대로 보내요.<br>보내는 주소: ${esc(st.mailFrom)}`
  : "아직 꺼져 있어요. 지메일 연결을 마치면 켜지고, 예약 화면에 이메일 칸이 생겨요."}</p>${st.mailFrom ? `<button type="button" class="btn btn-ghost" data-act="mailtest">나에게 시험 메일 보내기</button>` : ""}</div>`;
const dateTags = () => st.dates.map(d => `<span>${dko(d)}<button type="button" data-deldate="${d}" aria-label="${d} 삭제">×</button></span>`).join("") || `<span class="muted" style="background:none;color:var(--ink-3);padding:0">없음</span>`;
function vSettings() {
  const S = st.settings, hs = Array.from({ length: 25 }, (_, i) => i);
  const opt = (list, cur) => list.map(h => `<option value="${h}" ${h === cur ? "selected" : ""}>${hl(h)}</option>`).join("");
  const num = (id, label, v, min, max) => `<div class="field"><label for="${id}">${label}</label><input id="${id}" class="input" type="number" required min="${min}" max="${max}" value="${v}"></div>`;
  const txt = (id, label, v, ph = "") => `<div class="field"><label for="${id}">${label}</label><input id="${id}" class="input" maxlength="40" autocomplete="off" placeholder="${ph}" value="${esc(v)}"></div>`;
  return `${header()}<div class="container" style="padding-bottom:60px"><div style="max-width:760px;margin:20px auto 0">${alertBox()}<form id="settings">
    <div class="panel"><h2>운영시간 · 휴무일</h2><div class="row2">
      <div class="field"><label for="s-open">시작 시각</label><select id="s-open" class="select">${opt(hs.slice(0, 24), S.openHour)}</select></div>
      <div class="field"><label for="s-close">종료 시각 (마지막 이용 끝)</label><select id="s-close" class="select">${opt(hs.slice(1), S.closeHour)}</select></div></div>
      <div class="field"><label>정기 휴무 요일</label><div class="weekday-picks">${WD.map((w, i) => `<label class="${S.closedWeekdays.includes(i) ? "on" : ""}"><input type="checkbox" data-wd="${i}" ${S.closedWeekdays.includes(i) ? "checked" : ""}>${w}</label>`).join("")}</div></div>
      <div class="field"><label for="s-cd">임시 휴무일</label><div style="display:flex;gap:8px"><input id="s-cd" class="input" type="date" style="max-width:220px"><button type="button" class="btn btn-ghost" data-act="adddate">추가</button></div>
        <div class="date-tags" id="dates">${dateTags()}</div></div>
      <p class="muted" style="margin:0">휴무로 바꿔도 이미 받은 예약은 취소되지 않아요.</p></div>
    <div class="panel"><h2>요금 · 예약 규칙</h2><div class="row2">${num("s-price", "1시간 요금 (원)", S.price, 0, 10000000)}${num("s-mp", "예약 가능 최대 인원", S.maxPeople, 1, 100)}
      ${num("s-dl", "계좌이체 입금 기한 (분)", S.depositDeadlineMinutes, 1, 10080)}${num("s-bw", "예약 가능 기간 (며칠 뒤까지)", S.bookingWindowDays, 1, 365)}</div>
      <p class="muted" style="margin:0">입금 기한이 지나도록 ‘입금했어요’를 누르지 않은 신청은 자동으로 만료되고 시간이 다시 열려요. 요금을 바꿔도 이미 받은 예약 금액은 그대로예요.</p></div>
    <div class="panel"><h2>입금 계좌</h2><div class="row2">${txt("s-bn", "은행명", S.bank.bankName)}${txt("s-ah", "예금주", S.bank.accountHolder)}</div>${txt("s-an", "계좌번호", S.bank.accountNumber)}
      <p class="muted" style="margin:0">세 칸을 모두 채워야 예약을 받을 수 있어요. 예약을 신청한 고객에게만 보여요.</p></div>
    <div class="panel"><h2>출입 안내 <span class="badge">확정된 고객에게만 표시</span></h2><div class="row2">${txt("s-rn", "방 번호", S.access.roomNumber)}
      <div class="field"><label for="s-dp">출입 비밀번호</label><div style="display:flex;gap:6px"><input id="s-dp" class="input" type="password" maxlength="60" autocomplete="off" value="${esc(S.access.doorPassword)}"><button type="button" class="btn btn-ghost" data-act="showpw">보기</button></div></div></div>
      <div class="field"><label for="s-ug">이용 방법</label><textarea id="s-ug" class="textarea" rows="12" maxlength="2000">${esc(S.access.usageGuide)}</textarea></div></div>
    <div class="panel"><h2>개인정보 안내</h2><div class="row2">${txt("s-po", "운영자 이름 (상호)", S.privacy.operator)}${txt("s-pf", "개인정보 담당자", S.privacy.officer)}
      ${txt("s-pc", "문의 연락처", S.privacy.contact)}<div class="field"><label for="s-pr">이름·연락처 보관 기간 (이용일부터)</label><select id="s-pr" class="select">${[[0, "자동으로 지우지 않음"], [90, "3개월 (90일)"], [180, "6개월 (180일)"], [365, "1년"], [1825, "5년"]].map(([v, l]) => `<option value="${v}" ${v === S.privacy.retentionDays ? "selected" : ""}>${l}</option>`).join("")}</select></div></div>
      <p class="muted" style="margin:0">세 칸을 채우면 사이트 아래에 ‘개인정보 처리방침’이 공개돼요. 기간이 지난 이름·연락처·사용 목적은 자동으로 지워지고 되돌릴 수 없어요. 날짜와 금액은 남아요.</p></div>
    <div style="display:flex;justify-content:flex-end;margin-bottom:24px"><button class="btn btn-dark">설정 저장</button></div></form>
    ${imagePanel()}${pushPanel()}${mailPanel()}
    <div class="panel"><h2>예약 내려받기</h2><p class="muted" style="margin-top:0">모든 예약을 엑셀에서 열 수 있는 파일(CSV)로 저장해요. 손님 연락처가 들어 있으니 안전한 곳에 보관하세요.</p><button type="button" class="btn btn-ghost" data-act="export">예약 파일 받기</button></div>
    <form class="panel" id="password"><h2>관리자 비밀번호 바꾸기</h2><div class="row2"><div class="field"><label for="p-cur">현재 비밀번호</label><input id="p-cur" class="input" type="password" autocomplete="current-password" required></div>
      <div class="field"><label for="p-new">새 비밀번호 (6자 이상)</label><input id="p-new" class="input" type="password" autocomplete="new-password" minlength="6" required></div></div><button class="btn btn-ghost">비밀번호 바꾸기</button></form></div></div>`;
}

// ---------------- 동작
const render = () => { app.innerHTML = { login: vLogin, list: vList, settings: vSettings }[st.view](); };
async function open(view) {
  try { localStorage.setItem("staff", "1"); } catch { /* 저장을 막아 둔 브라우저 */ }   // 이 기기는 방문자로 세지 않는다
  if (view === "settings") { [st.settings, { from: st.mailFrom }, { data: st.image }] = await Promise.all([api("settings"), api("mail"), api("image")]); st.dates = [...st.settings.closedDates]; }
  else { st.mode = {}; await loadList(); }
  st.view = view; render(); window.scrollTo(0, 0);
}
async function change(fn, ok) {   // 처리 후 목록 갱신. 실패해도 최신 상태를 다시 보여준다
  st.msg = null;
  try { const r = await fn(); st.msg = r?.kind ? r : ok ? { kind: "ok", text: ok } : null; } catch (e) { if (e.code === "LOGIN") return; st.msg = bad(e); }
  st.mode = {}; await loadList(); render();
}
const guard = fn => async e => { try { await fn(e); } catch (x) { if (x.code !== "LOGIN") { st.msg = bad(x); render(); } } };

document.addEventListener("click", guard(async e => {
  const t = e.target.closest("button"); if (!t) return;
  const d = t.dataset;
  if (d.view) { st.msg = null; return open(d.view); }
  if (d.tab) { st.tab = d.tab; st.msg = null; st.mode = {}; await loadList(); return render(); }
  if (d.mode) { const [id, m] = d.mode.split(":"); st.mode[id] = m; render(); return $(`why-${id}`)?.focus(); }
  if (d.confirm) { t.disabled = true; return change(async () => mailNote(await api(`reservations/${d.confirm}/confirm`, {}), "예약을 확정했어요. ")); }
  if (d.mail) { t.disabled = true; return change(async () => mailNote(await api(`reservations/${d.mail}/mail`, {}), "")); }
  if (d.cancel) { t.disabled = true; const reason = $(`why-${d.cancel}`).value; return change(() => api(`reservations/${d.cancel}/cancel`, { reason }), "예약을 취소했어요. 시간이 다시 열렸어요."); }
  if (d.deldate) { st.dates = st.dates.filter(x => x !== d.deldate); $("dates").innerHTML = dateTags(); }
  if (d.act === "adddate") { const v = $("s-cd").value; if (v && !st.dates.includes(v)) { st.dates = [...st.dates, v].sort(); $("dates").innerHTML = dateTags(); } }
  if (d.act === "showpw") { const i = $("s-dp"), show = i.type === "password"; i.type = show ? "text" : "password"; t.textContent = show ? "숨기기" : "보기"; }
  if (d.act === "export") {
    t.disabled = true;
    try {
      const rows = [];
      for (let page = [{ id: 0 }]; page.length;) { page = await api(`export?after=${page.at(-1).id}`); rows.push(...page); }
      const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: "text/csv" }));
      Object.assign(document.createElement("a"), { href: url, download: `연습실-예약-${new Date().toLocaleDateString("sv")}.csv` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10e3);
    } finally { t.disabled = false; }
    return;
  }
  if (d.act === "imagedel") { t.disabled = true; return saveImage(async () => null); }
  if (d.act === "mailtest") {
    const box = t.closest(".panel"), note = (kind, text) => { box.querySelector(".alert")?.remove(); box.insertAdjacentHTML("beforeend", `<div class="alert ${kind}" role="alert" style="margin:12px 0 0">${esc(text)}</div>`); };
    t.disabled = true;
    try { await api("mail", {}); note("ok", `${st.mailFrom} 으로 시험 메일을 보냈어요. 받은편지함을 확인해주세요.`); } catch (e) { if (e.code !== "LOGIN") note("bad", e.message); }
    t.disabled = false; return;
  }
  if (d.act === "install") { const p = push.install; push.install = null; await p.prompt(); return; }
  if (["pushon", "pushoff", "pushtest"].includes(d.act)) {
    const note = (kind, text) => {   // 입력 중인 설정을 지우지 않도록 알림 칸만 바꾼다
      const box = t.closest(".panel, .alert"), list = box.classList.contains("alert");
      document.querySelector(".push-note")?.remove();
      box.outerHTML = `<div class="alert push-note ${kind}" role="alert">${esc(text)}</div>${list ? pushBanner() : pushPanel()}`;
    };
    t.disabled = true;
    try {
      if (d.act === "pushoff") { await pushOff(); note("ok", "이 기기의 알림을 껐어요."); }
      else { await pushOn(); note("ok", "알림을 켰어요. 방금 보낸 시험 알림이 휴대폰에 떴는지 확인해주세요."); }
    } catch (e) { if (e.code !== "LOGIN") note("bad", e.message); }
    return;
  }
  if (d.act === "readall") return change(() => api("read", {}));
  if (d.act === "logout") { await api("logout", {}); st.view = "login"; st.data = st.settings = st.msg = null; render(); }
}));
document.addEventListener("change", e => { const t = e.target; if (t.id === "s-image" && t.files[0]) { const f = t.files[0]; t.disabled = true; saveImage(() => shrink(f)); } if (t.dataset.wd) t.parentElement.classList.toggle("on", t.checked); });
let timer;
document.addEventListener("input", e => {
  if (e.target.id !== "q") return;
  clearTimeout(timer);
  timer = setTimeout(guard(async () => {
    st.q = $("q")?.value ?? st.q; await loadList();
    const cur = $("q"); if (!cur || cur.value !== st.q) return;   // 그 사이 더 입력했으면 다음 차례에 갱신
    const pos = cur.selectionStart; render(); $("q").focus(); $("q").setSelectionRange(pos, pos);
  }), 350);
});
document.addEventListener("submit", async e => {
  e.preventDefault();
  const form = e.target, v = id => $(id).value, n = id => Number(v(id)), btn = form.querySelector("button:not([type=button])");
  btn.disabled = true;
  try {
    if (form.id === "login" || form.id === "setup") {
      if (form.id === "setup" && v("pw") !== v("pw2")) throw new Error("두 비밀번호가 서로 달라요.");
      if (form.id === "setup") { const salt = newSalt(); await api("setup", { code: v("code").trim(), salt, key: await derive(v("pw"), salt) }); st.salt = salt; }
      else {
        st.salt = (await api("me")).salt;   // 다른 기기에서 비밀번호를 바꿨을 수 있으므로 매번 새로 받는다
        await api("login", { key: await derive(v("pw"), st.salt) });
      }
      history.replaceState(null, "", "/admin"); st.needsSetup = false; st.msg = null;
      await initPush().catch(() => {});
      return await open("list");
    }
    if (form.id === "settings") {
      st.settings = await api("settings", {
        price: n("s-price"), openHour: n("s-open"), closeHour: n("s-close"), maxPeople: n("s-mp"), depositDeadlineMinutes: n("s-dl"), bookingWindowDays: n("s-bw"),
        closedWeekdays: [...form.querySelectorAll("[data-wd]:checked")].map(x => Number(x.dataset.wd)), closedDates: st.dates,
        bank: { bankName: v("s-bn"), accountNumber: v("s-an"), accountHolder: v("s-ah") }, access: { roomNumber: v("s-rn"), doorPassword: v("s-dp"), usageGuide: v("s-ug") },
        privacy: { operator: v("s-po"), officer: v("s-pf"), contact: v("s-pc"), retentionDays: n("s-pr") },
      });
      st.msg = { kind: "ok", text: "저장했어요. 새 신청부터 바로 적용돼요." };
    }
    if (form.id === "password") {
      const old = (await api("me")).salt, salt = newSalt(), [current, key] = await Promise.all([derive(v("p-cur"), old), derive(v("p-new"), salt)]);
      await api("password", { current, salt, key }); st.msg = { kind: "ok", text: "비밀번호를 바꿨어요. 다른 기기는 로그아웃됐어요." }; }
    render(); window.scrollTo(0, 0);
  } catch (x) {
    if (x.code === "LOGIN" && st.view === "login" && !form.isConnected) return;
    btn.disabled = false;   // 입력한 내용은 지우지 않고 안내만 보여준다
    form.parentElement.querySelectorAll(".alert.bad").forEach(a => a.remove());
    const box = Object.assign(document.createElement("div"), { className: "alert bad", textContent: x.message }); box.setAttribute("role", "alert");
    form.prepend(box); box.scrollIntoView({ block: "center" });
  }
});
// 30초마다 새 신청 확인. 입력하거나 확정·취소하는 중에는 화면을 바꾸지 않는다.
// 무료 한도를 아끼려고 읽는 양이 적은 '처리 필요' 탭에서만 자동으로 확인한다
async function refresh() {
  const busy = () => st.view !== "list" || st.tab !== "ACTION" || st.q || document.hidden || Object.values(st.mode).some(Boolean) || document.activeElement?.id === "q";
  if (busy()) return;
  try { await loadList(); if (!busy()) render(); } catch { /* 다음 차례에 다시 시도 */ }
}
setInterval(refresh, 30e3);

guard(async () => {
  const me = await api("me"); st.needsSetup = me.needsSetup;
  if (me.authed) { await initPush().catch(() => {}); await open("list"); } else render();
})();
