#!/usr/bin/env python3
"""
오목당 v2 — 실제 Node 서버 + Chromium(Playwright) 시각·기능 검증

  LD_LIBRARY_PATH=/workspace/.libs/usr/lib/x86_64-linux-gnu python3 tests/visual_check.py

- server/src/index.js 를 PORT=8790 으로 띄운다.
- 데스크톱(1200×800) · 모바일(390×844) · 관전 모바일(390×844) 화면으로
  로비 → 입장 → 착수 → 채팅 → 무르기 → 관전 → 기권 → 새 대국 흐름을 실제 클릭/입력으로 확인한다.
- 스크린샷은 /workspace/downloads/omok-v2-*.png 로 저장한다.
"""
import functools
import http.server
import os
import socketserver
import subprocess
import sys
import threading
import time
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NODE = '/workspace/tools/node-v22.14.0-linux-x64/bin/node'
PORT = 8790
BASE = f'http://127.0.0.1:{PORT}'
OUT = '/workspace/downloads'

CHROME_ARGS = [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--enable-unsafe-swiftshader',
]

errors = []
checks = []


def check(name, ok, detail=''):
    checks.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (('  → ' + str(detail)) if detail else ''))


def wait_health(timeout=25):
    end = time.time() + timeout
    while time.time() < end:
        try:
            with urllib.request.urlopen(BASE + '/health', timeout=1) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.25)
    return False


def attach(page, tag):
    def on_error(err):
        errors.append(f'[{tag}] pageerror: {err}')

    def on_console(msg):
        if msg.type == 'error':
            errors.append(f'[{tag}] console: {msg.text}')

    page.on('pageerror', on_error)
    page.on('console', on_console)


def shot(page, name):
    path = os.path.join(OUT, name)
    # 소프트웨어 WebGL 로 여러 페이지를 띄울 때 Chromium 캡처가 가끔 실패한다 → 잠시 뒤 재시도
    last_err = None
    for _ in range(5):
        try:
            page.wait_for_timeout(120)
            page.screenshot(path=path)
            return path
        except Exception as err:
            last_err = err
            page.wait_for_timeout(600)
    raise last_err


def state_of(page):
    return page.evaluate('() => window.__omok.game.state')


def you_of(page):
    return page.evaluate('() => window.__omok.color')


def rect(page, selector):
    return page.evaluate("(sel) => { const n = document.querySelector(sel); if (!n) return null; const r = n.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width/2, cy: r.y + r.height/2}; }", selector)


def click_cell(page, x, y, wait=200):
    point = page.evaluate('([x, y]) => window.__omok.game.board.projectCell(x, y)', [x, y])
    page.mouse.click(point['x'], point['y'])
    page.wait_for_timeout(wait)


def place(page_a, page_b, x, y):
    """지금 차례인 쪽 화면에서 (x,y)를 클릭한다. 타이머로 차례가 넘어갔으면 맞는 쪽을 고른다."""
    before = len(state_of(page_a)['stones'])
    for _ in range(4):
        st = state_of(page_a)
        target = page_a if st['turn'] == you_of(page_a) else page_b
        click_cell(target, x, y, wait=40)
        try:
            page_a.wait_for_function(
                'n => window.__omok.game.state && window.__omok.game.state.stones.length >= n',
                arg=before + 1, timeout=1200)
            page_a.wait_for_timeout(60)
            if len(state_of(page_a)['stones']) == before + 1:
                return True
        except Exception:
            pass
        before = len(state_of(page_a)['stones'])
    return False


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass


