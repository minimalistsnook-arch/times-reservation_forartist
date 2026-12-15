// 고객 화면
import { KAKAO, WD, pad, wdOf, addDays, monthDays, shiftMonth, hl, dko, dtko, won, esc, fmtPhone, validPhone, validEmail } from "./shared.js";

const PHOTOS = [
  { src: "/photos/room-01.jpg", alt: "출입문과 창문 쪽에서 본 연습실 전경", caption: "입구 쪽 전경" },
  { src: "/photos/room-02.jpg", alt: "방음문과 블라인드가 있는 벽면", caption: "방음문 · 창문" },
  { src: "/photos/room-03.jpg", alt: "조명 두 개가 달린 안쪽 벽면", caption: "안쪽 벽면" },
  { src: "/photos/room-04.jpg", alt: "연습실 안쪽 깊이가 보이는 사진", caption: "공간 깊이" },
];
const STATUS = { PENDING_PAYMENT: "입금 대기 (임시 확보)", PAYMENT_REPORTED: "관리자 입금 확인 대기", CONFIRMED: "예약 확정", CANCELLED: "예약 취소", EXPIRED: "입금 기한 만료" };
const BADGE = { PENDING_PAYMENT: "warn", PAYMENT_REPORTED: "accent", CONFIRMED: "ok", CANCELLED: "bad", EXPIRED: "" };
const SLOT = { available: "예약 가능", held: "임시 확보 중", booked: "예약 마감", past: "지난 시간", closed: "휴무" };
const PURPOSES = ["보컬 연습", "악기 연습", "댄스", "녹음·촬영", "스터디"];

async function api(path, body) {
  let res, data;
  try {
    res = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
    data = await res.json();
  } catch { throw Object.assign(new Error("연결이 원활하지 않아요. 잠시 후 다시 시도해주세요."), { code: "NETWORK" }); }
  if (!res.ok) throw Object.assign(new Error(data.error), { code: data.code });
  return data;
}

const app = document.getElementById("app");
const emptyForm = () => ({ name: "", people: 1, phone: "", email: "", purpose: "" });
let S = null;   // 공개 설정
const st = { month: null, days: null, date: null, day: null, sel: null, step: "pick", msg: null, form: emptyForm(), touched: false, busy: false,
  my: null, myErr: null, isNew: false, confirming: false, offset: 0, lb: null };

const token = () => /^\/r\/([\w-]{32})$/.exec(location.pathname)?.[1];
const bad = e => ({ kind: "bad", text: e.message });

// ---------------- 공통
const siteHeader = () => `<header class="site-header"><div class="container"><a href="/" class="brand"><span class="brand-mark"></span> 연습실</a>
  <nav class="nav"><a href="/#tour">둘러보기</a><a href="/reserve">예약하기</a></nav></div></header>`;
const footer = () => `<footer class="site-footer"><div class="container">© 연습실 · 예약 후 받은 조회 링크로 언제든 예약 상태를 확인할 수 있어요.${S?.privacyReady ? ` · <a href="/privacy">개인정보 처리방침</a>` : ""}</div></footer>`;
const askBox = () => `<div class="panel ask-box" id="ask"><h2>문의 안내</h2><p>문의사항은 <b>카카오톡(KakaoTalk)</b>으로 남겨주세요.</p>
  <div class="linkbox"><span>카카오톡 아이디</span><code>${KAKAO}</code><button class="btn btn-ghost btn-sm" data-copy="${KAKAO}" aria-label="카카오톡 아이디 복사">복사</button></div></div>`;
const alertBox = m => m ? `<div class="alert ${m.kind}" role="alert">${esc(m.text)}</div>` : "";

// ---------------- 첫 화면
function vHome() {
  const closed = S.closedWeekdays.map(d => WD[d]).join("·");
  return siteHeader() + `
  <section class="hero"><img class="hero-img" src="${PHOTOS[0].src}" alt="${PHOTOS[0].alt}">
    <div class="container hero-body"><div class="price-tag"><b>${won(S.price)}</b> / 1시간</div>
      <h1>연습실</h1><p>방음 패널로 마감한 1인~소규모 연습 공간</p>
      <div class="hero-actions"><button class="btn btn-light" data-lb="0">실내 둘러보기</button><a class="btn btn-primary" href="/reserve">예약하기</a></div></div></section>
  <section class="section" id="tour"><div class="container"><h2>실내 둘러보기</h2><p class="sub">사진을 누르면 크게 보고 넘겨볼 수 있어요.</p>
    <div class="thumbs">${PHOTOS.map((p, i) => `<button class="thumb" data-lb="${i}" aria-label="${p.alt} 크게 보기"><img src="${p.src}" alt="${p.alt}" loading="lazy"><span>${p.caption}</span></button>`).join("")}</div></div></section>
  <section class="section"><div class="container"><h2>이용 정보</h2><p class="sub">모든 시간은 한국 시간 기준이에요.</p>
    <div class="info-grid">
      <div class="info-card"><div class="k">이용요금</div><div class="v">1시간 ${won(S.price)}</div><div class="muted">1시간 단위 · 연속 시간 선택 가능</div></div>
      <div class="info-card"><div class="k">운영시간</div><div class="v">${hl(S.openHour)} ~ ${hl(S.closeHour)}</div><div class="muted">${closed ? `정기 휴무 ${closed}요일` : "정기 휴무 없음"}</div></div>
      <div class="info-card"><div class="k">이용 인원</div><div class="v">최대 ${S.maxPeople}명</div><div class="muted">오늘부터 ${S.bookingWindowDays}일 뒤까지 예약 가능</div></div></div></div></section>
  <section class="section" style="padding-top:0"><div class="container"><h2>예약은 이렇게 진행돼요</h2><p class="sub">신청하면 시간이 바로 임시 확보되고, 입금 확인 후 확정돼요.</p>
    <ol class="steps"><li><b>날짜·시간 선택</b>달력에서 날짜를 누르고 이용할 시간을 고르세요.</li><li><b>계좌이체</b>안내된 계좌로 입금 기한(${S.depositDeadlineMinutes}분) 안에 입금해주세요.</li>
    <li><b>입금했어요</b>버튼을 누르면 관리자가 입금을 확인해요.</li><li><b>예약 확정</b>조회 링크에서 방 번호와 출입 방법을 확인하세요.</li></ol>
    <div style="margin-top:24px"><a class="btn btn-primary" href="/reserve">예약하기</a></div></div></section>
  <section class="section" style="padding-top:0"><div class="container">${askBox()}</div></section>` + footer();
}

