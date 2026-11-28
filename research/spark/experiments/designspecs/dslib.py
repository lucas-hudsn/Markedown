"""Shared helpers for the DesignSpecs census (stdlib + PyYAML).

No dataset content lives here: only parsing code and public framework palettes.
"""
import math
import os
import re
from pathlib import Path

import yaml

FM = re.compile(r"\A﻿?---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)", re.S)


def safe_dir_file(base_dir, filename):
    """Resolve a filename strictly inside `base_dir` to prevent path traversal."""
    base = Path(base_dir).resolve()
    name = os.path.basename(filename)
    if not name or name in (".", ".."):
        raise ValueError(f"Invalid filename: {filename!r}")
    target = (base / name).resolve()
    if not target.is_relative_to(base):
        raise ValueError(f"Path escapes base directory: {target}")
    return target


def safe_file_path(raw_path):
    """Validate and resolve a CLI-supplied file path without traversal segments."""
    if not raw_path or "\x00" in str(raw_path):
        raise ValueError("Invalid file path")
    p = Path(raw_path)
    if ".." in p.parts:
        raise ValueError(f"Parent traversal not allowed in path: {raw_path!r}")
    resolved = p.resolve()
    parent = resolved.parent.resolve()
    checked = (parent / os.path.basename(resolved.name)).resolve()
    if not checked.is_relative_to(parent):
        raise ValueError(f"Invalid resolved path: {raw_path!r}")
    return checked


def split_front_matter(text):
    m = FM.match(text)
    if not m:
        return "", text
    return m.group(1), text[m.end():]


def parse_front_matter(fm_text):
    """Return (dict, ok). Falls back to an empty dict when YAML is not loadable."""
    try:
        d = yaml.safe_load(fm_text)
        if isinstance(d, dict):
            return d, True
    except Exception:
        pass
    return {}, False


def flatten(d, prefix=""):
    """Flatten nested maps to {dotted.key: scalar}."""
    out = {}
    if not isinstance(d, dict):
        return out
    for k, v in d.items():
        key = f"{prefix}{k}"
        if isinstance(v, dict):
            out.update(flatten(v, key + "."))
        else:
            out[key] = v
    return out


# ---------------------------------------------------------------- colours
HEX = re.compile(r"^#([0-9a-fA-F]{3,8})$")
RGB = re.compile(r"^rgba?\(\s*([\d.]+)%?[\s,]+([\d.]+)%?[\s,]+([\d.]+)%?", re.I)
HSL = re.compile(r"^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%", re.I)
OKLCH = re.compile(r"^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)(%?)\s+([\d.]+|none)", re.I)


def _clamp8(x):
    return max(0, min(255, int(round(x))))


def oklch_to_rgb(L, C, H):
    h = math.radians(H)
    a, b = C * math.cos(h), C * math.sin(h)
    l_ = L + 0.3963377774 * a + 0.2158037573 * b
    m_ = L - 0.1055613458 * a - 0.0638541728 * b
    s_ = L - 0.0894841775 * a - 1.2914855480 * b
    l, m, s = l_ ** 3, m_ ** 3, s_ ** 3
    r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
    g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
    bl = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s

    def gam(u):
        u = max(0.0, min(1.0, u))
        return 12.92 * u if u <= 0.0031308 else 1.055 * u ** (1 / 2.4) - 0.055

    return tuple(_clamp8(gam(u) * 255) for u in (r, g, bl))


def hsl_to_rgb(h, s, l):
    h = (h % 360) / 360.0
    s /= 100.0
    l /= 100.0
    if s == 0:
        v = _clamp8(l * 255)
        return v, v, v
    q = l * (1 + s) if l < 0.5 else l + s - l * s
    p = 2 * l - q

    def hue(t):
        t %= 1.0
        if t < 1 / 6:
            return p + (q - p) * 6 * t
        if t < 1 / 2:
            return q
        if t < 2 / 3:
            return p + (q - p) * (2 / 3 - t) * 6
        return p

    return tuple(_clamp8(hue(t) * 255) for t in (h + 1 / 3, h, h - 1 / 3))


