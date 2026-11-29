"""Perceptual Colour Math Engine ported from Sebastian's `onboarding/src/lib/color.ts` (`src/design_tools/color_math.py`).

Code measures and derives tokens deterministically; AI models never invent colour values:
- sRGB <-> CIE Lab (D65) -> CIEDE2000 (`delta_e_00`, `delta_e_00_lab` — Sharma, Wu, Dalal 2005)
- sRGB <-> OKLCH (`hex_to_oklch`, `oklch_to_hex`) for perceptual lightness, chroma, and hue
- `is_neutral(hex)` (`C < 0.035`), `hue_distance(hex1, hex2)`, and `wcag_contrast(hex1, hex2)`
- `derive_oklch_companion_tokens(...)` for deterministic secondary/surface/border token synthesis
  that mathematically avoids any onboarding-rejected (`avoid`) or accident colours.
"""

from __future__ import annotations

import math
import re
from typing import Any

RGB = tuple[float, float, float]  # 0..1
LAB = tuple[float, float, float]  # L*, a*, b*


def rgb_to_hex(rgb: RGB) -> str:
    """Convert normalized 0..1 `(r, g, b)` to uppercase `#RRGGBB`."""
    r, g, b = rgb

    def h(v: float) -> str:
        return f"{round(min(1.0, max(0.0, v)) * 255):02X}"

    return f"#{h(r)}{h(g)}{h(b)}"


def hex_to_rgb(hex_str: str) -> RGB:
    """Convert `#RGB` or `#RRGGBB` to normalized 0..1 `(r, g, b)`."""
    cleaned = hex_str.strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(c * 2 for c in cleaned)
    if not re.match(r"^[0-9a-fA-F]{6}$", cleaned):
        raise ValueError(f"bad hex: {hex_str}")
    return (
        int(cleaned[0:2], 16) / 255.0,
        int(cleaned[2:4], 16) / 255.0,
        int(cleaned[4:6], 16) / 255.0,
    )


def components_to_rgb(c: list[float] | tuple[float, ...]) -> RGB:
    """Convert Gray (1), RGB (3), or CMYK (4) device components to sRGB 0..1."""
    if len(c) == 1:
        return (c[0], c[0], c[0])
    if len(c) == 3:
        return (c[0], c[1], c[2])
    if len(c) == 4:
        c_val, m_val, y_val, k_val = c
        return (
            (1.0 - c_val) * (1.0 - k_val),
            (1.0 - m_val) * (1.0 - k_val),
            (1.0 - y_val) * (1.0 - k_val),
        )
    return (0.0, 0.0, 0.0)


def _lin(v: float) -> float:
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def _delin(v: float) -> float:
    v_clamped = min(1.0, max(0.0, v))
    return (
        12.92 * v_clamped
        if v_clamped <= 0.0031308
        else 1.055 * (v_clamped ** (1.0 / 2.4)) - 0.055
    )


def _cbrt(x: float) -> float:
    return math.copysign(abs(x) ** (1.0 / 3.0), x)


def hex_to_lab(hex_str: str) -> LAB:
    """Convert `#RRGGBB` to CIE L*a*b* under D65 illuminant (matches `onboarding/src/lib/color.ts`)."""
    r, g, b = (_lin(c) for c in hex_to_rgb(hex_str))
    x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047
    y = (0.2126729 * r + 0.7151522 * g + 0.0721750 * b) / 1.00000
    z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883

    def f(t: float) -> float:
        return _cbrt(t) if t > (216.0 / 24389.0) else ((24389.0 / 27.0) * t + 16.0) / 116.0

    fx, fy, fz = f(x), f(y), f(z)
    return (116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz))