// ---------------- 예약하기
async function loadMonth() {
  const m = st.month;
  try { const d = await api(`/api/month?m=${m}`); if (m === st.month) st.days = d; } catch (e) { st.msg = bad(e); }
}
async function loadDay() {
  const d = st.date;
  if (!d) return;
  try { const r = await api(`/api/day?d=${d}`); if (d === st.date) st.day = r; } catch (e) { st.msg = bad(e); }
}
const refresh = () => Promise.all([loadMonth(), loadDay()]);
const free = (a, b) => st.day.slots.filter(x => x.hour >= a && x.hour < b).every(x => x.status === "available");

function formErrors() {
  const f = st.form;
  return { name: f.name.trim() ? "" : "이름을 입력해주세요.", phone: validPhone(f.phone.replace(/\D/g, "")) ? "" : "연락처를 정확히 입력해주세요.", email: !f.email.trim() || validEmail(f.email.trim()) ? "" : "이메일 주소를 확인해주세요. 비워두셔도 돼요.", purpose: f.purpose.trim() ? "" : "사용 목적을 입력해주세요." };
}
function clickSlot(h) {
  st.msg = null; const s = st.sel;
  if (s && s.end - s.start === 1 && h === s.start) { st.sel = null; return; }
  if (s && s.end - s.start === 1) {
    const a = Math.min(s.start, h), b = Math.max(s.start, h) + 1;
    if (free(a, b)) { st.sel = { start: a, end: b }; return; }
    st.msg = { kind: "warn", text: "중간에 예약할 수 없는 시간이 있어 연속으로 선택할 수 없어요." };
  }
  st.sel = { start: h, end: h + 1 };
}