def to_rgb(value):
    """Parse a CSS colour string to an (r, g, b) tuple, or None."""
    if not isinstance(value, str):
        return None
    v = value.strip()
    m = HEX.match(v)
    if m:
        h = m.group(1)
        if len(h) in (3, 4):
            h = "".join(c * 2 for c in h[:3])
        elif len(h) in (6, 8):
            h = h[:6]
        else:
            return None
        return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    m = RGB.match(v)
    if m:
        try:
            return tuple(_clamp8(float(x)) for x in m.groups())
        except ValueError:
            return None
    m = HSL.match(v)
    if m:
        return hsl_to_rgb(*(float(x) for x in m.groups()))
    m = OKLCH.match(v)
    if m:
        L = float(m.group(1)) / (100.0 if m.group(2) else 1.0)
        if not m.group(2) and L > 1.0:
            L /= 100.0
        C = float(m.group(3)) * (0.4 / 100.0 if m.group(4) else 1.0)
        H = 0.0 if m.group(5).lower() == "none" else float(m.group(5))
        return oklch_to_rgb(L, C, H)
    return None


def rgb_hex(rgb):
    return "#%02x%02x%02x" % rgb


def rgb_to_lab(rgb):
    def lin(u):
        u /= 255.0
        return u / 12.92 if u <= 0.04045 else ((u + 0.055) / 1.055) ** 2.4

    r, g, b = (lin(c) for c in rgb)
    x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047
    y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b
    z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883

    def f(t):
        return t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116

    fx, fy, fz = f(x), f(y), f(z)
    return 116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)


def chroma(rgb):
    _, a, b = rgb_to_lab(rgb)
    return math.hypot(a, b)


def delta_e00(rgb1, rgb2):
    """CIEDE2000 between two sRGB triples."""
    L1, a1, b1 = rgb_to_lab(rgb1)
    L2, a2, b2 = rgb_to_lab(rgb2)
    C1, C2 = math.hypot(a1, b1), math.hypot(a2, b2)
    Cm = (C1 + C2) / 2
    G = 0.5 * (1 - math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)))
    a1p, a2p = (1 + G) * a1, (1 + G) * a2
    C1p, C2p = math.hypot(a1p, b1), math.hypot(a2p, b2)
    h1p = math.degrees(math.atan2(b1, a1p)) % 360
    h2p = math.degrees(math.atan2(b2, a2p)) % 360
    dLp = L2 - L1
    dCp = C2p - C1p
    if C1p * C2p == 0:
        dhp = 0.0
    else:
        dhp = h2p - h1p
        if dhp > 180:
            dhp -= 360
        elif dhp < -180:
            dhp += 360
    dHp = 2 * math.sqrt(C1p * C2p) * math.sin(math.radians(dhp / 2))
    Lpm = (L1 + L2) / 2
    Cpm = (C1p + C2p) / 2
    if C1p * C2p == 0:
        hpm = h1p + h2p
    elif abs(h1p - h2p) <= 180:
        hpm = (h1p + h2p) / 2
    else:
        hpm = (h1p + h2p + 360) / 2 if h1p + h2p < 360 else (h1p + h2p - 360) / 2
    T = (1 - 0.17 * math.cos(math.radians(hpm - 30)) + 0.24 * math.cos(math.radians(2 * hpm))
         + 0.32 * math.cos(math.radians(3 * hpm + 6)) - 0.20 * math.cos(math.radians(4 * hpm - 63)))
    dTheta = 30 * math.exp(-(((hpm - 275) / 25) ** 2))
    Rc = 2 * math.sqrt(Cpm ** 7 / (Cpm ** 7 + 25 ** 7))
    Sl = 1 + 0.015 * (Lpm - 50) ** 2 / math.sqrt(20 + (Lpm - 50) ** 2)
    Sc = 1 + 0.045 * Cpm
    Sh = 1 + 0.015 * Cpm * T
    Rt = -math.sin(math.radians(2 * dTheta)) * Rc
    return math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2
                     + Rt * (dCp / Sc) * (dHp / Sh))


