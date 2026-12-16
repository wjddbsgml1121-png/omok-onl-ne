#!/usr/bin/env python3
"""
오목당 — 로컬 검증용 대역 서버 (Node 없이 클라이언트를 확인할 때만 사용)

실제 서버(server/src/index.js)와 같은 프로토콜/같은 규칙을 파이썬으로 옮긴 것이다.
  · client/ 정적 파일을 함께 서빙한다 → http://localhost:8765 로 바로 접속
  · 실제 배포에는 쓰지 않는다. (Render 배포는 server/ 의 Node 서버를 쓴다)

실행:  python3 tests/mock_server.py [port]
"""
import asyncio
import json
import os
import sys
import time

from aiohttp import web, WSMsgType

SIZE = 15
COLORS = ('black', 'white')
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CLIENT_DIR = os.path.join(ROOT, 'client')
GRACE_MS = 20000


def other(color):
    return 'white' if color == 'black' else 'black'


class Room:
    def __init__(self, rid):
        self.id = rid
        self.seats = {'black': None, 'white': None}
        self.reset()

    def reset(self):
        self.board = [[0] * SIZE for _ in range(SIZE)]
        self.move_count = 0
        self.turn = 'black'
        self.winner = None
        self.win_line = []
        self.last_move = None
        self.rematch = None
        count = self.count()
        self.status = 'playing' if count == 2 else 'waiting' if count == 1 else 'empty'

    def count(self):
        return sum(1 for c in COLORS if self.seats[c])

    def color_of(self, token):
        for c in COLORS:
            seat = self.seats[c]
            if seat and seat['token'] == token:
                return c
        return None

    def stones(self):
        out = []
        for y in range(SIZE):
            for x in range(SIZE):
                v = self.board[y][x]
                if v:
                    out.append({'x': x, 'y': y, 'c': 'black' if v == 1 else 'white'})
        return out

    def summary(self):
        return {
            'id': self.id,
            'count': self.count(),
            'status': self.status,
            'turn': self.turn,
            'moveCount': self.move_count,
            'winner': self.winner,
            'stones': self.stones(),
        }

    def winning_line(self, x, y, color):
        value = 1 if color == 'black' else 2
        for dx, dy in ((1, 0), (0, 1), (1, 1), (1, -1)):
            line = [{'x': x, 'y': y}]
            for sign in (1, -1):
                step = 1
                while True:
                    cx, cy = x + dx * sign * step, y + dy * sign * step
                    if not (0 <= cx < SIZE and 0 <= cy < SIZE):
                        break
                    if self.board[cy][cx] != value:
                        break
                    if sign == 1:
                        line.append({'x': cx, 'y': cy})
                    else:
                        line.insert(0, {'x': cx, 'y': cy})
                    step += 1
            if len(line) >= 5:
                return line
        return None

    def state_for(self, token):
        seats = {}
        for c in COLORS:
            seat = self.seats[c]
            seats[c] = {'connected': seat['connected']} if seat else None
        return {
            't': 'state',
            'room': self.id,
            'you': self.color_of(token),
            'count': self.count(),
            'status': self.status,
            'turn': self.turn,
            'stones': self.stones(),
            'moveCount': self.move_count,
            'lastMove': self.last_move,
            'winner': self.winner,
            'winLine': self.win_line,
            'rematch': {'requestedBy': self.rematch},
            'seats': seats,
        }