function vPick(selText, hours, amount) {
  const ds = monthDays(st.month), sel = st.sel;
  const minM = S.today.slice(0, 7), maxM = addDays(S.today, S.bookingWindowDays).slice(0, 7);
  const DL = { available: "가능", full: "마감", closed: "휴무", past: "" };
  const cells = [...Array(wdOf(ds[0])).fill(null), ...ds].map(d => {
    if (!d) return `<div class="cal-day empty"></div>`;
    const s = st.days?.[d] ?? "past", on = d === st.date;
    return `<button class="cal-day ${s} ${on ? "selected" : ""} ${d === S.today ? "today" : ""}" ${s === "past" || s === "closed" ? "disabled" : ""} data-date="${d}" aria-pressed="${on}" aria-label="${dko(d)} ${DL[s]}">${Number(d.slice(8))}<small>${DL[s]}</small></button>`;
  }).join("");
  let slots = `<p class="hint">위 달력에서 날짜를 먼저 눌러주세요.</p>`;
  if (st.date && !st.day) slots = `<p class="hint">시간을 불러오는 중이에요…</p>`;
  else if (st.day?.closed) slots = `<div class="alert info">${esc(st.day.reason)}</div>`;
  else if (st.day) slots = `<p class="hint">시작 시간을 누른 뒤 끝 시간을 누르면 연속으로 선택돼요. (1시간 ${won(S.price)})</p>
    <div class="slot-grid">${st.day.slots.map(s => {
      const on = sel && s.hour >= sel.start && s.hour < sel.end;
      return `<button class="slot ${on ? "selected" : s.status}" ${s.status !== "available" ? "disabled" : ""} data-slot="${s.hour}" aria-pressed="${!!on}"><b>${hl(s.hour)}</b><small>${on ? "선택" : SLOT[s.status]}</small></button>`;
    }).join("")}</div>
    <div class="legend"><span><i></i>예약 가능</span><span class="sel"><i></i>선택</span><span class="held"><i></i>임시 확보 중</span><span class="booked"><i></i>예약 마감</span></div>`;
  return `<div class="panel"><h2><span class="num">1</span>날짜 선택</h2>
    <div class="cal-head"><button class="btn btn-ghost btn-sm" data-month="-1" ${st.month <= minM ? "disabled" : ""} aria-label="이전 달">‹</button><strong>${Number(st.month.slice(0, 4))}년 ${Number(st.month.slice(5))}월</strong><button class="btn btn-ghost btn-sm" data-month="1" ${st.month >= maxM ? "disabled" : ""} aria-label="다음 달">›</button></div>
    <div class="cal-grid">${WD.map((w, i) => `<div class="cal-dow ${i === 0 ? "sun" : i === 6 ? "sat" : ""}">${w}</div>`).join("")}${cells}</div></div>
    <div class="panel" id="slots"><h2><span class="num">2</span>시간 선택${st.date ? `<span class="muted" style="font-weight:500"> · ${dko(st.date)}</span>` : ""}</h2>${slots}</div>
    <div class="sticky-bar"><div class="narrow"><div class="sel">${selText ? `<b>${hours}시간 · ${won(amount)}</b>${selText}` : `<b>시간을 선택해주세요</b>1시간 ${won(S.price)}`}</div>
    <button class="btn btn-primary" data-step="info" ${sel ? "" : "disabled"}>다음</button></div></div>`;
}
function vInfo(selText, hours, amount) {
  const f = st.form, e = st.touched ? formErrors() : {};
  const er = k => e[k] ? `<div class="err">${e[k]}</div>` : "";
  return `<div class="panel"><h2><span class="num">3</span>예약자 정보</h2><div class="alert info" style="margin-bottom:16px">${selText} · ${hours}시간 · <b>${won(amount)}</b></div>
    <div class="row2"><div class="field"><label for="f-name">이름 <span class="req">*</span></label><input id="f-name" class="input" maxlength="30" autocomplete="name" value="${esc(f.name)}" data-f="name">${er("name")}</div>
    <div class="field"><label for="f-phone">연락처 <span class="req">*</span></label><input id="f-phone" class="input" inputmode="numeric" autocomplete="tel-national" placeholder="010-1234-5678" value="${esc(f.phone)}" data-f="phone">${er("phone")}</div></div>
    ${S.mail ? `<div class="field"><label for="f-email">이메일 <span class="muted">(선택)</span></label><input id="f-email" class="input" type="email" inputmode="email" autocomplete="email" maxlength="254" placeholder="name@example.com" value="${esc(f.email)}" data-f="email">${er("email")}<p class="muted" style="margin:6px 0 0">적어주시면 예약이 확정될 때 이용 방법을 메일로 보내드려요.</p></div>` : ""}
    <div class="field"><label>사용 인원 <span class="req">*</span> <span class="muted">(최대 ${S.maxPeople}명)</span></label><div class="people-picker"><button type="button" data-pp="-1" aria-label="인원 줄이기">−</button><output>${f.people}명</output><button type="button" data-pp="1" aria-label="인원 늘리기">+</button></div></div>
    <div class="field"><label for="f-purpose">사용 목적 <span class="req">*</span></label><div class="chips">${PURPOSES.map(p => `<button type="button" class="chip ${f.purpose === p ? "on" : ""}" data-purpose="${p}">${p}</button>`).join("")}</div>
    <textarea id="f-purpose" class="textarea" maxlength="200" placeholder="직접 입력할 수도 있어요" data-f="purpose">${esc(f.purpose)}</textarea>${er("purpose")}</div>
    <p class="muted" style="margin:0">이름과 연락처는 예약과 입금을 확인하는 데 사용해요.${S.privacyReady ? ` <a href="/privacy" target="_blank" rel="noopener">개인정보 처리방침</a>` : ""}</p></div>
    <div class="sticky-bar"><div class="narrow"><button class="btn btn-ghost" data-step="pick">이전</button><div class="sel"></div><button class="btn btn-primary" data-act="review">예약 내용 확인</button></div></div>`;
}
function vReview(hours, amount) {
  const f = st.form, sel = st.sel;
  return `<div class="panel"><h2><span class="num">4</span>예약 내용 확인</h2><dl class="summary">
    <dt>이용 날짜</dt><dd>${dko(st.date)}</dd><dt>이용 시간</dt><dd>${hl(sel.start)} ~ ${hl(sel.end)} (${hours}시간)</dd><dt>인원</dt><dd>${f.people}명</dd>
    <dt>예약자</dt><dd>${esc(f.name)} · ${esc(f.phone)}</dd>${f.email.trim() ? `<dt>이메일</dt><dd style="overflow-wrap:anywhere">${esc(f.email.trim())}</dd>` : ""}<dt>사용 목적</dt><dd>${esc(f.purpose)}</dd><dt>결제 금액</dt><dd class="total">${won(amount)}</dd></dl></div>
    <div class="panel"><h2><span class="num">5</span>결제 방법</h2><div class="pay-options">
    <div class="pay-opt on"><span class="dot"></span><span><span class="t">계좌이체</span><br><span class="d">신청 즉시 최대 ${S.depositDeadlineMinutes}분 동안 시간이 확보되고, 입금 계좌를 안내해드려요.</span></span></div></div></div>
    <div class="sticky-bar"><div class="narrow"><button class="btn btn-ghost" data-step="info">이전</button><div class="sel"><b>${won(amount)}</b>${hours}시간</div><button class="btn btn-primary" data-act="submit" ${st.busy ? "disabled" : ""}>${st.busy ? "신청 중…" : "예약 신청"}</button></div></div>`;
}
function vReserve() {
  const sel = st.sel, hours = sel ? sel.end - sel.start : 0, amount = hours * S.price;
  const selText = sel && st.date ? `${dko(st.date)} ${hl(sel.start)}~${hl(sel.end)}` : null;
  const body = !S.ready ? `<div class="panel">아직 예약을 받을 준비 중이에요. 조금만 기다려주세요.</div>`
    : st.step === "pick" ? vPick(selText, hours, amount) : st.step === "info" ? vInfo(selText, hours, amount) : vReview(hours, amount);
  return siteHeader() + `<div class="narrow"><div class="page-title"><h1>예약하기</h1><p>날짜를 누르면 아래에 그날의 시간대가 나와요. 모든 시간은 한국 시간 기준이에요.</p></div>${alertBox(st.msg)}${body}${askBox()}</div>` + footer();
}