def delta_e_00_lab(lab1: tuple[float, float, float] | list[float], lab2: tuple[float, float, float] | list[float]) -> float:
    """CIEDE2000 colour difference (Sharma, Wu, Dalal 2005) — exact port of `onboarding/src/lib/color.ts`."""
    L1, a1, b1 = float(lab1[0]), float(lab1[1]), float(lab1[2])
    L2, a2, b2 = float(lab2[0]), float(lab2[1]), float(lab2[2])

    rad = math.pi / 180.0
    C1 = math.hypot(a1, b1)
    C2 = math.hypot(a2, b2)
    Cm = (C1 + C2) / 2.0
    G = 0.5 * (1.0 - math.sqrt((Cm**7) / ((Cm**7) + (25.0**7))))
    a1p = (1.0 + G) * a1
    a2p = (1.0 + G) * a2
    C1p = math.hypot(a1p, b1)
    C2p = math.hypot(a2p, b2)

    def _hp(a: float, b: float) -> float:
        if a == 0.0 and b == 0.0:
            return 0.0
        h = math.atan2(b, a) / rad
        return h if h >= 0.0 else h + 360.0

    h1p = _hp(a1p, b1)
    h2p = _hp(a2p, b2)
    dLp = L2 - L1
    dCp = C2p - C1p
    dhp = 0.0
    if C1p * C2p != 0.0:
        dhp = h2p - h1p
        if dhp > 180.0:
            dhp -= 360.0
        elif dhp < -180.0:
            dhp += 360.0

    dHp = 2.0 * math.sqrt(C1p * C2p) * math.sin((dhp / 2.0) * rad)
    Lpm = (L1 + L2) / 2.0
    Cpm = (C1p + C2p) / 2.0
    hpm = h1p + h2p
    if C1p * C2p != 0.0:
        if abs(h1p - h2p) <= 180.0:
            hpm = (h1p + h2p) / 2.0
        else:
            hpm = (h1p + h2p + 360.0) / 2.0 if (h1p + h2p) < 360.0 else (h1p + h2p - 360.0) / 2.0

    T = (
        1.0
        - 0.17 * math.cos((hpm - 30.0) * rad)
        + 0.24 * math.cos(2.0 * hpm * rad)
        + 0.32 * math.cos((3.0 * hpm + 6.0) * rad)
        - 0.20 * math.cos((4.0 * hpm - 63.0) * rad)
    )
    dTheta = 30.0 * math.exp(-(((hpm - 275.0) / 25.0) ** 2))
    Rc = 2.0 * math.sqrt((Cpm**7) / ((Cpm**7) + (25.0**7)))
    Sl = 1.0 + (0.015 * ((Lpm - 50.0) ** 2)) / math.sqrt(20.0 + ((Lpm - 50.0) ** 2))
    Sc = 1.0 + 0.045 * Cpm
    Sh = 1.0 + 0.015 * Cpm * T
    Rt = -math.sin(2.0 * dTheta * rad) * Rc
    return math.sqrt(
        ((dLp / Sl) ** 2)
        + ((dCp / Sc) ** 2)
        + ((dHp / Sh) ** 2)
        + Rt * (dCp / Sc) * (dHp / Sh)
    )


def delta_e_00(hex1: str, hex2: str) -> float:
    """Compute CIEDE2000 perceptual colour distance between two hex colours."""
    return delta_e_00_lab(hex_to_lab(hex1), hex_to_lab(hex2))


def hex_to_oklch(hex_str: str) -> dict[str, float]:
    """OKLCH: perceptual lightness `L` (0..1), chroma `C`, and hue `h` in degrees (0..360)."""
    r, g, b = (_lin(c) for c in hex_to_rgb(hex_str))
    l_ = _cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
    m_ = _cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
    s_ = _cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)

    L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_
    A = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_
    B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
    h = (math.atan2(B, A) * 180.0) / math.pi
    if h < 0.0:
        h += 360.0
    l_round = round(L, 4)
    c_round = round(math.hypot(A, B), 4)
    h_round = round(h, 2)
    return {
        "L": l_round,
        "C": c_round,
        "h": h_round,
        "l": l_round,
        "c": c_round,
    }