class Hub:
    def __init__(self):
        self.rooms = {i: Room(i) for i in (1, 2, 3)}
        self.sockets = {}      # token -> ws
        self.clients = {}      # ws -> {'token':..., 'room':...}

    def summaries(self):
        return [self.rooms[i].summary() for i in sorted(self.rooms)]

    async def send(self, ws, message):
        if ws is None or ws.closed:
            return
        try:
            await ws.send_str(json.dumps(message, ensure_ascii=False))
        except Exception:
            pass

    async def broadcast_lobby(self):
        payload = {'t': 'lobby', 'rooms': self.summaries()}
        for ws in list(self.sockets.values()):
            await self.send(ws, payload)

    async def send_state(self, room):
        for c in COLORS:
            seat = room.seats[c]
            if not seat:
                continue
            await self.send(self.sockets.get(seat['token']), room.state_for(seat['token']))

    async def notice(self, room, kind, payload):
        message = {'t': 'notice', 'kind': kind, 'room': room.id, 'payload': payload}
        for c in COLORS:
            seat = room.seats[c]
            if seat:
                await self.send(self.sockets.get(seat['token']), message)

    async def changed(self, room):
        await self.send_state(room)
        await self.broadcast_lobby()

    def find_room(self, token):
        for room in self.rooms.values():
            if room.color_of(token):
                return room
        return None

    async def remove_seat(self, room, color, expired=False, quiet=False):
        seat = room.seats[color]
        if not seat:
            return
        if seat.get('timer'):
            seat['timer'].cancel()
        room.seats[color] = None
        room.reset()
        await self.changed(room)
        if not quiet:
            await self.notice(room, 'expired' if expired else 'left', {'color': color})

    async def leave(self, token):
        room = self.find_room(token)
        if not room:
            return
        color = room.color_of(token)
        await self.remove_seat(room, color)

    async def disconnect(self, token):
        room = self.find_room(token)
        if not room:
            return
        color = room.color_of(token)
        seat = room.seats[color]
        if not seat or not seat['connected']:
            return
        seat['connected'] = False
        await self.changed(room)
        await self.notice(room, 'disconnected', {'color': color, 'graceMs': GRACE_MS})

        async def expire():
            await asyncio.sleep(GRACE_MS / 1000)
            if room.seats.get(color) is seat:
                await self.remove_seat(room, color, expired=True)

        seat['timer'] = asyncio.create_task(expire())

    async def join(self, room_id, token):
        room = self.rooms.get(int(room_id))
        if not room:
            return {'ok': False, 'code': 'bad_room'}
        for other_room in self.rooms.values():
            if other_room is not room and other_room.color_of(token):
                await self.remove_seat(other_room, other_room.color_of(token), quiet=True)

        existing = room.color_of(token)
        if existing:
            seat = room.seats[existing]
            was = seat['connected']
            if seat.get('timer'):
                seat['timer'].cancel()
                seat['timer'] = None
            seat['connected'] = True
            if room.status != 'finished':
                n = room.count()
                room.status = 'playing' if n == 2 else 'waiting' if n == 1 else 'empty'
            await self.changed(room)
            if not was:
                await self.notice(room, 'reconnected', {'color': existing})
            return {'ok': True, 'color': existing, 'resumed': True, 'room': room.id}

        free = 'black' if not room.seats['black'] else ('white' if not room.seats['white'] else None)
        if not free:
            return {'ok': False, 'code': 'full', 'room': room.id}
        room.seats[free] = {'token': token, 'connected': True, 'timer': None}
        if room.status == 'finished':
            room.reset()
        else:
            n = room.count()
            room.status = 'playing' if n == 2 else 'waiting' if n == 1 else 'empty'
        await self.changed(room)
        await self.notice(room, 'joined', {'color': free})
        return {'ok': True, 'color': free, 'resumed': False, 'room': room.id}

    async def move(self, token, x, y):
        room = self.find_room(token)
        if not room:
            return {'ok': False, 'code': 'not_in_room'}
        color = room.color_of(token)
        if room.status != 'playing' or room.count() != 2:
            return {'ok': False, 'code': 'not_playing'}
        if room.turn != color:
            return {'ok': False, 'code': 'not_your_turn'}
        if not (isinstance(x, int) and isinstance(y, int) and 0 <= x < SIZE and 0 <= y < SIZE):
            return {'ok': False, 'code': 'out_of_range'}
        if room.board[y][x] != 0:
            return {'ok': False, 'code': 'occupied'}
        room.board[y][x] = 1 if color == 'black' else 2
        room.move_count += 1
        room.last_move = {'x': x, 'y': y, 'c': color}
        line = room.winning_line(x, y, color)
        if line:
            room.winner = color
            room.win_line = line
            room.status = 'finished'
        elif room.move_count >= SIZE * SIZE:
            room.winner = 'draw'
            room.win_line = []
            room.status = 'finished'
        else:
            room.turn = other(color)
        await self.changed(room)
        return {'ok': True}

    async def rematch(self, token, action):
        room = self.find_room(token)
        if not room:
            return {'ok': False, 'code': 'not_in_room'}
        color = room.color_of(token)
        if room.status == 'playing':
            return {'ok': False, 'code': 'in_progress'}
        if action == 'decline':
            room.rematch = None
            await self.changed(room)
            await self.notice(room, 'rematch_declined', {'color': color})
            return {'ok': True}
        if room.count() < 2:
            room.reset()
            await self.changed(room)
            return {'ok': True}
        if room.rematch and room.rematch != color:
            room.seats['black'], room.seats['white'] = room.seats['white'], room.seats['black']
            room.reset()
            await self.changed(room)
            await self.notice(room, 'rematch_started', {'color': color})
            return {'ok': True}
        if room.rematch == color and action == 'request':
            room.rematch = None
            await self.changed(room)
            return {'ok': True}
        room.rematch = color
        await self.changed(room)
        await self.notice(room, 'rematch_request', {'color': color})
        return {'ok': True}