// ---------------- 내 예약 조회
async function loadMy() {
  const t = token(), wasOpen = st.my?.access?.image;
  try { const v = await api(`/api/reservations/${t}`); if (t === token()) { st.my = v; st.myErr = null; st.offset = v.now - Date.now(); } }
  catch (e) { if (!st.my || e.code === "NOT_FOUND") st.myErr = e; }
  if (!st.my?.access?.image) st.pic = null;
  else if (!st.pic || !wasOpen) api(`/api/reservations/${t}/image`).then(r => { if (t === token() && r.data) { st.pic = r.data; render(); } }).catch(() => {});
}
function vMy() {
  const v = st.my;
  if (st.myErr) return siteHeader() + `<div class="narrow"><div class="status-hero"><h1>${esc(st.myErr.message)}</h1><p>조회 링크 주소를 다시 확인해주세요.</p></div>${askBox()}</div>` + footer();
  if (!v) return siteHeader() + `<div class="narrow"><div class="status-hero"><p>예약을 불러오는 중이에요…</p></div></div>`;
  const stage = { PENDING_PAYMENT: 1, PAYMENT_REPORTED: 2, CONFIRMED: 4 }[v.status] ?? -1;
  const head = { PENDING_PAYMENT: "입금을 기다리고 있어요", PAYMENT_REPORTED: "관리자가 입금을 확인하고 있어요", CONFIRMED: v.ended ? "이용이 끝난 예약이에요" : "예약이 확정되었어요", EXPIRED: "입금 기한이 지나 예약이 만료되었어요", CANCELLED: "예약이 취소되었어요" }[v.status];
  let main = "";
  if (v.status === "PENDING_PAYMENT") main = `<div class="panel"><h2>계좌이체 안내</h2><div class="bank-box">
    <div class="bank-row"><span>은행</span><b>${esc(v.bank.bankName)}</b></div><div class="bank-row"><span>계좌번호</span><b>${esc(v.bank.accountNumber)} <button class="btn btn-ghost btn-sm" data-copy="${esc(v.bank.accountNumber)}">복사</button></b></div>
    <div class="bank-row"><span>예금주</span><b>${esc(v.bank.accountHolder)}</b></div><div class="bank-row"><span>입금 금액</span><b style="color:var(--accent);font-size:18px">${won(v.amount)}</b></div>
    <div class="bank-row"><span>입금 기한</span><b>${dtko(v.hold)}까지 · <span class="countdown" data-until="${v.hold}"></span></b></div></div>
    <p class="muted">입금자명은 예약자 이름(${esc(v.name)})으로 해주세요. 입금한 뒤 아래 버튼까지 눌러야 시간이 계속 확보돼요. 기한이 지나면 시간이 다른 분께 열려요.</p>
    <div style="margin-top:14px">${st.confirming ? `<div style="display:flex;gap:8px"><button class="btn btn-ghost" data-act="noconfirm">아직이요</button><button class="btn btn-primary" style="flex:1" data-act="report">네, 입금을 마쳤어요</button></div>` : `<button class="btn btn-primary btn-block" data-act="askreport">입금했어요</button>`}</div></div>`;
  if (v.status === "PAYMENT_REPORTED") main = `<div class="panel"><h2>입금 확인 대기 중</h2><p style="margin:0">‘입금했어요’를 눌러주셔서 시간은 계속 확보되어 있어요. 관리자가 입금을 확인하면 예약이 확정되고, 이 페이지에서 방 번호와 출입 방법을 확인할 수 있어요.</p></div>`;
  if (v.access) main = `<div class="access-box" style="margin-bottom:14px"><div class="k">방 번호</div><div style="font-size:22px;font-weight:700;margin-bottom:12px">${esc(v.access.roomNumber) || "관리자에게 문의해주세요"}</div>
    <div class="k">출입 비밀번호</div><div class="pw">${esc(v.access.doorPassword) || "-"}</div>${v.access.usageGuide ? `<div class="k" style="margin-top:14px">이용 방법</div><pre>${esc(v.access.usageGuide)}</pre>` : ""}${st.pic ? `<a href="data:image/jpeg;base64,${st.pic}" download="이용안내.jpg" aria-label="이용 안내 사진 저장"><img class="guide-img" src="data:image/jpeg;base64,${st.pic}" alt="연습실 위치와 이용 방법 안내 사진"></a><div class="k" style="margin-top:6px">사진을 누르면 저장돼요.</div>` : ""}</div>`;
  if (v.status === "CANCELLED" && v.cancelReason) main = `<div class="alert bad">취소 사유: ${esc(v.cancelReason)}</div>`;
  if (["CANCELLED", "EXPIRED"].includes(v.status)) main += `<a class="btn btn-primary btn-block" style="margin-bottom:14px" href="/reserve">다시 예약하기</a>`;
  return siteHeader() + `<div class="narrow">${st.isNew ? `<div class="alert ok" style="margin-top:20px">신청이 접수되어 시간이 임시 확보되었어요. <b>이 페이지 주소가 내 예약 조회 링크</b>예요. 꼭 저장해두세요.</div>` : ""}
    ${st.msg ? `<div style="margin-top:20px">${alertBox(st.msg)}</div>` : ""}
    <div class="status-hero"><span class="badge ${BADGE[v.status]}">${STATUS[v.status]}</span><h1>${head}</h1><p>예약번호 ${v.code}</p></div>
    ${stage > 0 ? `<ol class="timeline">${["신청", "입금", "입금 확인", "확정"].map((s, i) => `<li class="${i < stage ? "done" : i === stage ? "now" : ""}">${s}</li>`).join("")}</ol>` : ""}
    ${main}
    <div class="panel"><h2>예약 내용</h2><dl class="summary"><dt>이용 날짜</dt><dd>${dko(v.date)}</dd><dt>이용 시간</dt><dd>${hl(v.start)} ~ ${hl(v.end)} (${v.end - v.start}시간)</dd>
      <dt>인원</dt><dd>${v.people}명</dd><dt>예약자</dt><dd>${esc(v.name)} · ${fmtPhone(v.phone)}</dd>${v.email ? `<dt>이메일</dt><dd style="overflow-wrap:anywhere">${esc(v.email)}${v.mailState === "SENT" ? ` <span class="muted">· 안내 메일 보냄</span>` : ""}</dd>` : ""}<dt>사용 목적</dt><dd>${esc(v.purpose)}</dd>
      <dt>결제</dt><dd>계좌이체 · ${won(v.amount)}</dd><dt>신청 시각</dt><dd>${dtko(v.createdAt)}</dd></dl></div>
    <div class="panel"><h2>내 예약 조회 링크</h2><p class="muted" style="margin-top:0">이 링크를 아는 사람은 예약 정보를 볼 수 있으니 다른 사람과 공유하지 마세요.</p>
      <div class="linkbox"><code>${esc(location.href)}</code><button class="btn btn-ghost btn-sm" data-copy="${esc(location.href)}">복사</button></div></div>${askBox()}</div>` + footer();
}

