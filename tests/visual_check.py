#!/usr/bin/env python3
"""
오목당 — 실제 Node 서버 + Chromium(Playwright)으로 화면·동작을 검증한다.

  python3 tests/visual_check.py

- server/src/index.js 를 PORT=8790 으로 띄우고
- 데스크톱(1200×800)·모바일(412×915) 두 화면으로 접속해
- 로비 → 입장 → 착수 → 승리 → 새 대국 → 시점 전환 → 초대 링크 흐름을 실제 클릭으로 확인하고
- 스크린샷을 /workspace/downloads/omok-*.png 로 저장한다.
"""
import functools
import http.server
import os
import socketserver
import subprocess
import sys
import threading
import time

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
    import urllib.request
    end = time.time() + timeout
    while time.time() < end:
        try:
            with urllib.request.urlopen(BASE + '/health', timeout=1) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.3)
    return False


def attach(page, tag):
    def on_error(err):
        errors.append(f'[{tag}] pageerror: {err}')

    def on_console(msg):
        if msg.type == 'error':
            errors.append(f'[{tag}] console: {msg.text}')

    page.on('pageerror', on_error)
    page.on('console', on_console)


def click_cell(page, x, y, wait=260):
    point = page.evaluate('([x, y]) => window.__omok.game.board.projectCell(x, y)', [x, y])
    page.mouse.click(point['x'], point['y'])
    page.wait_for_timeout(wait)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass


