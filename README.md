# 🎲 오목당 (Omok Online)

15 × 15 · 자유룰 · 2인 온라인 오목. 친구에게 링크 한 줄 보내면 바로 같은 판에서 둘 수 있습니다.
Blender로 만든 원본 디자인(`Lobby.png`, `Board.png`, `build.py`)을 그대로 웹으로 옮겼습니다.

| 로비 | 대국 (입체 시점) | 대국 (위에서 보기) |
| --- | --- | --- |
| 대국방 3개 · 실시간 미니 판 | Three.js 나무판 · 금색 테두리 | 손끝으로 정확하게 두는 시점 |

---

## 빠르게 실행하기

Node.js 20 이상이 필요합니다.

```bash
cd server
npm install
npm start
# → http://localhost:8080
```

서버가 `client/` 폴더를 함께 서빙하므로 브라우저에서 바로 열면 됩니다.
같은 와이파이의 휴대폰에서는 `http://<PC IP>:8080` 으로 접속해 같이 둘 수 있습니다.

---

## 폴더 구조

```
omok-online/
├── client/                 # 프런트엔드 (빌드 없이 그대로 배포 가능)
│   ├── index.html
│   ├── config.js           # ★ 배포 후 서버 주소 한 줄만 수정
│   ├── styles/
│   │   ├── base.css        # 색·타이포·배경·공용 버튼
│   │   ├── lobby.css       # 로비 (Lobby.png 기준)
│   │   └── game.css        # 대국 화면
│   └── js/
│       ├── main.js         # 화면 전환 · 서버 메시지 연결
│       ├── net.js          # WebSocket 연결 · 자동 재연결 · wss 변환
│       ├── lobby.js        # 대국방 카드 3개
│       ├── miniboard.js    # 카드 속 실시간 미니 오목판 (2D canvas)
│       ├── board3d.js      # Three.js 3D 오목판 (기본)
│       ├── board2d.js      # WebGL 불가 시 대체 판
│       ├── gameview.js     # 차례 · 결과 시트 · 초대 링크
│       ├── audio.js        # 돌 놓는 소리 (Web Audio, 파일 없음)
│       └── ui.js           # 토스트 · 연결 배지 등
├── server/
│   ├── package.json
│   ├── render.yaml         # Render 배포 설정
│   └── src/
│       ├── index.js        # Express + ws, /health, 정적 서빙
│       ├── rooms.js        # 대국방 3개 관리 (입장/착수/재대국/퇴장)
│       └── omok.js         # 15×15 오목 규칙 (5개 이상 = 승리)
├── tests/
│   ├── rooms.test.html     # 규칙·방 로직 테스트 (브라우저에서 열면 52개 검사)
│   ├── visual_check.py     # 실제 서버 + Chromium 으로 화면/동작 검증
│   └── mock_server.py      # Node 없이 클라이언트만 볼 때 쓰는 대역 서버
├── .gitignore
├── README.md
└── (원본 디자인 — 절대 수정하지 않음)
    Lobby.png · Board.png · Omok.blend · build.py · Game.html
```

---

## 배포 (Render 무료 플랜)

1. 이 폴더를 GitHub 저장소에 올립니다.
2. Render → **New → Blueprint** 로 저장소를 고르면 `server/render.yaml` 이 그대로 적용됩니다.
   (직접 만들 때: **New → Web Service**, Root Directory `server`,
   Build `npm install`, Start `npm start`, Health Check Path `/health`)
3. 배포가 끝나면 주소가 `https://<서비스이름>.onrender.com` 으로 나옵니다.
4. `client/config.js` 의 한 줄만 바꿉니다.

```js
window.OMOK_CONFIG = {
  SERVER_URL: 'https://omok-online.onrender.com',   // ← 여기
  ...
};
```

- `http://` → `ws://`, `https://` → `wss://` 는 자동 변환되므로 `https://` 주소를 그대로 넣으면 됩니다.
- 비워 두면 “지금 페이지를 내려준 서버”를 쓰므로, 서버가 `client/` 를 함께 서빙하는 구성에서는 수정하지 않아도 됩니다.
- 무료 플랜은 15분 정도 놀면 잠들고, 첫 접속에 30초쯤 걸립니다. 그동안 화면에는
  `서버 깨우는 중… (무료 서버는 첫 접속에 30초쯤 걸려요)` 배지가 표시됩니다.
- 클라이언트만 따로(Cloudflare Pages 등) 올릴 때는 `SERVER_URL` 에 Render 주소를 꼭 넣어 주세요.

---

## 게임 규칙과 흐름