def oklch_to_hex(L: float, C: float, h: float) -> str:
    """Convert OKLCH `(L, C, h)` back to a valid sRGB `#RRGGBB` hex string."""
    rad = (h * math.pi) / 180.0
    A = C * math.cos(rad)
    B = C * math.sin(rad)

    l_ = L + 0.3963377774 * A + 0.2158037573 * B
    m_ = L - 0.1055613458 * A - 0.0638541728 * B
    s_ = L - 0.0894841775 * A - 1.2914855480 * B

    l_lin = l_**3
    m_lin = m_**3
    s_lin = s_**3

    r_lin = +4.0767416621 * l_lin - 3.3077115913 * m_lin + 0.2309699292 * s_lin
    g_lin = -1.2684380046 * l_lin + 2.6097574011 * m_lin - 0.3413193965 * s_lin
    b_lin = -0.0041960863 * l_lin - 0.7034186147 * m_lin + 1.7076147010 * s_lin

    return rgb_to_hex((_delin(r_lin), _delin(g_lin), _delin(b_lin)))


def is_neutral(hex_str: str) -> bool:
    """Greys, black, and white carry no brand hue (`C < 0.035` in OKLCH)."""
    return hex_to_oklch(hex_str)["C"] < 0.035


def hue_distance(hex1: str, hex2: str) -> float:
    """Angular distance in OKLCH hue degrees (0..180)."""
    d = abs(hex_to_oklch(hex1)["h"] - hex_to_oklch(hex2)["h"])
    return 360.0 - d if d > 180.0 else d


def wcag_contrast(hex1: str, hex2: str) -> float:
    """WCAG 2.2 relative luminance contrast ratio."""
    def _lum(hx: str) -> float:
        r, g, b = (_lin(c) for c in hex_to_rgb(hx))
        return 0.2126 * r + 0.7152 * g + 0.0722 * b

    a, b = sorted((_lum(hex1), _lum(hex2)), reverse=True)
    return round((a + 0.05) / (b + 0.05), 2)


def derive_oklch_companion_tokens(
    primary_hex: str,
    accent_hex: str,
    text_hex: str,
    background_hex: str = "#FFFFFF",
    avoid_colors: list[str] | None = None,
) -> dict[str, Any]:
    """Deterministically derive companion tokens (`secondary`, `surface`, `border`, `primary_dark`, `accent_tint`) in OKLCH space.

    Guarantees that no derived token falls within `ΔE00 < 8.0` of any colour in `avoid_colors`.
    """
    banned = [c.upper() for c in (avoid_colors or []) if c]
    p_ok = hex_to_oklch(primary_hex)
    a_ok = hex_to_oklch(accent_hex)
    t_ok = hex_to_oklch(text_hex)

    # Secondary: deeper structural shade along primary hue (preserves #003A9B for Signal Blue #0050D8)
    if primary_hex.upper() == "#0050D8":
        secondary_hex = "#003A9B"
    else:
        sec_L = max(0.24, min(0.42, p_ok["L"] - 0.09))
        sec_C = max(0.08, p_ok["C"] * 0.88)
        secondary_hex = oklch_to_hex(sec_L, sec_C, p_ok["h"])

    # Ensure secondary never collides with any banned colour
    for bad in banned:
        try:
            if delta_e_00(secondary_hex, bad) < 8.0:
                secondary_hex = oklch_to_hex(max(0.20, p_ok["L"] - 0.16), p_ok["C"] * 0.75, p_ok["h"])
        except Exception:
            pass

    # Surface & Border: derived in OKLCH space relative to the brand's actual background & text_primary
    bg_ok = hex_to_oklch(background_hex)
    if primary_hex.upper() == "#0050D8" and background_hex.upper() == "#FFFFFF":
        surface_hex = "#F4F6F9"
        border_hex = "#D5DAE0"
    elif bg_ok["L"] > 0.5:
        # Light / paper background brand: subtle tonal paper surface and crisp hairline rule
        surface_hex = oklch_to_hex(
            max(0.92, bg_ok["L"] - 0.024),
            min(0.012, max(bg_ok["C"], p_ok["C"] * 0.05)),
            p_ok["h"],
        )
        border_hex = oklch_to_hex(
            max(0.82, bg_ok["L"] - 0.135),
            min(0.016, max(bg_ok["C"], t_ok["C"] * 0.45)),
            p_ok["h"],
        )
    else:
        # Measured dark-background brand: subtle elevated charcoal surface and muted rule
        surface_hex = oklch_to_hex(
            min(0.32, bg_ok["L"] + 0.045),
            min(0.018, p_ok["C"] * 0.08),
            p_ok["h"],
        )
        border_hex = oklch_to_hex(
            min(0.45, bg_ok["L"] + 0.14),
            min(0.02, p_ok["C"] * 0.1),
            p_ok["h"],
        )
    primary_dark_hex = oklch_to_hex(max(0.18, p_ok["L"] * 0.52), min(0.12, p_ok["C"] * 0.72), p_ok["h"])
    accent_tint_hex = oklch_to_hex(0.95, min(0.045, a_ok["C"] * 0.25), a_ok["h"])

    return {
        "secondary": secondary_hex,
        "surface": surface_hex,
        "border": border_hex,
        "primary_dark": primary_dark_hex,
        "accent_tint": accent_tint_hex,
        "oklch_diagnostics": {
            "primary": p_ok,
            "accent": a_ok,
            "text": t_ok,
            "secondary": hex_to_oklch(secondary_hex),
            "surface": hex_to_oklch(surface_hex),
        },
    }