// ---------------- 개인정보 처리방침
function vPrivacy() {
  const p = S.privacy, term = { 90: "3개월(90일)", 180: "6개월(180일)", 365: "1년", 1825: "5년" }[p.retentionDays];
  const sec = (t, b) => `<h2 style="margin:22px 0 6px">${t}</h2>${b}`;
  const li = a => `<ul style="margin:0;padding-left:20px">${a.map(x => `<li>${x}</li>`).join("")}</ul>`;
  const para = t => `<p style="margin:0">${t}</p>`;
  const host = {
    railway: { to: "Railway Corporation (privacy@railway.com)", where: r => `${r} (운영사는 미국 법인)` },
    cloudflare: { to: "Cloudflare, Inc. (privacyquestions@cloudflare.com)", where: () => "아시아·태평양 지역의 Cloudflare 데이터센터 (운영사는 미국 법인이며, 접속 처리는 이용자와 가까운 국가에서 이루어질 수 있음)" },
  }[S.hosting?.name];
  const region = /asia-southeast1/.test(S.hosting?.region) ? "싱가포르" : /^us-/.test(S.hosting?.region) ? "미국" : /^europe-west4/.test(S.hosting?.region) ? "네덜란드" : "Railway 서버가 있는 국가";
  const body = !S.privacyReady ? para("아직 준비 중이에요.") : `
    ${para(`${esc(p.operator)}(이하 ‘운영자’)은(는) 연습실 예약을 위해 받은 개인정보를 아래와 같이 처리합니다.`)}
    ${sec("1. 처리 목적과 항목", li(["예약 접수, 입금 확인, 이용 안내와 연락: 이름, 연락처, 사용 인원, 사용 목적, 예약 날짜·시간과 금액", ...(S.mail ? ["확정 안내 메일 발송: 이메일 주소 (선택, 적은 경우에만)"] : []), "과도한 신청과 방문자 수 부풀리기 방지: 접속 IP 주소 (알아볼 수 없는 값으로 바꿔 횟수를 세는 데만 쓰고 이틀 안에 삭제)"]))}
    ${sec("2. 보유 기간과 파기", li([term ? `이름, 연락처, 이메일, 사용 목적은 이용일부터 ${term}이 지나면 자동으로 삭제합니다.` : "예약과 정산에 필요한 동안 보관하고, 필요가 없어지면 지체 없이 삭제합니다.", S.hosting?.name === "cloudflare" ? "삭제한 정보도 데이터베이스 복구 기록에는 최대 30일 동안 남을 수 있습니다." : "서버의 자동 백업본은 14일이 지나면 삭제합니다.", "법령에서 보존하도록 정한 기록은 그 기간 동안 보관합니다."]))}
    ${sec("3. 제3자 제공", para("개인정보를 제3자에게 제공하지 않습니다. 법령에 따른 요청이 있는 경우는 예외입니다."))}
    ${host ? sec("4. 처리 위탁과 국외 보관", li([`받는 곳: ${host.to}`, `보관 국가: ${host.where(region)}`, "항목: 위 1번의 모든 항목", "시기와 방법: 예약을 신청할 때 암호화된 통신(HTTPS)으로 전송", "목적과 기간: 예약 사이트의 서버와 저장 공간 운영, 위 2번의 보유 기간 또는 서버 이용 계약이 끝날 때까지", "거부 방법: 온라인으로 신청하지 않고 아래 연락처로 문의하시면 됩니다. 거부하면 온라인 예약은 이용할 수 없습니다."])) : S.mail ? "" : sec("4. 처리 위탁", para("예약 정보 처리를 외부에 위탁하지 않습니다."))}
    ${S.mail ? (host ? `<p style="margin:12px 0 6px"><b>확정 안내 메일 (이메일을 적은 경우)</b></p>` : `<h2 style="margin:22px 0 6px">4. 처리 위탁과 국외 이전</h2>`) + li(["받는 곳: Google LLC (Gmail, 미국) · https://policies.google.com/privacy", "항목: 이메일 주소, 이름, 예약 내용과 이용 안내", "시기와 방법: 예약이 확정될 때 암호화된 통신으로 전송", "목적과 기간: 안내 메일 발송, 보낸 메일함에서 삭제할 때까지", "거부 방법: 이메일 칸을 비워두시면 됩니다. 예약은 그대로 이용할 수 있습니다."]) : ""}
    ${sec("5. 이용자의 권리", para("이용자(만 14세 미만은 법정대리인)는 자신의 개인정보를 열람, 정정, 삭제하거나 처리를 멈추도록 아래 연락처로 요청할 수 있습니다."))}
    ${sec("6. 개인정보 보호책임자", para(`${esc(p.officer)} · ${esc(p.contact)}`))}
    ${sec("7. 자동 수집 장치", para("예약 손님에게는 쿠키를 사용하지 않습니다. 하루 방문자 수를 세기 위해 마지막 방문 날짜를 이용자의 브라우저에만 저장하며, 서버에는 방문자 수만 남깁니다. 브라우저의 사이트 데이터를 지우면 함께 지워집니다. 화면 글꼴을 불러올 때 접속 IP가 글꼴 제공 서비스(jsDelivr)에 전달됩니다."))}`;
  return siteHeader() + `<div class="narrow"><div class="page-title"><h1>개인정보 처리방침</h1></div><div class="panel" style="margin-top:12px">${body}</div></div>` + footer();
}