HUB = Hub()


async def health(request):
    return web.json_response({
        'ok': True,
        'status': 'ok',
        'service': 'omok-online-mock',
        'uptime': int(time.time()),
        'rooms': HUB.summaries(),
    })


async def websocket_handler(request):
    ws = web.WebSocketResponse(heartbeat=25)
    await ws.prepare(request)
    meta = {'token': None, 'room': None}
    HUB.clients[ws] = meta
    await HUB.send(ws, {'t': 'hello', 'rooms': HUB.summaries(), 'serverTime': int(time.time() * 1000)})

    async for msg in ws:
        if msg.type != WSMsgType.TEXT:
            continue
        try:
            data = json.loads(msg.data)
        except Exception:
            await HUB.send(ws, {'t': 'error', 'code': 'bad_json'})
            continue
        kind = data.get('t')

        if kind == 'ping':
            await HUB.send(ws, {'t': 'pong', 'serverTime': int(time.time() * 1000)})
        elif kind == 'join':
            token = data.get('token') or meta['token']
            if not token:
                continue
            # 새 소켓 등록을 먼저 (join 직후 state를 받을 수 있게)
            prev = HUB.sockets.get(token)
            if prev is not None and prev is not ws:
                await HUB.send(prev, {'t': 'notice', 'kind': 'taken_over', 'room': meta['room']})
                await prev.close(code=4001)
            HUB.sockets[token] = ws
            meta['token'] = token
            result = await HUB.join(data.get('room'), token)
            if not result.get('ok'):
                await HUB.send(ws, {'t': 'join_failed', 'code': result['code'], 'room': data.get('room'), 'rooms': HUB.summaries()})
                continue
            meta['room'] = result['room']
            await HUB.send(ws, {
                't': 'joined',
                'room': result['room'],
                'you': result['color'],
                'resumed': result.get('resumed', False),
                'graceMs': GRACE_MS,
                'rooms': HUB.summaries(),
            })
            room = HUB.rooms[result['room']]
            await HUB.send(ws, room.state_for(token))
        elif kind == 'leave':
            if meta['token']:
                await HUB.leave(meta['token'])
            meta['room'] = None
        elif kind == 'move':
            if not meta['token']:
                continue
            result = await HUB.move(meta['token'], data.get('x'), data.get('y'))
            if not result.get('ok'):
                await HUB.send(ws, {'t': 'move_rejected', 'code': result['code'], 'x': data.get('x'), 'y': data.get('y')})
        elif kind == 'rematch':
            if not meta['token']:
                continue
            result = await HUB.rematch(meta['token'], data.get('action', 'request'))
            if not result.get('ok'):
                await HUB.send(ws, {'t': 'rematch_failed', 'code': result['code']})
        else:
            await HUB.send(ws, {'t': 'error', 'code': 'unknown_type'})

    token = meta.get('token')
    HUB.clients.pop(ws, None)
    if token and HUB.sockets.get(token) is ws:
        HUB.sockets.pop(token, None)
        await HUB.disconnect(token)
    return ws


def make_app():
    app = web.Application()
    app.router.add_get('/health', health)
    app.router.add_get('/api/rooms', lambda r: web.json_response({'rooms': HUB.summaries()}))
    app.router.add_get('/ws', websocket_handler)
    app.router.add_static('/', CLIENT_DIR, show_index=True)
    return app


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    print(f'[omok-mock] http://localhost:{port}  (client={CLIENT_DIR})')
    web.run_app(make_app(), host='0.0.0.0', port=port, print=None)