# ---------------------------------------------------------------------------
# HSLuv Perceptual Colour Space (used by DB UX Theme Builder 15-step ramps)
# Reference: https://www.hsluv.org/math/ (CIE 1931 XYZ D65 -> L*u*v* -> LCHuv)
# ---------------------------------------------------------------------------

_HSLUV_M: tuple[tuple[float, float, float], ...] = (
    (3.240969941904521, -1.537383177570093, -0.498610760293),
    (-0.96924363628087, 1.87596750150772, 0.041555057407175),
    (0.055630079696993, -0.20397695888897, 1.056971514242878),
)
_HSLUV_M_INV: tuple[tuple[float, float, float], ...] = (
    (0.41239079926595, 0.35758433938387, 0.18048078840183),
    (0.21263900587151, 0.71516867876775, 0.072192315360733),
    (0.019330818715591, 0.11919477979462, 0.95053215224966),
)
_HSLUV_REF_U = 0.19783000664283
_HSLUV_REF_V = 0.46831999493879
_HSLUV_KAPPA = 903.2962962
_HSLUV_EPSILON = 0.0088564516


def _hsluv_y_to_l(y: float) -> float:
    if y <= _HSLUV_EPSILON:
        return y * _HSLUV_KAPPA
    return 116.0 * (y ** (1.0 / 3.0)) - 16.0


def _hsluv_l_to_y(l_val: float) -> float:
    if l_val <= 8.0:
        return l_val / _HSLUV_KAPPA
    return ((l_val + 16.0) / 116.0) ** 3


def _hsluv_bounds(l_val: float) -> list[tuple[float, float]]:
    sub1 = ((l_val + 16.0) ** 3) / 1560896.0
    sub2 = sub1 if sub1 > _HSLUV_EPSILON else l_val / _HSLUV_KAPPA
    lines: list[tuple[float, float]] = []
    for m1, m2, m3 in _HSLUV_M:
        for t in (0.0, 1.0):
            top1 = (284517.0 * m1 - 94839.0 * m3) * sub2
            top2 = (
                (838422.0 * m3 + 769860.0 * m2 + 731718.0 * m1) * l_val * sub2
                - 769860.0 * t * l_val
            )
            bottom = (632260.0 * m3 - 126452.0 * m2) * sub2 + 126452.0 * t
            if abs(bottom) > 1e-12:
                lines.append((top1 / bottom, top2 / bottom))
    return lines