def main():
    # 단위 테스트 페이지(/tests/rooms.test.html)를 서빙할 정적 서버
    handler = functools.partial(QuietHandler, directory=ROOT)
    httpd = socketserver.TCPServer(('127.0.0.1', 0), handler)
    test_port = httpd.server_address[1]
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    env = dict(os.environ)
    env['PATH'] = '/workspace/tools/node-v22.14.0-linux-x64/bin:' + env.get('PATH', '')
    env['PORT'] = str(PORT)
    server = subprocess.Popen(
        [NODE, os.path.join(ROOT, 'server', 'src', 'index.js')],
        cwd=os.path.join(ROOT, 'server'),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    try:
        if not wait_health():
            print('server log:', server.stdout.read() if server.stdout else '')
            raise SystemExit('서버가 뜨지 않았습니다')
        # health: 방 이름 확인
        with urllib.request.urlopen(BASE + '/health', timeout=3) as r:
            import json
            health = json.loads(r.read().decode('utf-8'))
        check('/health ok · version 2', health.get('ok') is True and health.get('version') == 2, health.get('version'))
        check('/health 방 이름', [x.get('name') for x in health.get('rooms', [])] == ['노을', '달빛', '새벽'],
              [x.get('name') for x in health.get('rooms', [])])

        with sync_playwright() as p:
            browser = p.chromium.launch(args=CHROME_ARGS)

            # ── 컨텍스트 ─────────────────────────────────────────
            desktop = browser.new_context(viewport={'width': 1200, 'height': 800}, device_scale_factor=1.5)
            desktop.grant_permissions(['clipboard-read', 'clipboard-write'], origin=BASE)
            page_d = desktop.new_page()          # 데스크톱 · B(백돌)
            attach(page_d, 'desktop')

            mobile = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=3,
                                         is_mobile=True, has_touch=True)
            page_m = mobile.new_page()           # 모바일 390×844 · A(흑돌)
            attach(page_m, 'mobile')

            spec = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                                       is_mobile=True, has_touch=True)
            page_s = spec.new_page()             # 모바일 관전자 C
            attach(page_s, 'spectator')

            extra = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
            page_e = extra.new_page()            # 방 2 대기자
            attach(page_e, 'extra')
            page_w = extra.new_page()            # 로비 구경꾼(실시간 카드 확인용)
            attach(page_w, 'watcher')

            # ── 1. 로비 (빈 방 3개) ──────────────────────────────
            page_d.goto(BASE + '/', wait_until='networkidle')
            page_d.wait_for_timeout(1800)
            shot(page_d, 'omok-v2-lobby-desktop.png')
            check('데스크톱 로비 렌더', page_d.is_visible('.room-row'))
            check('데스크톱 카드 3개', page_d.locator('.room-row').count() == 3)

            page_m.goto(BASE + '/', wait_until='networkidle')
            page_m.wait_for_timeout(2000)
            shot(page_m, 'omok-v2-lobby.png')
            check('모바일 로비: 방 이름 3개',
                  page_m.locator('.room-row .name').all_inner_texts() == ['노을', '달빛', '새벽'],
                  page_m.locator('.room-row .name').all_inner_texts())
            check('모바일 로비: 빈 방 표기',
                  page_m.locator('.room-row[data-room="1"] .st-label').inner_text() == '빈 방'
                  and page_m.locator('.room-row[data-room="1"] .st-count').inner_text() == '0 / 2'
                  and page_m.locator('.room-row[data-room="1"] .cta').inner_text() == '방 만들기')
            check('모바일 로비: 온라인 배지', page_m.get_attribute('#conn-lobby', 'data-status') == 'online',
                  page_m.get_attribute('#conn-lobby', 'data-status'))
            check('모바일 로비: 연결 문구', page_m.inner_text('#conn-lobby') == '온라인 연결됨', page_m.inner_text('#conn-lobby'))
            check('모바일 로비: 제목', '오' in page_m.inner_text('.title') and '목' in page_m.inner_text('.title')
                  and page_m.inner_text('.brand').replace(' ', '') == 'OMOKHOUSE', page_m.inner_text('.brand'))
            check('모바일 로비: 헤더 문구', page_m.inner_text('.panel-head h2') == '대국방'
                  and '15 × 15' in page_m.inner_text('.panel-meta') and '자유룰' in page_m.inner_text('.panel-meta'))
            overflow_x = page_m.evaluate('() => document.documentElement.scrollWidth > window.innerWidth + 1')
            overflow_y = page_m.evaluate('() => document.documentElement.scrollHeight > window.innerHeight + 1')
            check('모바일 로비: 가로/세로 넘침 없음', not overflow_x and not overflow_y, f'{overflow_x}/{overflow_y}')
            lobby_board = page_m.evaluate('() => window.__omok.lobby.board ? window.__omok.lobby.board.debug() : null')
            check('로비 3D 판 로드(기본 배치 14돌)', bool(lobby_board) and lobby_board.get('stones') == 14, lobby_board)
            sky_bg = page_m.evaluate("() => getComputedStyle(document.querySelector('.lobby-sky')).backgroundImage")
            check('로비 밤하늘 SVG 배경', 'sky-lobby.svg' in sky_bg, sky_bg[:60])

            # 모바일 로비 레이아웃 기준(390×844): 첫 줄 버튼 x 258..364, y 중심 506
            r1 = rect(page_m, '.room-row[data-room="1"] .cta')
            check('로비: 참가 버튼 크기/위치', abs(r1['w'] - 106) <= 1 and abs(r1['h'] - 42) <= 1
                  and abs(r1['x'] - 258) <= 1.5 and abs(r1['cy'] - 506) <= 2.5, r1)
            hr = rect(page_m, '.lobby-hero')
            check('로비: 히어로 높이 50dvh', abs(hr['h'] - 422) <= 1, hr['h'])

            # ── 2. A(모바일) 방 1 입장 → 대기 ────────────────────
            page_m.click('.room-row[data-room="1"]')
            page_m.wait_for_timeout(1500)
            check('A 대국 화면 입장', page_m.is_visible('#screen-game'))
            check('A 방 제목', page_m.inner_text('#game-room') == '노을 · 대국방 01', page_m.inner_text('#game-room'))
            check('A 상대 카드: 대기 중...', page_m.inner_text('#opp-name') == '대기 중...', page_m.inner_text('#opp-name'))
            check('A 차례 배너: 상대 입장 대기 중', page_m.inner_text('#turn-text') == '상대 입장 대기 중', page_m.inner_text('#turn-text'))
            check('A 대기 중: 무르기/기권 비활성', page_m.is_disabled('#btn-undo') and page_m.is_disabled('#btn-resign'))
            check('A 대기 중: 채팅 가능', not page_m.is_disabled('#btn-chat'))
            shot(page_m, 'omok-v2-match-waiting.png')

            # 로비(B 화면)에서 1번 방이 '대기 중 1/2 · 참가하기'로 바뀌는지
            check('로비 B: 1번 방 대기 중으로 갱신',
                  page_d.get_attribute('.room-row[data-room="1"]', 'data-status') == 'waiting'
                  and page_d.inner_text('.room-row[data-room="1"] .st-label') == '대기 중'
                  and page_d.locator('.room-row[data-room="1"] .st-count').inner_text() == '1 / 2'
                  and page_d.locator('.room-row[data-room="1"] .cta').inner_text() == '참가하기',
                  page_d.inner_text('.room-row[data-room="1"]'))

            # ── 3. B(데스크톱) 입장 → 대국 시작 ─────────────────
            page_d.click('.room-row[data-room="1"]')
            page_d.wait_for_timeout(1600)
            check('B 대국 화면 입장', page_d.is_visible('#screen-game'))
            check('B 방 제목', page_d.inner_text('#game-room') == '노을 · 대국방 01', page_d.inner_text('#game-room'))
            check('A 미 카드: 나 · 흑돌', page_m.inner_text('#me-name') == '나' and page_m.inner_text('#me-color') == '흑돌',
                  page_m.inner_text('#me-name') + ' ' + page_m.inner_text('#me-color'))
            check('A 상대 카드: 달빛 · 백돌', page_m.inner_text('#opp-name') == '달빛' and page_m.inner_text('#opp-color') == '백돌',
                  page_m.inner_text('#opp-name') + ' ' + page_m.inner_text('#opp-color'))
            check('B 미 카드: 나 · 백돌', page_d.inner_text('#me-name') == '나' and page_d.inner_text('#me-color') == '백돌')
            check('B 상대 카드: 노을 · 흑돌', page_d.inner_text('#opp-name') == '노을' and page_d.inner_text('#opp-color') == '흑돌',
                  page_d.inner_text('#opp-name') + ' ' + page_d.inner_text('#opp-color'))
            check('A 차례 배너: 내 차례입니다', page_m.inner_text('#turn-text') == '내 차례입니다', page_m.inner_text('#turn-text'))
            check('B 차례 배너: 상대 차례입니다', page_d.inner_text('#turn-text') == '상대 차례입니다', page_d.inner_text('#turn-text'))
            check('A(흑) 타이머 00:0x · 상대 타이머 --:--',
                  page_m.inner_text('#me-timer').startswith('00:0') and page_m.inner_text('#opp-timer') == '--:--',
                  page_m.inner_text('#me-timer') + ' / ' + page_m.inner_text('#opp-timer'))
            check('B(백) 상대 타이머 00:0x · 내 타이머 --:--',
                  page_d.inner_text('#opp-timer').startswith('00:0') and page_d.inner_text('#me-timer') == '--:--',
                  page_d.inner_text('#opp-timer') + ' / ' + page_d.inner_text('#me-timer'))
            st = state_of(page_m)
            check('9초 턴 타이머 규칙 유지', st['turnTimeoutMs'] == 9000, st['turnTimeoutMs'])

            # ── 4. 대국 화면 기준 위치 (Match.png 390×844) ──────
            card_opp = rect(page_m, '#card-opp')
            card_me = rect(page_m, '#card-me')
            board_r = rect(page_m, '#board-host')
            banner_r = rect(page_m, '#turn-text')
            actions_r = rect(page_m, '.game-actions')
            check('Match: 상대 카드 위치/크기', abs(card_opp['x'] - 17) <= 1 and abs(card_opp['y'] - 107) <= 2
                  and abs(card_opp['w'] - 356) <= 1.5 and abs(card_opp['h'] - 72) <= 1, card_opp)
            check('Match: 내 카드 위치/크기', abs(card_me['x'] - 17) <= 1 and abs(card_me['y'] - 622) <= 2.5
                  and abs(card_me['h'] - 72) <= 1, card_me)
            check('Match: 판 크기/위치 (364 정사각)', abs(board_r['w'] - 364) <= 1.5 and abs(board_r['h'] - 364) <= 1.5
                  and abs(board_r['x'] - 13) <= 1 and abs(board_r['y'] - 219) <= 3, board_r)
            check('Match: 차례 배너 y≈730', abs(banner_r['cy'] - 730) <= 6, banner_r)
            check('Match: 하단 버튼 y≈765 · 높이 46 · 아래 여백 33', abs(actions_r['y'] - 765) <= 4
                  and abs(rect(page_m, '#btn-undo')['h'] - 46) <= 1 and abs(actions_r['h'] - 79) <= 1.5, actions_r)
            btns = page_m.locator('.act-btn').all_inner_texts()
            check('Match: 하단 버튼 3개 (무르기·채팅·기권)', [b.strip() for b in btns] == ['무르기', '채팅', '기권'], btns)
            check('Match: 기본 시점 top', page_m.evaluate('() => window.__omok.game.board.getView()') == 'top')
            sky2 = page_m.evaluate("() => getComputedStyle(document.querySelector('.game-sky')).backgroundImage")
            check('대국 밤하늘 SVG 배경', 'sky-match.svg' in sky2, sky2[:60])

            # ── 5. 착수 10수 (Match.png 느낌의 국면) ──────────────
            moves = [(7, 7), (8, 8), (8, 7), (9, 8), (9, 7), (10, 8), (7, 9), (10, 9), (9, 9), (6, 8)]
            ok_moves = 0
            for (x, y) in moves:
                if place(page_m, page_d, x, y):
                    ok_moves += 1
            st = state_of(page_m)
            check('착수 10수 반영', len(st['stones']) == 10, f'{ok_moves} placed / stones={len(st["stones"])}')
            check('마지막 수는 백', st['lastMove'] and st['lastMove']['c'] == 'white', st.get('lastMove'))
            page_m.wait_for_timeout(700)
            shot(page_m, 'omok-v2-match.png')
            shot(page_d, 'omok-v2-match-desktop.png')

            # 타이머 감소 확인 (지금 차례 쪽 타이머가 00:0x)
            st = state_of(page_m)
            active_sel = '#me-timer' if st['turn'] == you_of(page_m) else '#opp-timer'
            t1 = page_m.inner_text(active_sel)
            page_m.wait_for_timeout(1200)
            t2 = page_m.inner_text(active_sel)
            st2 = state_of(page_m)
            if st2['turn'] == st['turn']:
                check('차례 타이머 감소', t1.startswith('00:0') and t2.startswith('00:0') and t2 <= t1, f'{t1} → {t2}')
            else:
                check('차례 타이머 감소(시간 초과로 차례 넘어감)', True, f'{t1} → turn {st["turn"]}→{st2["turn"]}')
            check('비활성 카드 타이머 --:--',
                  (page_m.inner_text('#me-timer') if st2['turn'] != you_of(page_m) else page_m.inner_text('#opp-timer')) == '--:--')

            # ── 6. 채팅 ──────────────────────────────────────────
            page_d.click('#btn-chat')
            page_d.wait_for_timeout(350)
            check('B 채팅 서랍 열림', 'is-open' in page_d.get_attribute('#chat-drawer', 'class'))
            page_d.fill('#chat-input', '좋은 수네요!')
            page_d.click('#chat-send')
            page_d.wait_for_timeout(450)
            check('B 채팅 전송 후 입력창 비움', page_d.input_value('#chat-input') == '')
            check('A: 안 읽은 채팅 점 표시', page_m.is_visible('#chat-dot'))
            page_m.click('#btn-chat')
            page_m.wait_for_timeout(450)
            check('A 채팅 서랍 열림', 'is-open' in page_m.get_attribute('#chat-drawer', 'class'))
            check('A: 채팅 수신(달빛)', '좋은 수네요!' in page_m.inner_text('#chat-list') and '달빛' in page_m.inner_text('#chat-list'),
                  page_m.inner_text('#chat-list'))
            check('A: 채팅 열면 안 읽은 점 사라짐', not page_m.is_visible('#chat-dot'))
            # XSS: 태그가 아니라 글자로만 보여야 한다
            xss_text = '<img src=x onerror="window.__xss=1">'
            page_m.fill('#chat-input', xss_text)
            page_m.click('#chat-send')
            page_m.wait_for_timeout(450)
            check('XSS: 스크립트 실행 안 됨', page_m.evaluate('() => window.__xss === undefined'))
            check('XSS: 채팅 목록에 img 태그 없음', page_m.locator('#chat-list img').count() == 0)
            check('XSS: 원문이 글자로 표시', xss_text in page_m.inner_text('#chat-list'))
            page_m.fill('#chat-input', '반갑습니다!')
            page_m.click('#chat-send')
            page_m.wait_for_timeout(450)
            page_m.wait_for_timeout(200)
            shot(page_m, 'omok-v2-chat.png')
            check('B: A 답장 수신', '반갑습니다!' in page_d.inner_text('#chat-list'), page_d.inner_text('#chat-list'))
            check('채팅 120자 상한 속성', page_m.get_attribute('#chat-input', 'maxlength') == '120')
            page_m.click('#chat-close')
            page_d.click('#chat-close')
            page_m.wait_for_timeout(350)

            # ── 7. 무르기 ────────────────────────────────────────
            st = state_of(page_m)
            before = len(st['stones'])
            if st['turn'] == you_of(page_m):
                req_page, resp_page = page_m, page_d
            else:
                req_page, resp_page = page_d, page_m
            req_color = you_of(req_page)
            req_page.click('#btn-undo')
            req_page.wait_for_timeout(600)
            check('무르기 요청 중 버튼 문구', '요청' in req_page.inner_text('#btn-undo'), req_page.inner_text('#btn-undo'))
            st_pending = state_of(req_page)
            expected_pop = 2 if st_pending['turn'] == req_color else 1
            check('상대에게 무르기 요청 대화상자',
                  resp_page.is_visible('#overlay') and resp_page.inner_text('#dialog-title') == '무르기 요청'
                  and resp_page.inner_text('#dialog-primary') == '수락' and resp_page.inner_text('#dialog-secondary') == '거절',
                  resp_page.inner_text('#dialog-title'))
            if req_page is page_m:
                shot(page_d, 'omok-v2-undo.png')
            else:
                shot(page_m, 'omok-v2-undo.png')
            resp_page.click('#dialog-primary')
            resp_page.wait_for_timeout(700)
            st_after = state_of(page_m)
            check(f'무르기 수락: 마지막 돌 {expected_pop}개 제거', len(st_after['stones']) == before - expected_pop,
                  f'{before} → {len(st_after["stones"])} (pop {expected_pop})')
            check('무르기 수락: 요청자 차례로 복귀', st_after['turn'] == req_color, st_after['turn'])
            check('무르기 수락: 요청 정리', st_after['undoRequest'] is None)
            check('무르기 수락: 9초 시계 재시작', isinstance(st_after['turnDeadline'], (int, float)))
            check('무르기 뒤 대화상자 닫힘', not page_m.is_visible('#overlay') and not page_d.is_visible('#overlay'))

            # ── 8. 관전자 ────────────────────────────────────────
            page_e.goto(BASE + '/', wait_until='networkidle')
            page_e.wait_for_timeout(900)
            page_e.click('.room-row[data-room="2"]')   # 방 2에 대기자 1명
            page_e.wait_for_timeout(1000)

            page_w.goto(BASE + '/', wait_until='networkidle')
            page_w.wait_for_timeout(2200)
            check('로비: 1번 방 대국 중 2/2 관전하기',
                  page_w.get_attribute('.room-row[data-room="1"]', 'data-status') == 'playing'
                  and page_w.inner_text('.room-row[data-room="1"] .st-label') == '대국 중'
                  and page_w.locator('.room-row[data-room="1"] .st-count').inner_text() == '2 / 2'
                  and page_w.locator('.room-row[data-room="1"] .cta').inner_text() == '관전하기',
                  page_w.inner_text('.room-row[data-room="1"]'))
            check('로비: 2번 방 대기 중 1/2 참가하기',
                  page_w.get_attribute('.room-row[data-room="2"]', 'data-status') == 'waiting'
                  and page_w.inner_text('.room-row[data-room="2"] .st-label') == '대기 중'
                  and page_w.locator('.room-row[data-room="2"] .cta').inner_text() == '참가하기')
            check('로비: 3번 방 빈 방 0/2',
                  page_w.get_attribute('.room-row[data-room="3"]', 'data-status') == 'empty')
            live_board = page_w.evaluate('() => window.__omok.lobby.board ? window.__omok.lobby.board.debug() : null')
            check('로비 3D 판이 실제 대국 돌 반영', bool(live_board) and live_board.get('stones') == 8,
                  live_board)
            shot(page_w, 'omok-v2-lobby-live.png')

            page_s.goto(BASE + '/', wait_until='networkidle')
            page_s.wait_for_timeout(1400)
            page_s.click('.room-row[data-room="1"]')   # 관전하기
            page_s.wait_for_timeout(1500)
            check('C 관전 입장', page_s.is_visible('#screen-game') and you_of(page_s) == 'spectator', you_of(page_s))
            check('C 배너: 관전 중입니다', page_s.inner_text('#turn-text') == '관전 중입니다', page_s.inner_text('#turn-text'))
            check('C 카드: 백돌 달빛 / 흑돌 노을',
                  page_s.inner_text('#opp-name') == '달빛' and page_s.inner_text('#opp-color') == '백돌'
                  and page_s.inner_text('#me-name') == '노을' and page_s.inner_text('#me-color') == '흑돌',
                  page_s.inner_text('#opp-name') + page_s.inner_text('#me-name'))
            check('C: 무르기/기권 비활성 · 채팅 가능',
                  page_s.is_disabled('#btn-undo') and page_s.is_disabled('#btn-resign') and not page_s.is_disabled('#btn-chat'))
            st_spec = state_of(page_s)
            st_main = state_of(page_m)
            check('C: 실시간 판 반영', len(st_spec['stones']) == len(st_main['stones']), (len(st_spec['stones']), len(st_main['stones'])))
            # 관전자는 둘 수 없다
            before_n = len(st_main['stones'])
            click_cell(page_s, 2, 2, wait=350)
            check('C: 착수 시도해도 돌이 늘지 않음', len(state_of(page_m)['stones']) == before_n)
            check('C: 착수 거절 토스트', '관전' in page_s.inner_text('#toast'), page_s.inner_text('#toast'))
            # 관전자 채팅
            page_s.click('#btn-chat')
            page_s.wait_for_timeout(400)
            page_s.fill('#chat-input', '멋진 대국!')
            page_s.click('#chat-send')
            page_s.wait_for_timeout(500)
            page_s.click('#chat-close')
            page_s.wait_for_timeout(300)
            page_m.click('#btn-chat')
            page_m.wait_for_timeout(450)
            check('A: 관전자 채팅 수신', '멋진 대국!' in page_m.inner_text('#chat-list')
                  and '관전자' in page_m.inner_text('#chat-list'), page_m.inner_text('#chat-list'))
            page_m.click('#chat-close')
            page_m.wait_for_timeout(300)
            shot(page_s, 'omok-v2-spectate.png')

            # ── 9. ⋯ 메뉴 · 시점 · 소리 · 초대 링크 ──────────────
            page_m.click('#btn-menu')
            page_m.wait_for_timeout(250)
            check('메뉴 열림', page_m.is_visible('#menu-pop'))
            check('메뉴 항목 3개',
                  page_m.inner_text('#menu-invite') == '초대 링크 복사'
                  and page_m.inner_text('#menu-view') == '입체 시점'
                  and page_m.inner_text('#menu-sound') == '효과음 끄기',
                  [page_m.inner_text('#menu-invite'), page_m.inner_text('#menu-view'), page_m.inner_text('#menu-sound')])
            shot(page_m, 'omok-v2-menu.png')
            page_m.click('#menu-view')
            page_m.wait_for_timeout(900)
            check('입체 시점 전환', page_m.evaluate('() => window.__omok.game.board.getView()') == 'iso')
            shot(page_m, 'omok-v2-match-iso.png')
            page_m.click('#btn-menu')
            page_m.wait_for_timeout(200)
            check('시점 버튼 라벨이 위에서 보기로', page_m.inner_text('#menu-view') == '위에서 보기', page_m.inner_text('#menu-view'))
            page_m.click('#menu-view')
            page_m.wait_for_timeout(700)
            check('위에서 보기 복귀', page_m.evaluate('() => window.__omok.game.board.getView()') == 'top')
            page_m.click('#btn-menu')
            page_m.wait_for_timeout(200)
            page_m.click('#menu-sound')
            page_m.wait_for_timeout(200)
            check('효과음 끄기', page_m.inner_text('#menu-sound') == '효과음 켜기', page_m.inner_text('#menu-sound'))
            page_m.click('#menu-sound')
            page_m.wait_for_timeout(200)
            check('효과음 다시 켜기', page_m.inner_text('#menu-sound') == '효과음 끄기', page_m.inner_text('#menu-sound'))
            page_m.click('#btn-menu')
            page_m.wait_for_timeout(200)

            page_d.click('#btn-menu')
            page_d.wait_for_timeout(200)
            page_d.click('#menu-invite')
            page_d.wait_for_timeout(500)
            clip = page_d.evaluate('() => navigator.clipboard.readText().catch(() => "")')
            check('초대 링크 복사 (?room=1)', '?room=1' in clip, clip)
            check('초대 링크 복사 토스트', '복사' in page_d.inner_text('#toast'), page_d.inner_text('#toast'))

            # ── 10. 기권 → 결과 ──────────────────────────────────
            page_m.click('#btn-resign')
            page_m.wait_for_timeout(300)
            check('기권 확인 대화상자', page_m.is_visible('#overlay') and page_m.inner_text('#dialog-title') == '기권하시겠어요?',
                  page_m.inner_text('#dialog-title'))
            check('기권 버튼 문구', page_m.inner_text('#dialog-primary') == '기권하기' and page_m.inner_text('#dialog-secondary') == '취소')
            shot(page_m, 'omok-v2-resign.png')
            page_m.click('#dialog-primary')
            page_m.wait_for_timeout(900)
            check('기권 → A 패배 표시', page_m.inner_text('#dialog-title') == '패배', page_m.inner_text('#dialog-title'))
            check('기권 → A 결과 문구 (백 승 · 기권)', '백 승 · 기권' in page_m.inner_text('#dialog-sub'), page_m.inner_text('#dialog-sub'))
            check('기권 → B 승리 표시', page_d.inner_text('#dialog-title') == '승리!', page_d.inner_text('#dialog-title'))
            check('기권 → B 결과 문구', '백 승 · 기권' in page_d.inner_text('#dialog-sub'), page_d.inner_text('#dialog-sub'))
            check('결과 대화상자 버튼: 새 대국 / 로비로',
                  page_d.inner_text('#dialog-primary') == '새 대국' and page_d.inner_text('#dialog-secondary') == '로비로',
                  page_d.inner_text('#dialog-primary') + ' / ' + page_d.inner_text('#dialog-secondary'))
            page_d.wait_for_timeout(300)
            shot(page_d, 'omok-v2-win.png')
            shot(page_m, 'omok-v2-win-mobile.png')
            check('관전자 C: 결과 표시(백 승)', page_s.inner_text('#dialog-title') == '백 승', page_s.inner_text('#dialog-title'))
            check('관전자 C: 새 대국 버튼 없음', page_s.is_hidden('#dialog-primary') and page_s.inner_text('#dialog-secondary') == '로비로')
            shot(page_s, 'omok-v2-spectate-result.png')
            # 관전자 나가기 → 로비 (새 대국을 시작하기 전에)
            page_s.click('#dialog-secondary')     # 로비로
            page_s.wait_for_timeout(900)
            check('관전자 로비로 나가기', page_s.is_visible('#screen-lobby') and page_s.is_hidden('#screen-game'))
            check('관전자 로비 카드 갱신: 1번 방 대국 중 2/2',
                  page_s.get_attribute('.room-row[data-room="1"]', 'data-status') == 'playing')

            # ── 11. 새 대국 (흑/백 교대) ─────────────────────────
            page_d.click('#dialog-primary')   # 새 대국 요청
            page_d.wait_for_timeout(500)
            check('새 대국 요청 취소 버튼', page_d.inner_text('#dialog-primary') == '요청 취소', page_d.inner_text('#dialog-primary'))
            check('A: 상대가 새 대국 요청 대화상자', page_m.inner_text('#dialog-title') == '상대가 새 대국을 요청했어요',
                  page_m.inner_text('#dialog-title'))
            page_m.click('#dialog-primary')   # 수락
            page_m.wait_for_timeout(900)
            st_new = state_of(page_m)
            check('새 대국: 빈 판·흑 차례', len(st_new['stones']) == 0 and st_new['turn'] == 'black' and st_new['status'] == 'playing',
                  (len(st_new['stones']), st_new['turn'], st_new['status']))
            check('새 대국: A는 백으로 교대', you_of(page_m) == 'white', you_of(page_m))
            check('새 대국: B는 흑으로 교대', you_of(page_d) == 'black', you_of(page_d))
            check('새 대국: A 카드 백돌 / 상대 흑돌',
                  page_m.inner_text('#me-color') == '백돌' and page_m.inner_text('#opp-color') == '흑돌'
                  and page_m.inner_text('#opp-name') == '노을', page_m.inner_text('#me-color') + page_m.inner_text('#opp-color'))
            check('새 대국: A 배너 상대 차례입니다', page_m.inner_text('#turn-text') == '상대 차례입니다', page_m.inner_text('#turn-text'))
            check('새 대국: B 배너 내 차례입니다', page_d.inner_text('#turn-text') == '내 차례입니다', page_d.inner_text('#turn-text'))
            check('새 대국: 채팅 기록 초기화', page_m.locator('#chat-list .chat-msg').count() == 0)
            page_m.wait_for_timeout(400)
            shot(page_m, 'omok-v2-new-game.png')

            # ── 12. 2D 대체 판 (?fallback=1) ─────────────────────
            page_2d = extra.new_page()
            attach(page_2d, 'fallback')
            page_2d.goto(BASE + '/?fallback=1&room=2', wait_until='networkidle')
            page_2d.wait_for_timeout(1600)
            check('2D 대체 판 입장', page_2d.is_visible('#screen-game'))
            check('2D 판 kind', page_2d.evaluate('() => window.__omok.game.board.kind') == '2d')
            page_2d.click('#btn-menu')
            page_2d.wait_for_timeout(200)
            check('2D: 시점 버튼 비활성 (2D 시점)', page_2d.inner_text('#menu-view') == '2D 시점' and page_2d.is_disabled('#menu-view'))
            page_2d.click('#btn-menu')
            page_2d.wait_for_timeout(200)
            page_2d.wait_for_timeout(300)
            shot(page_2d, 'omok-v2-2d.png')
            # 2D 판에서도 착수된다 (page_e 가 흑으로 대기 중)
            placed = False
            for (mx, my) in [(7, 7), (8, 8), (6, 6), (9, 9)]:
                before2d = len(state_of(page_2d)['stones'])
                st2d = state_of(page_2d)
                target = page_2d if st2d['turn'] == you_of(page_2d) else page_e
                click_cell(target, mx, my, wait=250)
                try:
                    page_2d.wait_for_function(
                        'n => window.__omok.game.state && window.__omok.game.state.stones.length >= n',
                        arg=before2d + 1, timeout=1200)
                    placed = True
                    break
                except Exception:
                    pass
            check('2D 판 착수 반영', placed and len(state_of(page_2d)['stones']) >= 1, len(state_of(page_2d)['stones']))

            # ── 14. 규칙/방 로직 테스트 페이지 ────────────────────
            test_page = extra.new_page()
            attach(test_page, 'unit')
            test_page.goto(f'http://127.0.0.1:{test_port}/tests/rooms.test.html', wait_until='networkidle')
            test_page.wait_for_timeout(2000)
            result = test_page.evaluate('() => window.__testResult || null')
            if result:
                check(f"규칙/방 테스트 {result['pass']}통과 {result['fail']}실패", result['fail'] == 0,
                      [l for l in result['lines'] if l.startswith('✘')][:5])
            else:
                check('규칙/방 테스트 실행', False, 'window.__testResult 없음')
            test_page.screenshot(path=os.path.join(OUT, 'omok-v2-unit-tests.png'), full_page=True)

            # ── 15. 가로 모드 (915×412) ──────────────────────────
            landscape = browser.new_context(viewport={'width': 915, 'height': 412}, device_scale_factor=2,
                                            is_mobile=True, has_touch=True)
            page_l = landscape.new_page()
            attach(page_l, 'landscape')
            page_l.goto(BASE + '/', wait_until='networkidle')
            page_l.wait_for_timeout(1500)
            overflow = page_l.evaluate('() => document.documentElement.scrollWidth > window.innerWidth + 1')
            check('가로 모드 로비 가로 넘침 없음', not overflow, overflow)
            shot(page_l, 'omok-v2-lobby-landscape.png')
            page_l.click('.room-row[data-room="3"]')
            page_l.wait_for_timeout(1400)
            check('가로 모드 대국 화면', page_l.is_visible('#screen-game'))
            shot(page_l, 'omok-v2-match-landscape.png')
            landscape.close()

            # ── 16. 데스크톱 로비(살아 있는 방들) 최종 컷 ────────
            lobby_d = desktop.new_page()
            attach(lobby_d, 'lobby-desktop-live')
            lobby_d.goto(BASE + '/', wait_until='networkidle')
            lobby_d.wait_for_timeout(2200)
            shot(lobby_d, 'omok-v2-lobby-live-desktop.png')
            check('데스크톱 로비: 1번 방 대국 중 2/2',
                  lobby_d.get_attribute('.room-row[data-room="1"]', 'data-status') == 'playing'
                  and lobby_d.locator('.room-row[data-room="1"] .cta').inner_text() == '관전하기')

            browser.close()
    finally:
        server.terminate()
        try:
            server.wait(timeout=5)
        except Exception:
            server.kill()
        httpd.shutdown()
        print('server stopped')

    print('\n=== 오류 로그 ===')
    print('\n'.join(errors) if errors else '없음')
    failed = [c for c in checks if not c[1]]
    print(f'\n=== 결과: {len(checks) - len(failed)}/{len(checks)} 통과 ===')
    if failed:
        sys.exit(1)


if __name__ == '__main__':
    main()