// ---------------- 갤러리 (스와이프 · 두 번 탭 확대 · 확대 중 드래그 · 키보드)
const lbroot = document.getElementById("lbroot");
const lb = { open: false, i: 0, z: 1, x: 0, y: 0, drag: null, tap: 0, from: null };
function lbRender() {
  document.body.style.overflow = lb.open ? "hidden" : "";
  if (!lb.open) { lbroot.innerHTML = ""; lb.from?.focus(); return; }
  const p = PHOTOS[lb.i];
  lbroot.innerHTML = `<div class="lb" role="dialog" aria-modal="true" aria-label="실내 사진 보기"><div class="lb-top"><span class="count">${lb.i + 1} / ${PHOTOS.length}</span>
    <div class="lb-tools"><button class="lb-icon" data-z="-1" ${lb.z === 1 ? "disabled" : ""} aria-label="축소">−</button><button class="lb-icon" data-z="1" ${lb.z === 3 ? "disabled" : ""} aria-label="확대">+</button><button class="lb-icon" data-lbclose aria-label="닫기">✕</button></div></div>
    <div class="lb-stage" id="stage" style="cursor:${lb.z > 1 ? "grab" : "default"}"><button class="lb-icon lb-nav prev" data-nav="-1" aria-label="이전 사진">‹</button>
      <img id="lbimg" src="${p.src}" alt="${p.alt}" draggable="false"><button class="lb-icon lb-nav next" data-nav="1" aria-label="다음 사진">›</button></div>
    <div class="lb-bottom"><div class="lb-caption">${p.caption} · 두 번 탭하면 확대돼요</div><div class="lb-strip">${PHOTOS.map((ph, i) => `<button class="${i === lb.i ? "on" : ""}" data-th="${i}" aria-label="${i + 1}번 사진"><img src="${ph.src}" alt=""></button>`).join("")}</div></div></div>`;
  lbImg();
}
const lbGo = i => { lb.i = (i + PHOTOS.length) % PHOTOS.length; lb.z = 1; lb.x = lb.y = 0; lbRender(); };
const lbZoom = z => { lb.z = Math.max(1, Math.min(3, z)); if (lb.z === 1) lb.x = lb.y = 0; lbRender(); };
const lbClose = () => { lb.open = false; lbRender(); };
const lbImg = () => { const im = document.getElementById("lbimg"); if (im) im.style.transform = `scale(${lb.z}) translate(${lb.x}px,${lb.y}px)`; };
lbroot.addEventListener("pointerdown", e => {
  const stage = e.target.closest("#stage");
  if (!stage || e.target.closest("button")) return;
  stage.setPointerCapture(e.pointerId); stage.classList.add("dragging");
  lb.drag = { x: e.clientX, y: e.clientY, px: lb.x, py: lb.y, moved: false };
});
lbroot.addEventListener("pointermove", e => {
  const d = lb.drag; if (!d) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y; if (Math.abs(dx) > 4 || Math.abs(dy) > 4) d.moved = true;
  if (lb.z > 1) { lb.x = d.px + dx / lb.z; lb.y = d.py + dy / lb.z; } else { lb.x = dx; lb.y = 0; }
  lbImg();
});
const lbUp = e => {
  const d = lb.drag; lb.drag = null; if (!d) return;
  document.getElementById("stage")?.classList.remove("dragging");
  const dx = e.clientX - d.x;
  if (lb.z === 1) { lb.x = 0; lbImg(); if (Math.abs(dx) > 50) return lbGo(lb.i + (dx < 0 ? 1 : -1)); }
  if (!d.moved) { const t = Date.now(); if (t - lb.tap < 300) { lb.tap = 0; lbZoom(lb.z === 1 ? 2 : 1); } else lb.tap = t; }
};
lbroot.addEventListener("pointerup", lbUp); lbroot.addEventListener("pointercancel", lbUp);
document.addEventListener("keydown", e => {
  if (!lb.open) return;
  if (e.key === "Escape") lbClose(); else if (e.key === "ArrowRight") lbGo(lb.i + 1); else if (e.key === "ArrowLeft") lbGo(lb.i - 1);
  else if (e.key === "+" || e.key === "=") lbZoom(lb.z + 1); else if (e.key === "-") lbZoom(lb.z - 1);
});
lbroot.addEventListener("click", e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.hasAttribute("data-lbclose")) lbClose();
  else if (t.dataset.z) lbZoom(lb.z + Number(t.dataset.z));
  else if (t.dataset.nav) lbGo(lb.i + Number(t.dataset.nav));
  else if (t.dataset.th) lbGo(Number(t.dataset.th));
});

