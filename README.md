# 🎲 오목당 (Omok Online) v2

15 × 15 · 자유룰 · 2인 온라인 오목. 밤하늘과 산 능선, 단풍나무 3D 판 위에서 친구와 링크 한 줄로 바로 한 판 둡니다.
Blender v2 디자인(`original_v2/Lobby_v2.png` · `Match.png` · `Omok_v2.blend` · `Source_v2.zip`)을 웹으로 옮겼습니다.

| 로비 | 대국 (위에서 보기) | 채팅 · 무르기 · 관전 |
| --- | --- | --- |
| `대국방` 01 노을 · 02 달빛 · 03 새벽 | 카드 타이머 · 빨간 마지막 수 점 | 서랍 채팅 · 무르기 요청/수락 · 관전자 |

---

## 빠르게 실행하기

Node.js 20 이상이 필요합니다.

```bash
cd server
npm install
npm start
# → http://localhost:8080
```

서버가 `client/` 폴더를 함께 서빙합니다. 같은 와이파이의 휴대폰에서는 `http://<PC IP>:8080` 으로 접속해 같이 둘 수 있습니다.

---

## 폴더 구조

```
omok-online/
├── client/                 # 프런트엔드 (빌드 없이 그대로 배포 가능)
│   ├── index.html
│   ├── config.js           # ★ 배포 후 서버 주소 한 줄만 수정
│   ├── assets/
│   │   ├── sky-lobby.svg   # sky.py 의 로비 밤하늘(달·새·산 7겹) — tools/gen_sky_svg.py 로 생성
│   │   └── sky-match.svg   # 대국 밤하늘(별·산 7겹)
│   ├── styles/
│   │   ├── base.css        # 색·타이포·연결 배지·토스트
│   │   ├── lobby.css       # 로비 (Lobby_v2.png 기준)
│   │   └── game.css        # 대국 (Match.png 기준) · 채팅 서랍 · 대화상자
│   └── js/
│       ├── main.js         # 화면 전환 · 서버 메시지 연결 (관전자 포함)
│       ├── net.js          # WebSocket 연결 · 자동 재연결 · wss 변환
│       ├── lobby.js        # 대국방 목록 · 로비 3D 판(활성 방 돌 반영)
│       ├── board3d.js      # Three.js 3D 판 — 대국(위/입체) + 로비(눕힌 판·탁자)
│       ├── board2d.js      # WebGL 불가 시 대체 판 (?fallback=1)
│       ├── gameview.js     # 카드·타이머·무르기/채팅/기권·결과·메뉴
│       ├── audio.js        # 돌 놓는 소리 (Web Audio, 파일 없음)
│       └── ui.js           # 토스트 · 연결 배지 · 방/돌 이름
├── server/
│   ├── src/
│   │   ├── index.js        # Express + ws, /health, /api/rooms, 정적 서빙
│   │   ├── rooms.js        # 방 3개 관리 (입장/관전/착수/무르기/채팅/기권/재대국/퇴장)
│   │   └── omok.js         # 15×15 오목 규칙 (5개 이상 = 승리)
│   └── render.yaml
├── tests/
│   ├── unit.test.js        # 대국방 로직 단위 테스트 (Node)
│   ├── server.test.js      # 실제 서버 + WebSocket 통합 테스트 (Node)
│   ├── rooms.test.html     # 규칙·방 로직 테스트 (브라우저에서 열기)
│   ├── visual_check.py     # 실제 서버 + Chromium(Playwright) 시각·기능 검증
│   └── mock_server.py      # Node 없이 클라이언트만 볼 때 쓰는 대역 서버
├── tools/
│   └── gen_sky_svg.py      # sky.py → client/assets/sky-*.svg
└── original/ · original_v2/ (원본 디자인 — 수정하지 않음)
```

---

## 게임 규칙과 흐름

- 판: 15 × 15, **자유룰**(렌주룰·금지수 없음). 가로·세로·대각선으로 **5개 이상** 이으면 승리, 225칸이 다 차면 무승부.
- **대국방 3개 고정**: `01 노을` · `02 달빛` · `03 새벽`.
  - `빈 방 0 / 2` → `방 만들기`, `대기 중 1 / 2` → `참가하기` (첫 입장 = **흑 선공**, 두 번째 = **백**), `대국 중 2 / 2` → `관전하기`.
  - 새 대국에서는 흑/백을 바꿔 선공을 번갈아 가져갑니다.
