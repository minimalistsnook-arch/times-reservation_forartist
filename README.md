# 연습실 예약

같은 코드가 Cloudflare Workers + D1, 내 PC, Railway에서 모두 동작합니다.

## Cloudflare에 올리기
1. Cloudflare 대시보드의 **D1**에서 데이터베이스 `times-reservation`을 만듭니다. 위치는 **Asia-Pacific**으로 고릅니다. (나중에 바꿀 수 없고, 개인정보 안내 페이지에도 이 지역으로 적혀 있습니다)
2. 만들어진 데이터베이스 ID를 `wrangler.jsonc`의 `database_id`에 넣고 푸시합니다. ID는 비밀번호가 아니라서 공개되어도 됩니다.
3. **Workers & Pages > Create application**에서 이 깃허브 저장소를 연결합니다. Worker 이름은 `times-reservation`, 배포 명령은 `npx wrangler deploy`입니다. (Pages가 아니라 **Workers**입니다)
4. Worker의 **Settings > Variables and Secrets**에 `SETUP_CODE`를 **Secret**으로 추가합니다. 12자 이상의 아무도 모르는 값이어야 하고, 깃허브에는 절대 적지 않습니다.
5. 사이트 주소 뒤에 `/admin`을 붙여 열고, 설정 코드를 넣어 관리자 비밀번호를 정합니다.

표는 첫 접속 때 자동으로 만들어집니다. 이후 `main`에 푸시하면 자동으로 다시 배포됩니다.

**백업:** D1은 최근 7일(무료 요금제) 안의 시점으로 되돌릴 수 있습니다. 더 오래 보관하려면 관리자 화면의 **설정 > 예약 파일 받기**로 가끔 내려받으세요.

**비밀번호를 잊었을 때:** D1 콘솔에서 아래를 실행한 뒤 `/admin`에서 설정 코드로 다시 정합니다. 예약은 지워지지 않습니다.
```sql
DELETE FROM sessions;
DELETE FROM meta WHERE key = 'admin';
```

**휴대폰 알림:** 관리자 화면의 **알림 켜기**를 누른 기기로 새 예약 신청과 입금 신고를 알립니다(5대까지). 알림에는 이름과 연락처를 넣지 않습니다. 받는 기기가 모르는 사람 손에 있다면 D1 콘솔에서 `DELETE FROM devices;`를 실행하면 모든 기기의 알림이 꺼집니다.

**확정 안내 메일:** Worker의 **Settings > Variables and Secrets**에 `GMAIL_USER`(지메일 주소)와 `GMAIL_APP_PASSWORD`(앱 비밀번호 16자리)를 **Secret**으로 넣으면 켜집니다. 앱 비밀번호 대신 구글 Apps Script를 쓸 수도 있습니다. `mail-script.gs`를 script.google.com에 붙여넣어 웹 앱(실행: 나, 액세스: 모든 사용자)으로 배포하고, 주소를 `MAIL_SCRIPT_URL`, 코드에 적은 키를 `MAIL_SCRIPT_KEY`로 넣습니다. 둘 다 있으면 스크립트를 씁니다. 키는 저장소에 올리지 마세요.

**이용 안내 글과 사진:** 관리자 화면의 **설정**에서 바꿉니다. 출입 비밀번호가 들어 있으므로 D1에만 저장하고, 이 저장소(공개)에는 절대 올리지 않습니다.

## 내 PC에서 켜기
`시작하기.bat`을 더블클릭합니다. 깃허브에서 새로 받은 폴더라면 먼저 [Node.js](https://nodejs.org) 24 이상을 설치해야 합니다.

- 예약 사이트 http://localhost:3000 / 관리자 http://localhost:3000/admin
- 예약은 `data/reservations.db`에 저장됩니다. **이 파일을 지우면 예약이 사라집니다.** 하루 한 번 `data/backup`에 복사하고 14일이 지나면 지웁니다.
- PC와 Cloudflare의 예약 데이터는 서로 별개입니다.
- 비밀번호를 잊으면 검은 창을 닫고 `관리자비밀번호-초기화.bat`을 실행한 뒤 다시 켭니다.

## Railway로 옮길 때
`Dockerfile`을 자동으로 사용합니다. 서비스에 볼륨을 `/data`로 연결하고(없으면 예약이 사라지므로 앱이 일부러 켜지지 않습니다), 변수 `SETUP_CODE`를 넣고, 포트 3000으로 주소를 만듭니다. 서버는 한 대만 실행합니다. Cloudflare에 쌓인 예약은 자동으로 옮겨지지 않습니다.

## 코드 구조
- `lib/store.mjs` 예약 규칙과 저장 / `lib/api.mjs` 요청 처리 / `public/` 화면
- `worker.mjs` Cloudflare 시작점 / `server.mjs` PC·Railway 시작점 / `lib/d1-node.mjs` PC에서 D1 흉내
- 테스트: `node --test`