// ---------------- 화면 전환
function render() {
  app.innerHTML = (token() ? vMy : location.pathname === "/privacy" ? vPrivacy : location.pathname === "/reserve" ? vReserve : vHome)();
  tick();
}
async function route() {
  st.msg = null;
  if (token()) { st.my = st.myErr = null; st.confirming = false; render(); await loadMy(); }
  else if (location.pathname === "/reserve") {
    Object.assign(st, { step: "pick", sel: null, date: null, day: null, isNew: false });
    S = await api("/api/info"); st.month = S.today.slice(0, 7); await loadMonth();
  }
  render();
  if (location.hash === "#tour") document.getElementById("tour")?.scrollIntoView(); else window.scrollTo(0, 0);
}
const fail = e => { app.innerHTML = siteHeader() + `<div class="narrow"><div class="status-hero"><h1>${esc(e.message)}</h1></div></div>`; };
const go = path => { history.pushState(null, "", path); return route().catch(fail); };
addEventListener("popstate", () => route().catch(fail));

function tick() {
  for (const el of document.querySelectorAll("[data-until]")) {
    const left = Math.max(0, Number(el.dataset.until) - Date.now() - st.offset), m = Math.floor(left / 60e3), s = Math.floor(left % 60e3 / 1e3);
    el.textContent = `${m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분 ${pad(s)}초`} 남음`;
  }
}
setInterval(tick, 1000);
// 열어둔 화면을 자동으로 갱신한다. 다른 예약이 생기거나 취소되면 달력에, 관리자가 처리하면 내 예약에 바로 보이도록
async function syncMy(states) {
  if (document.hidden || !token() || !states.includes(st.my?.status)) return;
  const before = st.my.status; await loadMy(); if (st.my?.status !== before) render();
}
async function syncCalendar() {
  const picking = () => location.pathname === "/reserve" && st.step === "pick";
  if (document.hidden || !picking() || !S?.ready || !st.days) return;
  const { month: m, date: d } = st, before = JSON.stringify([st.days, st.day]); let days, day;
  try { [days, day] = await Promise.all([api(`/api/month?m=${m}`), d ? api(`/api/day?d=${d}`) : null]); } catch { return; }   // 다음 차례에 다시 시도
  if (!picking() || st.month !== m || st.date !== d) return;   // 그사이 다른 날짜로 옮겼으면 버린다
  st.days = days; st.day = day;
  if (st.sel && !free(st.sel.start, st.sel.end)) { st.sel = null; st.msg = { kind: "warn", text: "선택한 시간이 방금 다른 분께 확보되었어요. 다른 시간을 선택해주세요." }; }
  if (JSON.stringify([days, day]) !== before) render();
}
const syncNow = () => { syncCalendar(); syncMy(["PENDING_PAYMENT", "PAYMENT_REPORTED", "CONFIRMED"]); };
setInterval(() => syncMy(["PENDING_PAYMENT", "PAYMENT_REPORTED"]), 15e3);
setInterval(syncCalendar, 20e3);
document.addEventListener("visibilitychange", syncNow);
addEventListener("focus", syncNow);
addEventListener("pageshow", e => { if (e.persisted) syncNow(); });   // 뒤로 가기로 돌아온 화면

async function submit() {
  if (st.busy) return;
  st.busy = true; st.msg = null; render();
  const f = st.form, hours = st.sel.end - st.sel.start;
  try {
    const r = await api("/api/reservations", { date: st.date, start: st.sel.start, end: st.sel.end, people: f.people, name: f.name, phone: f.phone, email: f.email.trim(), purpose: f.purpose, expected: hours * S.price });
    st.busy = false; st.form = emptyForm(); st.touched = false; st.isNew = true;
    return go(`/r/${r.token}`);
  } catch (e) {
    st.busy = false; st.msg = bad(e);
    if (e.code === "PRICE_CHANGED") S = await api("/api/info").catch(() => S);
    else if (e.code === "SLOT_TAKEN") { st.sel = null; st.step = "pick"; await refresh(); }
  }
  render(); window.scrollTo(0, 0);
}
const ACTS = {
  submit,
  async review() {
    st.touched = true; st.msg = null;
    if (Object.values(formErrors()).some(Boolean)) return render();
    await loadDay();
    if (!st.msg && !free(st.sel.start, st.sel.end)) {
      st.sel = null; st.step = "pick"; st.msg = { kind: "warn", text: "선택한 시간이 방금 다른 분께 확보되었어요. 다른 시간을 선택해주세요." };
    } else if (!st.msg) st.step = "review";
    render(); window.scrollTo(0, 0);
  },
  askreport() { st.confirming = true; render(); },
  noconfirm() { st.confirming = false; render(); },
  async report() {
    st.msg = null;
    try { st.my = await api(`/api/reservations/${token()}/report`, {}); st.isNew = false; } catch (e) { st.msg = bad(e); await loadMy(); }
    st.confirming = false; render();
  },
};
document.addEventListener("click", async e => {
  if (e.target.closest("#lbroot")) return;
  const a = e.target.closest("a[href^='/']");
  if (a && !a.target && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); return go(a.getAttribute("href")); }
  const t = e.target.closest("button"); if (!t) return;
  const d = t.dataset;
  if (d.lb) { Object.assign(lb, { open: true, i: Number(d.lb), z: 1, x: 0, y: 0, from: t }); lbRender(); lbroot.querySelector("[data-lbclose]").focus(); }
  else if (d.date) {
    Object.assign(st, { date: d.date, day: null, sel: null, msg: null }); render();
    await refresh(); render(); document.getElementById("slots")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  else if (d.slot) { clickSlot(Number(d.slot)); render(); }
  else if (d.month) { st.month = shiftMonth(st.month, Number(d.month)); st.days = null; await loadMonth(); render(); }
  else if (d.step) { st.step = d.step; st.msg = null; if (d.step === "pick") await refresh(); render(); window.scrollTo(0, 0); }
  else if (d.pp) { st.form.people = Math.max(1, Math.min(S.maxPeople, st.form.people + Number(d.pp))); render(); }
  else if (d.purpose) { st.form.purpose = d.purpose; render(); }
  else if (d.copy) {
    try { await navigator.clipboard.writeText(d.copy); t.textContent = "복사됨"; } catch { t.textContent = "길게 눌러 복사"; }
  }
  else if (d.act) ACTS[d.act]();
});
document.addEventListener("input", e => {
  const t = e.target, k = t.dataset.f; if (!k) return;
  if (k === "phone") {
    const g = t.value.replace(/\D/g, "").slice(0, 11);
    t.value = g.length < 4 ? g : g.length < 8 ? `${g.slice(0, 3)}-${g.slice(3)}` : `${g.slice(0, 3)}-${g.slice(3, g.length - 4)}-${g.slice(-4)}`;
  }
  st.form[k] = t.value;
});

// 방문자 수. 이 브라우저에 마지막 방문 날짜만 적어 두고 하루에 한 번만 센다. 관리자 화면에 로그인한 적이 있는 기기는 세지 않는다
function countVisit() {
  try {
    const last = localStorage.getItem("visit"), { today } = S;
    if (last === today || localStorage.getItem("staff") || navigator.webdriver) return;
    localStorage.setItem("visit", today);
    api("/api/visit", { first: !last }).catch(() => {});
  } catch { /* 저장을 막아 둔 브라우저는 세지 않는다 */ }
}

(async () => { S = await api("/api/info"); countVisit(); await route(); })().catch(fail);
