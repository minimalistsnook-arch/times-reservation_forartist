// ─────────────────────────────────────────────────────────────
// 카카오톡 알림 연결 위치 (현재 미연동)
// ─────────────────────────────────────────────────────────────
// 나중에 카카오 알림톡(비즈메시지 대행사 API) 또는 '나에게 보내기' API를 연결할 때
// 이 파일의 sendKakaoTalkToAdmin 만 구현하면 된다.
// 호출 시점은 src/lib/notify.ts 의 notifyAdmin() 이며, 다음 두 경우에 불린다.
//   1) 새 예약 신청       (type = "NEW_RESERVATION")
//   2) 고객이 '입금했어요' (type = "DEPOSIT_REPORTED")
//
// API 키는 소스 코드에 넣지 말고 .env.local 에 넣는다. 예:
//   KAKAOTALK_API_KEY=...
//   KAKAOTALK_SENDER_KEY=...
//   KAKAOTALK_ADMIN_PHONE=010...
//   KAKAOTALK_TEMPLATE_NEW=...
//   KAKAOTALK_TEMPLATE_DEPOSIT=...

export type AdminKakaoMessage = {
  type: "NEW_RESERVATION" | "DEPOSIT_REPORTED";
  reservationId: number;
  message: string;
};

export function isKakaoTalkEnabled(): boolean {
  return Boolean(process.env.KAKAOTALK_API_KEY);
}

export async function sendKakaoTalkToAdmin(msg: AdminKakaoMessage): Promise<void> {
  // TODO(카카오톡 연동): 선택한 발송 서비스의 API를 호출한다.
  // const res = await fetch("<발송 서비스 URL>", {
  //   method: "POST",
  //   headers: { Authorization: `Bearer ${process.env.KAKAOTALK_API_KEY}`, "Content-Type": "application/json" },
  //   body: JSON.stringify({ to: process.env.KAKAOTALK_ADMIN_PHONE, template: ..., variables: { ... } }),
  // });
  // if (!res.ok) throw new Error(`카카오톡 발송 실패: ${res.status}`);
  void msg;
  throw new Error("카카오톡 발송이 아직 구현되지 않았습니다. src/lib/kakaotalk.ts 를 구현하세요.");
}