# ------------------------------------------------- framework default palettes
_TW3 = """
slate f8fafc f1f5f9 e2e8f0 cbd5e1 94a3b8 64748b 475569 334155 1e293b 0f172a 020617
gray f9fafb f3f4f6 e5e7eb d1d5db 9ca3af 6b7280 4b5563 374151 1f2937 111827 030712
zinc fafafa f4f4f5 e4e4e7 d4d4d8 a1a1aa 71717a 52525b 3f3f46 27272a 18181b 09090b
neutral fafafa f5f5f5 e5e5e5 d4d4d4 a3a3a3 737373 525252 404040 262626 171717 0a0a0a
stone fafaf9 f5f5f4 e7e5e4 d6d3d1 a8a29e 78716c 57534e 44403c 292524 1c1917 0c0a09
red fef2f2 fee2e2 fecaca fca5a5 f87171 ef4444 dc2626 b91c1c 991b1b 7f1d1d 450a0a
orange fff7ed ffedd5 fed7aa fdba74 fb923c f97316 ea580c c2410c 9a3412 7c2d12 431407
amber fffbeb fef3c7 fde68a fcd34d fbbf24 f59e0b d97706 b45309 92400e 78350f 451a03
yellow fefce8 fef9c3 fef08a fde047 facc15 eab308 ca8a04 a16207 854d0e 713f12 422006
lime f7fee7 ecfccb d9f99d bef264 a3e635 84cc16 65a30d 4d7c0f 3f6212 365314 1a2e05
green f0fdf4 dcfce7 bbf7d0 86efac 4ade80 22c55e 16a34a 15803d 166534 14532d 052e16
emerald ecfdf5 d1fae5 a7f3d0 6ee7b7 34d399 10b981 059669 047857 065f46 064e3b 022c22
teal f0fdfa ccfbf1 99f6e4 5eead4 2dd4bf 14b8a6 0d9488 0f766e 115e59 134e4a 042f2e
cyan ecfeff cffafe a5f3fc 67e8f9 22d3ee 06b6d4 0891b2 0e7490 155e75 164e63 083344
sky f0f9ff e0f2fe bae6fd 7dd3fc 38bdf8 0ea5e9 0284c7 0369a1 075985 0c4a6e 082f49
blue eff6ff dbeafe bfdbfe 93c5fd 60a5fa 3b82f6 2563eb 1d4ed8 1e40af 1e3a8a 172554
indigo eef2ff e0e7ff c7d2fe a5b4fc 818cf8 6366f1 4f46e5 4338ca 3730a3 312e81 1e1b4b
violet f5f3ff ede9fe ddd6fe c4b5fd a78bfa 8b5cf6 7c3aed 6d28d9 5b21b6 4c1d95 2e1065
purple faf5ff f3e8ff e9d5ff d8b4fe c084fc a855f7 9333ea 7e22ce 6b21a8 581c87 3b0764
fuchsia fdf4ff fae8ff f5d0fe f0abfc e879f9 d946ef c026d3 a21caf 86198f 701a75 4a044e
pink fdf2f8 fce7f3 fbcfe8 f9a8d4 f472b6 ec4899 db2777 be185d 9d174d 831843 500724
rose fff1f2 ffe4e6 fecdd3 fda4af fb7185 f43f5e e11d48 be123c 9f1239 881337 4c0519
"""
_SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]

# The Tailwind v4 palette is oklch-based; default_table() converts it on the fly when given the
# path to a local tailwindcss/dist/colors.js (v4.3.3 was used for the census).