def main():
    # 테스트 페이지(/tests/rooms.test.html)를 서빙할 정적 서버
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
        print('server up')

        with sync_playwright() as p:
            browser = p.chromium.launch(args=CHROME_ARGS)

            # ── 데스크톱: 로비 ─────────────────────────────────────
            desktop = browser.new_context(viewport={'width': 1200, 'height': 800}, device_scale_factor=1.5)
            page_a = desktop.new_page()
            attach(page_a, 'desktop')
            page_a.goto(BASE + '/', wait_until='networkidle')
            page_a.wait_for_timeout(1400)
            page_a.screenshot(path=f'{OUT}/omok-lobby-desktop.png')
            check('데스크톱 로비 렌더', page_a.is_visible('.room-card'))
            check('온라인 배지', page_a.get_attribute('#conn-lobby', 'data-status') == 'online',
                  page_a.get_attribute('#conn-lobby', 'data-status'))
            check('카드 3개', page_a.locator('.room-card').count() == 3)
            check('1번 방 상태 empty', page_a.get_attribute('.room-card[data-room="1"]', 'data-status') == 'empty')

            # ── 모바일: 로비 ───────────────────────────────────────
            mobile = browser.new_context(viewport={'width': 412, 'height': 915}, device_scale_factor=2,
                                         is_mobile=True, has_touch=True)
            page_b = mobile.new_page()
            attach(page_b, 'mobile')
            page_b.goto(BASE + '/', wait_until='networkidle')
            page_b.wait_for_timeout(1200)
            page_b.screenshot(path=f'{OUT}/omok-lobby-mobile.png')

            # 로비에 머무는 관찰자 — 미니 판이 실시간으로 채워지는지 확인용
            watcher = browser.new_context(viewport={'width': 1200, 'height': 800}, device_scale_factor=1.5)
            page_w = watcher.new_page()
            attach(page_w, 'watcher')
            page_w.goto(BASE + '/', wait_until='networkidle')
            page_w.wait_for_timeout(1000)

            # ── A 입장 (방 1) ──────────────────────────────────────
            page_a.click('.room-card[data-room="1"]')
            page_a.wait_for_timeout(1400)
            check('A 대국방 01 입장', page_a.is_visible('#screen-game'))
            check('A는 흑', '흑' in page_a.inner_text('#chip-black'))
            page_a.screenshot(path=f'{OUT}/omok-game-waiting.png')
            check('대기 안내 문구', page_a.is_visible('#board-hint'))
            check('로비 카드가 1/2로 갱신', page_b.get_attribute('.room-card[data-room="1"]', 'data-status') == 'waiting',
                  page_b.get_attribute('.room-card[data-room="1"]', 'data-status'))

            # ── B가 초대 링크로 입장 ───────────────────────────────
            page_b.goto(BASE + '/?room=1', wait_until='networkidle')
            page_b.wait_for_timeout(1800)
            check('B 자동 입장', page_b.is_visible('#screen-game'), page_b.inner_text('#turn-text'))
            check('B는 백', page_b.inner_text('#chip-white').startswith('백'))
            check('A 화면 내 차례', '내 차례' in page_a.inner_text('#turn-text'), page_a.inner_text('#turn-text'))
            check('B 화면 상대 차례', '상대 차례' in page_b.inner_text('#turn-text'), page_b.inner_text('#turn-text'))
            page_a.wait_for_timeout(500)
            page_a.screenshot(path=f'{OUT}/omok-game-start.png')

            # ── 실제 클릭으로 대국 ────────────────────────────────
            moves = [(7, 7), (2, 2), (8, 8), (3, 2), (9, 9), (4, 2), (10, 10), (5, 2)]
            for i, (x, y) in enumerate(moves):
                target = page_a if i % 2 == 0 else page_b
                click_cell(target, x, y)
            state = page_a.evaluate('() => window.__omok.game.state')
            check('착수 8수 반영', len(state['stones']) == 8, len(state['stones']))
            check('마지막 수는 백', state['lastMove']['c'] == 'white', state['lastMove'])
            page_a.wait_for_timeout(300)
            page_a.screenshot(path=f'{OUT}/omok-game-playing.png')
            page_b.screenshot(path=f'{OUT}/omok-game-mobile-playing.png')

            # 로비 카드의 미니 판에 실제 돌이 그려지는지
            sig = page_w.evaluate('() => (window.__omok.lobby.cards.get(1) || {}).signature')
            check('로비 미니 판에 8수 반영', bool(sig) and sig.count(',') >= 8, sig)
            check('로비 카드가 대국 중으로 갱신',
                  page_w.get_attribute('.room-card[data-room="1"]', 'data-status') == 'playing',
                  page_w.get_attribute('.room-card[data-room="1"]', 'data-status'))
            page_w.wait_for_timeout(400)
            page_w.screenshot(path=f'{OUT}/omok-lobby-live.png')
            watcher.close()

            # 고스트(미리보기 돌)
            ghost_point = page_a.evaluate('([x, y]) => window.__omok.game.board.projectCell(x, y)', [11, 11])
            page_a.mouse.move(ghost_point['x'], ghost_point['y'])
            page_a.wait_for_timeout(500)
            page_a.screenshot(path=f'{OUT}/omok-game-ghost.png')

            # ── 위에서 보기 ──────────────────────────────────────
            page_a.click('#btn-view')
            page_a.wait_for_timeout(1000)
            check('시점 전환 버튼 라벨', page_a.inner_text('#btn-view') == '입체 시점', page_a.inner_text('#btn-view'))
            check('보드 시점 top', page_a.evaluate('() => window.__omok.game.board.getView()') == 'top')
            page_a.screenshot(path=f'{OUT}/omok-game-topview.png')
            page_a.click('#btn-view')
            page_a.wait_for_timeout(900)
            check('입체 시점 복귀', page_a.evaluate('() => window.__omok.game.board.getView()') == 'iso')

            # ── 흑 5목 승리 ──────────────────────────────────────
            click_cell(page_a, 11, 11, wait=700)
            state = page_a.evaluate('() => window.__omok.game.state')
            check('흑 승리 판정', state['winner'] == 'black', state['winner'])
            check('승리 줄 5개', len(state['winLine']) == 5, len(state['winLine']))
            check('결과 시트 표시', page_a.is_visible('#sheet'))
            check('결과 문구', '승리' in page_a.inner_text('#sheet-title'), page_a.inner_text('#sheet-title'))
            check('B는 패배 표시', '패배' in page_b.inner_text('#sheet-title'), page_b.inner_text('#sheet-title'))
            page_a.wait_for_timeout(1400)
            page_a.screenshot(path=f'{OUT}/omok-game-win.png')
            page_b.wait_for_timeout(300)
            page_b.screenshot(path=f'{OUT}/omok-game-win-mobile.png')
            # 캡처 도중 WebGL 컨텍스트가 잃어버려 빈 화면이 찍히는 경우가 있어 한 번 더 찍는다.
            page_a.wait_for_timeout(900)
            page_a.screenshot(path=f'{OUT}/omok-game-win.png')

            # ── 새 대국 요청/수락 ─────────────────────────────────
            page_a.click('#sheet-primary')
            page_a.wait_for_timeout(600)
            check('A 요청 취소 버튼', '요청 취소' in page_a.inner_text('#sheet-primary'), page_a.inner_text('#sheet-primary'))
            check('B 수락 버튼', page_b.inner_text('#sheet-primary') == '수락', page_b.inner_text('#sheet-primary'))
            page_b.screenshot(path=f'{OUT}/omok-game-rematch-request.png')
            page_b.click('#sheet-primary')
            page_b.wait_for_timeout(1000)
            after = page_a.evaluate('() => window.__omok.game.state')
            check('새 대국 빈 판', len(after['stones']) == 0, len(after['stones']))
            check('새 대국 흑 차례', after['turn'] == 'black', after['turn'])
            check('흑/백 교대 (A가 백)', page_a.evaluate('() => window.__omok.color') == 'white',
                  page_a.evaluate('() => window.__omok.color'))
            page_a.screenshot(path=f'{OUT}/omok-game-new-game.png')

            # ── 초대 링크 복사 ────────────────────────────────────
            desktop.grant_permissions(['clipboard-read', 'clipboard-write'])
            page_a.click('#btn-invite')
            page_a.wait_for_timeout(800)
            clip = page_a.evaluate('() => navigator.clipboard.readText().catch(() => "")')
            check('초대 링크 복사', '?room=1' in clip, clip)
            check('복사 토스트', '복사' in page_a.inner_text('#toast'), page_a.inner_text('#toast'))

            # ── 만원 방 입장 시도 ─────────────────────────────────
            third = browser.new_context(viewport={'width': 412, 'height': 915}, device_scale_factor=2)
            page_c = third.new_page()
            attach(page_c, 'third')
            page_c.goto(BASE + '/?room=1', wait_until='networkidle')
            page_c.wait_for_timeout(1700)
            check('만원 방은 로비로', page_c.is_visible('#screen-lobby'))
            check('만원 안내 토스트', '이미 대국 중' in page_c.inner_text('#toast'), page_c.inner_text('#toast'))
            page_c.screenshot(path=f'{OUT}/omok-lobby-full.png')

            # ── 2D 대체 판 ────────────────────────────────────────
            page_d = third.new_page()
            attach(page_d, 'fallback')
            page_d.goto(BASE + '/?fallback=1&room=2', wait_until='networkidle')
            page_d.wait_for_timeout(1600)
            check('2D 판으로 입장', page_d.is_visible('#screen-game'))
            check('2D 시점 표시', page_d.inner_text('#btn-view') == '2D 시점', page_d.inner_text('#btn-view'))
            page_d.screenshot(path=f'{OUT}/omok-game-2d.png')

            # ── 가로 모드(갤럭시 S25 울트라 가로) ────────────────
            landscape = browser.new_context(viewport={'width': 915, 'height': 412}, device_scale_factor=2,
                                            is_mobile=True, has_touch=True)
            page_e = landscape.new_page()
            attach(page_e, 'landscape')
            page_e.goto(BASE + '/', wait_until='networkidle')
            page_e.wait_for_timeout(1200)
            overflow = page_e.evaluate('() => document.documentElement.scrollWidth > window.innerWidth + 1')
            check('가로 모드 로비 가로 넘침 없음', not overflow, overflow)
            page_e.screenshot(path=f'{OUT}/omok-lobby-landscape.png')
            page_e.click('.room-card[data-room="3"]')
            page_e.wait_for_timeout(1500)
            check('가로 모드 대국 화면', page_e.is_visible('#screen-game'))
            page_e.screenshot(path=f'{OUT}/omok-game-landscape.png')
            landscape.close()

            # ── 규칙/방 로직 테스트 페이지 ────────────────────────
            test_page = third.new_page()
            attach(test_page, 'unit')
            test_page.goto(f'http://127.0.0.1:{test_port}/tests/rooms.test.html', wait_until='networkidle')
            test_page.wait_for_timeout(2500)
            result = test_page.evaluate('() => window.__testResult || null')
            if result:
                check(f"규칙/방 테스트 {result['pass']}통과 {result['fail']}실패", result['fail'] == 0,
                      [l for l in result['lines'] if l.startswith('✘')][:5])
                for line in result['lines']:
                    if line.startswith('✘'):
                        print('  ', line)
            else:
                check('규칙/방 테스트 실행', False, 'window.__testResult 없음')
            test_page.screenshot(path=f'{OUT}/omok-unit-tests.png', full_page=True)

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
    print(f"\n=== 결과: {len(checks) - len(failed)}/{len(checks)} 통과 ===")
    if failed:
        sys.exit(1)


if __name__ == '__main__':
    main()