- **관전**: 2/2 인 방에 들어가면 `관전자`로 입장합니다. 실시간 판·타이머·채팅을 받고 채팅도 보낼 수 있지만, 착수·무르기·기권은 할 수 없습니다.
- **차례 시계**: 한 수마다 **9초**. 시간이 지나면 차례가 자동으로 넘어갑니다. `00:09` 카운트다운이 3초 이하에서 빨갛게 깜빡입니다.
- **무르기**: `무르기` 를 누르면 상대에게 요청 대화상자가 뜹니다(수락/거절). 상대 차례이면 내가 방금 둔 1개, 내 차례이면 상대가 둔 돌까지 2개를 되돌려 요청자 차례로 돌아오고 9초 시계가 새로 시작됩니다. 협의 중에는 시계가 멈춥니다.
- **채팅**: 최근 40개를 방에 보관, 메시지는 최대 120자, 항상 `textContent` 로만 그립니다. 서랍이 닫혀 있을 때 새 메시지가 오면 `채팅` 버튼에 빨간 점이 붙습니다.
- **기권**: 확인 대화상자(`기권하시겠어요?`) 뒤 `{t:'resign'}` → 즉시 상대 승리, 결과 대화상자(`새 대국` / `로비로`).
- **나가기/연결 끊김**: 연결이 끊긴 사람은 20초 동안 자리가 유지되어, 새로고침하면 같은 자리로 돌아옵니다. 마지막 사람이 나가면 관전자도 로비로 돌아갑니다.
- **초대**: `⋯` 메뉴 → `초대 링크 복사` → `https://<주소>/?room=1` 링크. 링크로 들어오면 그 방에 바로 입장(자리가 차 있으면 관전)합니다.
- `⋯` 메뉴에서 `입체 시점 / 위에서 보기` 와 `효과음 켜기/끄기` 를 바꿀 수 있습니다.

---

## 서버 프로토콜 (요약)

WebSocket 한 개로 로비와 대국을 함께 처리합니다. 경로는 `/ws`.

| 클라이언트 → 서버 | 설명 |
| --- | --- |
| `{t:'join', room:1, token:'...'}` | 입장 (자리가 없으면 관전자, 같은 token 이면 원래 자리) |
| `{t:'leave'}` | 방에서 나가기 (관전자 포함) |
| `{t:'move', x, y}` | 착수 (0~14) |
| `{t:'undo_request'}` | 무르기 요청 (한 번 더 보내면 취소) |
| `{t:'undo_response', accept:true\|false}` | 상대의 무르기 요청 수락/거절 |
| `{t:'chat', text}` | 채팅 (최대 120자) |
| `{t:'resign'}` | 기권 |
| `{t:'rematch', action:'request'\|'accept'\|'decline'}` | 새 대국 요청/수락/거절 |
| `{t:'ping'}` | 연결 유지 |

| 서버 → 클라이언트 | 설명 |
| --- | --- |
| `{t:'hello', rooms}` | 접속 직후 방 요약 |
| `{t:'lobby', rooms}` | 방 인원/상태/돌이 바뀔 때마다 전체 로비에 방송 |
| `{t:'joined', room, name, you, spectator}` | 입장 성공 (`you`: `black`\|`white`\|`spectator`) |
| `{t:'state', room, name, names, you, stones, turn, status, winner, finishReason, winLine, undoRequest, chat, rematch, seats, turnDeadline, ...}` | 권한 있는 현재 판 상태 |
| `{t:'chat', room, message:{id, from, name, text, ts}}` | 방 안 전체(관전자 포함)에게 채팅 방송 |
| `{t:'notice', kind, room, payload}` | `joined` · `left` · `disconnected` · `reconnected` · `turn_timeout` · `undo_request` · `undo_response` · `undo_cancelled` · `resigned` · `room_closed` · `rematch_*` · `taken_over` |
| `{t:'move_rejected'}` / `{t:'undo_rejected'}` / `{t:'resign_failed'}` / `{t:'rematch_failed'}` | 거절 사유 코드 |

HTTP: `GET /health` → `{ ok:true, version:2, rooms:[{id, name, count, spectators, status, ...}], stats:{...} }`, `GET /api/rooms` → 방 요약 JSON.

---

## 검증

```bash
NODE=/workspace/tools/node-v22.14.0-linux-x64/bin/node

# 1) 대국방 로직 단위 테스트 (Node, 124개 검사)
$NODE tests/unit.test.js

# 2) 실제 서버 + WebSocket 통합 테스트 (Node, 66개 검사)
$NODE tests/server.test.js

# 3) 실제 서버 + Chromium(Playwright) 시각·기능 검증 (112개 검사)
LD_LIBRARY_PATH=/workspace/.libs/usr/lib/x86_64-linux-gnu python3 tests/visual_check.py
#   → 로비(데스크톱/모바일) · 대국 · 채팅 · 무르기 · 관전 · 메뉴 · 입체 시점 · 기권/승리 · 새 대국
#     · 2D 대체 판 · 가로 모드 확인 + /workspace/downloads/omok-v2-*.png 저장

# 4) 규칙·방 로직 테스트 (브라우저에서 파일 열기)
tests/rooms.test.html

# 5) Node 없이 클라이언트만 확인하고 싶을 때
python3 tests/mock_server.py 8765   # → http://localhost:8765
```

---

## 알아 둘 점

- `Lobby.png` · `Board.png` · `Omok.blend` · `build.py` · `Game.html` 과 `original_v2/` 는 **원본 그대로** 남겨 두었습니다.
- 로비 3D 판은 돌이 가장 많은 방의 국면을 비춥니다. 모든 방이 비어 있으면 Blender 로비 씬과 같은 기본 배치 14돌을 보여 줍니다.
- 사운드는 기기(모바일 브라우저)에서 직접 확인이 필요합니다. 처음 소리는 손가락으로 화면을 누른 뒤에 납니다.
- 무승부(225수) 판정은 구현되어 있지만, 실제 225수 대국으로 검증하지는 않았습니다.