_OTHER = {
    "material3-baseline": "6750a4 625b71 7d5260 b3261e eaddff e8def8 ffd8e4 f9dedc 21005d 4f378b "
                          "d0bcff ccc2dc efb8c8 f2b8b5 fef7ff fffbfe 1d1b20 1c1b1f e7e0ec 49454f "
                          "79747e cac4d0 141218 e6e0e9 381e72 4a4458",
    "material2-mui": "6200ee 3700b3 03dac6 018786 b00020 bb86fc cf6679 1976d2 9c27b0 d32f2f ed6c02 "
                     "2e7d32 0288d1 f44336 e91e63 673ab7 3f51b5 2196f3 03a9f4 00bcd4 009688 4caf50 "
                     "8bc34a cddc39 ffeb3b ffc107 ff9800 ff5722 795548 9e9e9e 607d8b 1a73e8 4285f4 "
                     "ea4335 fbbc05 34a853",
    "bootstrap": "0d6efd 6610f2 6f42c1 d63384 dc3545 fd7e14 198754 20c997 0dcaf0 6c757d 212529 "
                 "f8f9fa 007bff 28a745 17a2b8 343a40",
    "ios-system": "007aff 34c759 ff3b30 ff9500 ffcc00 5856d6 af52de ff2d55 5ac8fa 0a84ff 30d158 "
                  "ff453a 8e8e93 ff9f0a ffd60a bf5af2 5e5ce6 64d2ff 1c1c1e f2f2f7",
    "antd": "1677ff 1890ff 52c41a faad14 ff4d4f f5222d",
    "github-primer": "0969da 1f883d cf222e 8250df 0d1117 161b22 58a6ff 238636 f6f8fa 24292f",
    "pure": "000000 ffffff",
}


def default_table(tw4_path=None):
    """Return {hex: label} for framework default colours."""
    table = {}
    for line in _TW3.strip().splitlines():
        name, *vals = line.split()
        for shade, h in zip(_SHADES, vals):
            table.setdefault("#" + h, f"tailwind3:{name}-{shade}")
    if tw4_path:
        try:
            src = safe_file_path(tw4_path).read_text(encoding="utf-8")
            for fam, block in re.findall(r"(\w+):\{((?:\d+:\"oklch\([^)]*\)\",?)+)\}", src):
                for shade, L, C, H in re.findall(r"(\d+):\"oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)\"", block):
                    hx = rgb_hex(oklch_to_rgb(float(L) / 100, float(C), float(H)))
                    table.setdefault(hx, f"tailwind4:{fam}-{shade}")
        except OSError:
            pass
    for label, vals in _OTHER.items():
        for h in vals.split():
            table.setdefault("#" + h, label)
    return table


DEFAULT_FONTS = {
    "inter", "system-ui", "-apple-system", "blinkmacsystemfont", "segoe ui", "roboto", "helvetica neue",
    "helvetica", "arial", "sans-serif", "ui-sans-serif", "sf pro", "sf pro text", "sf pro display",
    "noto sans", "ui-monospace", "monospace", "sfmono-regular", "sf mono", "menlo", "monaco", "consolas",
    "liberation mono", "courier new", "serif", "ui-serif", "georgia", "times new roman", "apple color emoji",
    "segoe ui emoji", "segoe ui symbol", "noto color emoji", "system", "geist", "geist sans", "geist mono",
    "inter variable", "inter var", "apple system", "san francisco", "cantarell", "ubuntu", "oxygen",
    "fira sans", "droid sans", "tahoma", "verdana", "inherit", "sans", "mono", "ui-rounded",
}


def font_list(value):
    """Split a fontFamily value into normalised family names."""
    if isinstance(value, list):
        value = ",".join(str(x) for x in value)
    if not isinstance(value, str):
        return []
    out = []
    for part in value.split(","):
        p = part.strip().strip("'\"").strip().lower()
        if p and not p.startswith("var(") and len(p) < 60:
            out.append(p)
    return out


def px(value):
    """Parse a length to px (rem/em at 16px); None when not a plain length."""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    if not isinstance(value, str):
        return None
    m = re.match(r"^\s*(-?[\d.]+)\s*(px|rem|em|pt|dp|sp)?\s*$", value)
    if not m:
        return None
    try:
        n = float(m.group(1))
    except ValueError:
        return None
    u = m.group(2) or "px"
    if u in ("rem", "em"):
        return n * 16
    if u == "pt":
        return n * 96 / 72
    return n