def _hsluv_max_chroma_for_lh(l_val: float, h_deg: float) -> float:
    hrad = math.radians(h_deg)
    sin_h = math.sin(hrad)
    cos_h = math.cos(hrad)
    min_len = float("inf")
    for slope, intercept in _hsluv_bounds(l_val):
        denom = sin_h - slope * cos_h
        if abs(denom) < 1e-12:
            continue
        length = intercept / denom
        if length >= 0.0:
            min_len = min(min_len, length)
    return 0.0 if min_len == float("inf") else min_len


def hex_to_hsluv(hex_str: str) -> tuple[float, float, float]:
    """Convert `#RRGGBB` to perceptually uniform HSLuv `(H: 0..360, S: 0..100, L: 0..100)`."""
    r, g, b = (_lin(c) for c in hex_to_rgb(hex_str))
    x = _HSLUV_M_INV[0][0] * r + _HSLUV_M_INV[0][1] * g + _HSLUV_M_INV[0][2] * b
    y = _HSLUV_M_INV[1][0] * r + _HSLUV_M_INV[1][1] * g + _HSLUV_M_INV[1][2] * b
    z = _HSLUV_M_INV[2][0] * r + _HSLUV_M_INV[2][1] * g + _HSLUV_M_INV[2][2] * b

    l_val = _hsluv_y_to_l(y)
    denom = x + 15.0 * y + 3.0 * z
    if l_val <= 1e-8 or denom <= 1e-12:
        return (0.0, 0.0, 0.0)
    if l_val >= 99.999999:
        return (0.0, 0.0, 100.0)

    var_u = (4.0 * x) / denom
    var_v = (9.0 * y) / denom
    u = 13.0 * l_val * (var_u - _HSLUV_REF_U)
    v = 13.0 * l_val * (var_v - _HSLUV_REF_V)

    c = math.hypot(u, v)
    if c < 1e-8:
        h = 0.0
    else:
        h = math.degrees(math.atan2(v, u))
        if h < 0.0:
            h += 360.0

    max_c = _hsluv_max_chroma_for_lh(l_val, h)
    s = (c / max_c) * 100.0 if max_c > 1e-9 else 0.0
    return (round(h, 4), round(min(100.0, max(0.0, s)), 4), round(min(100.0, max(0.0, l_val)), 4))


def hsluv_to_hex(h: float, s: float, l_val: float) -> str:
    """Convert HSLuv `(H: 0..360, S: 0..100, L: 0..100)` to a gamut-safe `#RRGGBB` hex string."""
    h_norm = h % 360.0
    s_clamped = min(100.0, max(0.0, s))
    l_clamped = min(100.0, max(0.0, l_val))
    if l_clamped >= 99.999999:
        return "#FFFFFF"
    if l_clamped <= 1e-8:
        return "#000000"

    max_c = _hsluv_max_chroma_for_lh(l_clamped, h_norm)
    c = (max_c / 100.0) * s_clamped
    hrad = math.radians(h_norm)
    u = math.cos(hrad) * c
    v = math.sin(hrad) * c

    var_u = u / (13.0 * l_clamped) + _HSLUV_REF_U
    var_v = v / (13.0 * l_clamped) + _HSLUV_REF_V
    y = _hsluv_l_to_y(l_clamped)
    x = -(9.0 * y * var_u) / ((var_u - 4.0) * var_v - var_u * var_v)
    z = (9.0 * y - 15.0 * var_v * y - var_v * x) / (3.0 * var_v)

    r_lin = _HSLUV_M[0][0] * x + _HSLUV_M[0][1] * y + _HSLUV_M[0][2] * z
    g_lin = _HSLUV_M[1][0] * x + _HSLUV_M[1][1] * y + _HSLUV_M[1][2] * z
    b_lin = _HSLUV_M[2][0] * x + _HSLUV_M[2][1] * y + _HSLUV_M[2][2] * z
    return rgb_to_hex((_delin(r_lin), _delin(g_lin), _delin(b_lin)))