- 판: 15 × 15, **자유룰**(렌주룰·금지수 없음). 가로·세로·대각선으로 **5개 이상** 이으면 승리, 225칸이 다 차면 무승부.
- **방 3개 고정**: `대국방 01` · `02` · `03`.
  - 첫 번째 입장 = **흑(선공)**, 두 번째 입장 = **백**. 두 명이 차면 바로 시작합니다.
  - 새 대국에서는 흑/백을 바꿔 선공을 번갈아 가져갑니다.
- **나가기/연결 끊김**: 상대에게 알리고, 남은 사람은 새 상대를 기다립니다. 두 명 모두 없으면 방은 빈 판으로 돌아갑니다.
  연결이 끊긴 사람은 20초 동안 자리가 유지되어, 새로고침만 하면 같은 자리로 돌아옵니다.
- **서버가 판정의 기준**입니다. 클라이언트는 착수 요청만 보내고, 결과는 서버가 돌려준 상태로만 그립니다.
- **초대**: 방 안에서 `초대 링크` 를 누르면 `https://<주소>/?room=1` 형태의 링크가 복사됩니다(모바일은 공유 시트).
  링크로 들어오면 자동으로 그 방에 입장하고, 이미 두 명이면 안내 후 로비에 머뭅니다.

### 화면 조작

- 유효한 자리에 손가락/마우스를 올리면 **미리보기 돌(고스트)** 이 뜹니다. 누르면 그 자리에 놓입니다.
- `위에서 보기` ↔ `입체 시점` 으로 카메라를 바꿀 수 있습니다. 손끝으로 정확히 두고 싶을 때 `위에서 보기` 를 쓰세요.
- 마지막에 둔 돌에는 **빨간 점**, 이긴 5개(이상)에는 **금색 링**이 표시됩니다.
- `🔊 / 🔇` 로 돌 소리를 끄고 켤 수 있습니다(외부 음원 없이 Web Audio로 생성).

---

## 서버 프로토콜 (요약)

WebSocket 한 개로 로비와 대국을 함께 처리합니다. 경로는 `/ws`.

| 클라이언트 → 서버 | 설명 |
| --- | --- |
| `{t:'join', room:1, token:'...'}` | 방 입장 (같은 token 이면 원래 자리로 복귀) |
| `{t:'leave'}` | 방에서 나가기 |
| `{t:'move', x, y}` | 착수 (0~14) |
| `{t:'rematch', action:'request'\|'accept'\|'decline'}` | 새 대국 요청/수락/거절 |
| `{t:'ping'}` | 연결 유지 |

| 서버 → 클라이언트 | 설명 |
| --- | --- |
| `{t:'hello', rooms}` | 접속 직후 방 요약 |
| `{t:'lobby', rooms}` | 방 인원/상태/돌이 바뀔 때마다 전체 로비에 방송 |
| `{t:'joined', room, you}` | 입장 성공 (`you`: `black`\|`white`) |
| `{t:'state', room, stones, turn, status, winner, winLine, ...}` | 권한 있는 현재 판 상태 |
| `{t:'notice', kind, payload}` | 입장/퇴장/연결 끊김/재대국 요청 등 알림 |
| `{t:'move_rejected', code}` | `not_your_turn` · `occupied` · `not_playing` 등 |

HTTP: `GET /health` → `{ ok:true, rooms:[...], stats:{...} }`, `GET /api/rooms` → 방 요약 JSON.

---

## 검증

```bash
# 1) 규칙·방 로직 테스트 (브라우저에서 파일 열기)
tests/rooms.test.html        # 52개 검사 — 5목/6목/4목, 턴, 재대국, 재접속 유예 등

# 2) 실제 서버 + Chromium 으로 화면/동작 자동 검증 (Playwright 필요)
python3 tests/visual_check.py
#   → 로비·대국·승리·새 대국·초대·만원 방·2D 대체 판 확인 + downloads/omok-*.png 저장

# 3) Node 없이 클라이언트만 확인하고 싶을 때
python3 tests/mock_server.py 8765   # → http://localhost:8765
```

---

## 알아 둘 점

- `Lobby.png` · `Board.png` · `Omok.blend` · `build.py` · `Game.html` 은 **원본 그대로** 남겨 두었습니다(수정·삭제하지 않았습니다).
- 관전 기능은 없습니다. 세 번째 사람이 같은 방에 들어오면 안내 후 로비로 돌아갑니다.
- 무승부(225수) 판정은 구현되어 있지만, 실제 225수 대국으로 검증하지는 않았습니다.
- 사운드는 기기(모바일 브라우저)에서 직접 확인이 필요합니다. 처음 소리는 손가락으로 화면을 누른 뒤에 납니다.
