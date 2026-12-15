// 관리자 휴대폰 알림. 관리자 화면에서 '알림 켜기'를 누른 기기에만 설치된다.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("push", e => {
  let d = {}; try { d = e.data.json(); } catch { /* 아래 기본 문구를 쓴다 */ }
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title || "연습실 예약 알림", { body: d.body || "관리자 화면에서 예약을 확인하세요.", tag: d.tag, icon: "/icons/icon-192.png", badge: "/icons/badge.png", vibrate: [200, 100, 200] }),
    self.clients.matchAll({ type: "window" }).then(list => list.forEach(c => c.postMessage("refresh"))),
  ]));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    const open = list.find(c => new URL(c.url).pathname === "/admin");
    return open ? open.focus() : self.clients.openWindow("/admin");
  }));
});