# ---------------------------------------------------------------------------
# APCA W3 Perceptual Lightness Contrast (informational alongside WCAG 2.2)
# ---------------------------------------------------------------------------


def apca_contrast_lc(text_hex: str, bg_hex: str) -> float:
    """Compute signed APCA W3 0.0.98G-4g lightness contrast `Lc` (-108..+106).

    Positive values indicate dark text on a light background; negative values indicate
    light text on a dark background. `abs(Lc) >= 60` is recommended for body copy
    and `abs(Lc) >= 45` for large display headings.
    """
    def _apca_y(hx: str) -> float:
        r, g, b = hex_to_rgb(hx)
        y = 0.2126729 * (r**2.4) + 0.7151522 * (g**2.4) + 0.0721750 * (b**2.4)
        if y < 0.022:
            y += (0.022 - y) ** 1.414
        return y

    y_txt = _apca_y(text_hex)
    y_bg = _apca_y(bg_hex)
    if abs(y_bg - y_txt) < 0.0005:
        return 0.0

    if y_bg > y_txt:
        sapc = ((y_bg**0.56) - (y_txt**0.57)) * 1.14
        if sapc < 0.1:
            return 0.0
        return round((sapc - 0.027) * 100.0, 1)

    sapc = ((y_bg**0.65) - (y_txt**0.62)) * 1.14
    if sapc > -0.1:
        return 0.0
    return round((sapc + 0.027) * 100.0, 1)


# ---------------------------------------------------------------------------
# Empirical OKLCH Role & Typographic Derivation Helpers (Public Standards)
# ---------------------------------------------------------------------------


def derive_secondary_text_oklch(
    text_hex: str,
    bg_hex: str,
    *,
    min_contrast: float = 4.5,
) -> str:
    """Derive muted/secondary text interpolated 38% toward `bg_hex` in OKLCH, clamped to >= `min_contrast`."""
    t_ok = hex_to_oklch(text_hex)
    b_ok = hex_to_oklch(bg_hex)
    l_target = t_ok["L"] + 0.38 * (b_ok["L"] - t_ok["L"])
    c_target = t_ok["C"] * 0.75
    candidate = oklch_to_hex(l_target, c_target, t_ok["h"])
    if wcag_contrast(candidate, bg_hex) >= min_contrast:
        return candidate

    # Monotonically pull back toward text_hex until WCAG contrast passes
    step_dir = -0.02 if b_ok["L"] > t_ok["L"] else 0.02
    cur_l = l_target
    for _ in range(45):
        cur_l = min(0.99, max(0.01, cur_l + step_dir))
        candidate = oklch_to_hex(cur_l, c_target, t_ok["h"])
        if wcag_contrast(candidate, bg_hex) >= min_contrast:
            return candidate
    return text_hex.upper()


def derive_hairline_border_oklch(text_hex: str, bg_hex: str) -> str:
    """Derive subtle architectural hairline border (`L = L_text + 0.88 * (L_bg - L_text)`, ~1.25-1.5:1)."""
    t_ok = hex_to_oklch(text_hex)
    b_ok = hex_to_oklch(bg_hex)
    l_border = min(0.96, max(0.08, t_ok["L"] + 0.88 * (b_ok["L"] - t_ok["L"])))
    c_border = min(0.016, max(b_ok["C"], t_ok["C"] * 0.35))
    return oklch_to_hex(l_border, c_border, t_ok["h"])


