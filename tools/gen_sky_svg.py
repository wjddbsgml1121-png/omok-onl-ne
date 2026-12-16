#!/usr/bin/env python3
"""
오목당 v2 — sky.py 의 밤하늘/산 능선을 SVG 로 그대로 옮긴다.

원본: original_v2/Source_v2.zip 안의 sky.py (390×844 기준, 4배 슈퍼샘플)
  · 로비  h=425, 달(#ffdfa4)·새(#38435b)·산 능선 7겹(0.71배 축소)
  · 대국  h=215, 별·산 능선 7겹
글자·버튼은 HTML/CSS 로 그리므로 여기서는 배경(하늘·별·달·새·산)만 만든다.

    python3 tools/gen_sky_svg.py
  → client/assets/sky-lobby.svg, client/assets/sky-match.svg
"""
import math
import os
import random

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'client', 'assets')

MOUNTAIN_COLORS = ['#a47e82', '#745f74', '#49506b', '#2c405b', '#192f49', '#10233a', '#0b1829']


def build(lobby):
    random.seed(43)
    h = 425 if lobby else 215
    width = 390
    height = h + 25  # 산 폴리곤이 h+25 까지 내려온다 (sky.py 와 동일)
    y_scale = 0.71 if lobby else 1.0

    parts = []
    parts.append(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 390 {height}" '
                 f'preserveAspectRatio="none" width="390" height="{height}">')
    parts.append('<defs>')
    parts.append(f'<linearGradient id="sky" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="{h}">')
    # sky.py: t<.42 → (#10213c→#6f83a4), .42~.72 → (#6f83a4→#ffae79), 이후 #ffae79
    parts.append('<stop offset="0" stop-color="#10213c"/>')
    parts.append(f'<stop offset="{0.42:.4f}" stop-color="#6f83a4"/>')
    parts.append(f'<stop offset="{0.72:.4f}" stop-color="#ffae79"/>')
    parts.append('<stop offset="1" stop-color="#ffae79"/>')
    parts.append('</linearGradient>')
    parts.append('</defs>')

    # 바탕(맨 아래까지 #0b1829)
    parts.append(f'<rect x="0" y="0" width="{width}" height="{height}" fill="#0b1829"/>')
    # 하늘 그라디언트
    parts.append(f'<rect x="0" y="0" width="{width}" height="{h}" fill="url(#sky)"/>')

    # 별 80개: x∈[0,390], y∈[0,h*.45], 0.7×0.7 (r .35) #ddd6cd
    parts.append('<g fill="#ddd6cd">')
    for _ in range(80):
        x = random.random() * 390
        y = random.random() * h * 0.45
        parts.append(f'<rect x="{x - 0.35:.2f}" y="{y - 0.35:.2f}" width="0.7" height="0.7" rx="0.35"/>')
    parts.append('</g>')

    if lobby:
        # 보름달: box(249,123,313,187,32) → 중심 (281,155), 반지름 32
        parts.append('<circle cx="281" cy="155" r="32" fill="#ffdfa4"/>')
        # 새 세 마리
        parts.append('<g fill="none" stroke="#38435b" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">')
        for x, y, s in [(82, 179, 6), (96, 171, 4), (72, 165, 3)]:
            parts.append(f'<polyline points="{x - s},{y - 2} {x},{y + 1} {x + s},{y - 3}"/>')
        parts.append('</g>')

    # 산 능선 7겹 (sky.py 와 같은 난수 소비 순서)
    for k, c in enumerate(MOUNTAIN_COLORS):
        phase = random.random() * 6
        v = 0.0
        pts = []
        for x in range(391):
            v = v * 0.94 + random.uniform(-1.4, 1.4)
            y = h * (0.58 + k * 0.064 - 0.14 * abs(x - 195) / 195
                     + 0.049 * math.sin(x * 0.025 + phase)
                     + 0.019 * math.sin(x * 0.072 + phase)) + v
            pts.append((x, y * y_scale))
        d = 'M ' + ' L '.join(f'{x:.2f},{y:.2f}' for x, y in pts)
        d += f' L 390,{h + 25} L 0,{h + 25} Z'
        parts.append(f'<path d="{d}" fill="{c}"/>')

    parts.append('</svg>')
    return '\n'.join(parts) + '\n'


def main():
    os.makedirs(OUT, exist_ok=True)
    for lobby, name in [(True, 'sky-lobby.svg'), (False, 'sky-match.svg')]:
        svg = build(lobby)
        path = os.path.join(OUT, name)
        with open(path, 'w', encoding='utf-8') as f:
            f.write(svg)
        print('wrote', path, len(svg), 'bytes')


if __name__ == '__main__':
    main()
