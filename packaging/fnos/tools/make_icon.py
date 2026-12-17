#!/usr/bin/env python3
"""生成 H3 Studio 的高清飞牛应用图标（纯 Python，无 Pillow 依赖）。

风格：深碳黑渐变底圆角图标，内嵌电影胶片光环 + 声波律动 + 琥珀金/青蓝光晕 "H3" 视觉标识。
支持输出 512/256/64 等任意正方形 PNG（通过 2x 超采样抗锯齿）。
"""

from __future__ import annotations

import math
import struct
import sys
import zlib
from pathlib import Path


def clamp(x: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return lo if x < lo else (hi if x > hi else x)


def smoothstep(e0: float, e1: float, x: float) -> float:
    t = clamp((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def mix(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def sd_rounded_box(px: float, py: float, bx: float, by: float, r: float) -> float:
    qx = abs(px) - bx + r
    qy = abs(py) - by + r
    return math.hypot(max(qx, 0.0), max(qy, 0.0)) + min(max(qx, qy), 0.0) - r


def sd_segment(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    pax, pay = px - ax, py - ay
    bax, bay = bx - ax, by - ay
    denom = bax * bax + bay * bay
    h = clamp((pax * bax + pay * bay) / denom) if denom > 0 else 0.0
    return math.hypot(pax - bax * h, pay - bay * h)


def sd_right_semicircle(px: float, py: float, cx: float, cy: float, r: float) -> float:
    """右半圆弧的精确平滑 SDF（x >= cx 为圆弧，x < cx 平滑过渡到上下端点，无阶跃）。"""
    dx = px - cx
    dy = py - cy
    if dx >= 0.0:
        return abs(math.hypot(dx, dy) - r)
    return min(math.hypot(dx, dy - r), math.hypot(dx, dy + r))


def sd_h3_glyph(x: float, y: float) -> float:
    """在归一化 [-1, 1] 坐标内绘制锐利现代的 'H3' 几何字形 SDF。"""
    d = 1e9
    t = 0.060
    # H 在左侧
    d = min(d, sd_segment(x, y, -0.46, -0.26, -0.46, 0.20) - t)
    d = min(d, sd_segment(x, y, -0.10, -0.26, -0.10, 0.20) - t)
    d = min(d, sd_segment(x, y, -0.46, -0.03, -0.10, -0.03) - (t * 0.88))

    # 3 在右侧：精确上下右半圆弧 + 横杠，无任何硬裁剪
    d_top = sd_right_semicircle(x, y, 0.27, -0.145, 0.115) - (t * 0.88)
    d_bot = sd_right_semicircle(x, y, 0.27, 0.085, 0.115) - (t * 0.88)
    d_h1 = sd_segment(x, y, 0.13, -0.260, 0.27, -0.260) - (t * 0.88)
    d_h2 = sd_segment(x, y, 0.19, -0.030, 0.27, -0.030) - (t * 0.86)
    d_h3 = sd_segment(x, y, 0.13, 0.200, 0.27, 0.200) - (t * 0.88)
    d = min(d, d_top, d_bot, d_h1, d_h2, d_h3)
    return d


def sd_audio_bars(x: float, y: float) -> float:
    """底部立体声波纹条（代表 Video + Stereo Audio）。"""
    bars = [
        (-0.42, 0.035),
        (-0.30, 0.075),
        (-0.18, 0.110),
        (-0.06, 0.060),
        (0.06, 0.095),
        (0.18, 0.120),
        (0.30, 0.070),
        (0.42, 0.040),
    ]
    cy = 0.49
    d = 1e9
    for bx, half_h in bars:
        d = min(d, sd_segment(x, y, bx, cy - half_h, bx, cy + half_h) - 0.026)
    return d


def sample_pixel(u: float, v: float) -> tuple[float, float, float, float]:
    """u, v in [-1, 1] -> (r, g, b, a) in [0, 1]."""
    # 外层圆角矩形（类似 macOS / fnOS 图标比例）
    box_d = sd_rounded_box(u, v, 0.90, 0.90, 0.26)
    alpha = 1.0 - smoothstep(-0.012, 0.012, box_d)
    if alpha <= 0.001:
        return (0.0, 0.0, 0.0, 0.0)

    # 深邃碳黑渐变底色 + 左上微青蓝/右下微琥珀金摄影棚光晕
    t_diag = clamp((u + v + 1.8) / 3.6)
    r = mix(0.055, 0.095, t_diag)
    g = mix(0.068, 0.082, t_diag)
    b = mix(0.115, 0.130, t_diag)

    # 顶左电青光晕
    g1 = math.exp(-((u + 0.45) ** 2 + (v + 0.55) ** 2) * 2.2)
    r += 0.06 * g1
    g += 0.28 * g1
    b += 0.42 * g1

    # 右下琥珀金电影光晕
    g2 = math.exp(-((u - 0.50) ** 2 + (v - 0.50) ** 2) * 2.0)
    r += 0.46 * g2
    g += 0.24 * g2
    b += 0.05 * g2

    # 细微金属内描边
    ring = 1.0 - smoothstep(0.0, 0.025, abs(box_d + 0.032))
    r = mix(r, 0.35, ring * 0.32)
    g = mix(g, 0.42, ring * 0.32)
    b = mix(b, 0.55, ring * 0.32)

    # 顶部轻微高光条
    top_spec = math.exp(-((v + 0.86) ** 2) * 180.0) * smoothstep(0.75, 0.2, abs(u))
    r += 0.20 * top_spec
    g += 0.25 * top_spec
    b += 0.32 * top_spec

    # 胶片/镜头微弱背景光环
    lens_d = abs(math.hypot(u, v + 0.04) - 0.64)
    lens_ring = (1.0 - smoothstep(0.0, 0.018, lens_d)) * 0.16
    r += 0.35 * lens_ring
    g += 0.65 * lens_ring
    b += 0.90 * lens_ring

    # 主字形 H3（明亮暖白到琥珀金渐变 + 轻微发光）
    dg = sd_h3_glyph(u, v)
    glow = math.exp(-max(dg, 0.0) * 14.0) * 0.22
    r += 0.95 * glow
    g += 0.62 * glow
    b += 0.22 * glow

    glyph_mask = 1.0 - smoothstep(-0.014, 0.014, dg)
    if glyph_mask > 0.0:
        gt = clamp((u + 0.55) / 1.1)
        gr = mix(0.96, 1.00, gt)
        gg = mix(0.98, 0.82, gt)
        gb = mix(1.00, 0.48, gt)
        r = mix(r, gr, glyph_mask)
        g = mix(g, gg, glyph_mask)
        b = mix(b, gb, glyph_mask)

    # 底部声波条（青蓝到琥珀渐变）
    db = sd_audio_bars(u, v)
    bar_mask = 1.0 - smoothstep(-0.012, 0.012, db)
    if bar_mask > 0.0:
        bt = clamp((u + 0.45) / 0.90)
        br = mix(0.22, 0.98, bt)
        bg = mix(0.84, 0.64, bt)
        bb = mix(0.96, 0.24, bt)
        r = mix(r, br, bar_mask)
        g = mix(g, bg, bar_mask)
        b = mix(b, bb, bar_mask)

    return (clamp(r), clamp(g), clamp(b), alpha)


def render_png(size: int) -> bytes:
    rows = bytearray()
    # 2x2 supersampling
    offsets = ((-0.25, -0.25), (0.25, -0.25), (-0.25, 0.25), (0.25, 0.25))
    inv = 2.0 / size
    for y in range(size):
        rows.append(0)  # PNG filter type 0
        for x in range(size):
            sr = sg = sb = sa = 0.0
            for ox, oy in offsets:
                u = (x + 0.5 + ox) * inv - 1.0
                v = (y + 0.5 + oy) * inv - 1.0
                r, g, b, a = sample_pixel(u, v)
                sr += r * a
                sg += g * a
                sb += b * a
                sa += a
            sa *= 0.25
            if sa > 1e-6:
                sr = (sr * 0.25) / sa
                sg = (sg * 0.25) / sa
                sb = (sb * 0.25) / sa
            else:
                sr = sg = sb = 0.0
            rows.append(int(clamp(sr) * 255 + 0.5))
            rows.append(int(clamp(sg) * 255 + 0.5))
            rows.append(int(clamp(sb) * 255 + 0.5))
            rows.append(int(clamp(sa) * 255 + 0.5))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(rows), 9)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def main() -> None:
    # 用法：make_icon.py 256:out1.png 64:out2.png ...
    cache: dict[int, bytes] = {}
    for arg in sys.argv[1:]:
        size_str, out_str = arg.split(":", 1)
        size = int(size_str)
        if size not in cache:
            cache[size] = render_png(size)
        out = Path(out_str)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(cache[size])


if __name__ == "__main__":
    main()