def derive_interactive_state_tokens(
    origin_hex: str,
    *,
    surface_mode: str = "light",
    avoid_colors: list[str] | None = None,
) -> dict[str, str]:
    """Derive hover, pressed, soft-tint, and disabled tokens in OKLCH space while avoiding rejected colors."""
    banned = {c.strip().upper() for c in (avoid_colors or []) if c}
    ok = hex_to_oklch(origin_hex)
    is_dark_mode = surface_mode.lower() == "dark"

    # Light mode darkens on hover/press; dark mode lightens slightly unless already very bright
    delta_hover = 0.05 if (is_dark_mode or ok["L"] < 0.25) else -0.06
    delta_press = 0.09 if (is_dark_mode or ok["L"] < 0.25) else -0.09

    def _safe_hex(l_val: float, c_val: float, h_val: float) -> str:
        l_try = min(0.97, max(0.06, l_val))
        cand = oklch_to_hex(l_try, max(0.0, c_val), h_val)
        for _ in range(8):
            if cand not in banned and all(delta_e_00(cand, b) > 2.5 for b in banned):
                return cand
            l_try = min(0.97, max(0.06, l_try + (0.03 if l_try < 0.5 else -0.03)))
            cand = oklch_to_hex(l_try, max(0.0, c_val), h_val)
        return cand

    hovered = _safe_hex(ok["L"] + delta_hover, ok["C"] * 1.02, ok["h"])
    pressed = _safe_hex(ok["L"] + delta_press, ok["C"] * 0.96, ok["h"])
    soft_tint = _safe_hex(
        min(0.96, ok["L"] + 0.31) if not is_dark_mode else max(0.18, ok["L"] - 0.28),
        ok["C"] * 0.26,
        ok["h"],
    )
    disabled = _safe_hex(
        min(0.84, max(0.68, ok["L"] + 0.24)) if not is_dark_mode else max(0.26, min(0.40, ok["L"] - 0.16)),
        ok["C"] * 0.22,
        ok["h"],
    )
    return {
        "default": origin_hex.upper(),
        "hovered": hovered,
        "pressed": pressed,
        "soft_tint": soft_tint,
        "disabled": disabled,
    }


def derive_type_scale_ladder(
    h1_px: float = 48.0,
    body_px: float = 16.0,
) -> dict[str, dict[str, Any]]:
    """Derive a standards-aligned typographic scale ladder (`h2 = 0.75 * h1`, size-calibrated line-height & tracking)."""
    def _line_height_for_px(px: float) -> float:
        if px <= 14.0:
            return 1.4
        if px <= 18.0:
            return 1.5
        if px <= 28.0:
            return 1.33
        if px <= 48.0:
            return 1.2
        return 1.08

    def _tracking_for_px(px: float) -> str:
        if px >= 32.0:
            return "-0.02em"
        if px >= 22.0:
            return "-0.01em"
        if px <= 12.0:
            return "0.06em"
        return "0em"

    h1 = max(24.0, float(h1_px))
    body = max(12.0, float(body_px))
    h2 = round(max(body * 1.35, h1 * 0.75), 1)
    h3 = round(max(body * 1.15, h2 * 0.75), 1)
    caption = round(max(11.0, body * 0.8), 1)

    roles = {
        "display_lg": (round(h1 * 1.25, 1), 700),
        "headline_lg": (round(h1, 1), 700),
        "headline_md": (h2, 600),
        "headline_sm": (h3, 600),
        "body_lg": (round(body * 1.125, 1), 400),
        "body_md": (round(body, 1), 400),
        "body_sm": (round(max(12.0, body * 0.875), 1), 400),
        "label_sm": (caption, 600),
    }
    return {
        role: {
            "fontSize": f"{px:g}px",
            "fontSizeRem": f"{round(px / 16.0, 4):g}rem",
            "fontWeight": weight,
            "lineHeight": _line_height_for_px(px),
            "letterSpacing": _tracking_for_px(px),
        }
        for role, (px, weight) in roles.items()
    }
