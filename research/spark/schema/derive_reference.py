#!/usr/bin/env python3
"""Reference derivation layer for master_brand.json v2 (research, not product code).

Reads the two real telli outputs of the onboarding app
  onboarding/local-examples/telli/output/master_brand.json   (v1 contract + `onboarding` extension)
  onboarding/local-examples/telli/output/brand-file.json     (tokens, evidence, rules, exemplars)
and writes research/spark/schema/telli.v2.example.json.

Every value in the output is either copied from those two files or computed here by a
named, deterministic rule (see RULES). No model is called. Standard library only.

  python3 research/spark/schema/derive_reference.py            # write the example
  python3 research/spark/schema/derive_reference.py --report   # also print projections + numbers
"""
from __future__ import annotations

import json
import math
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[3]
SRC = ROOT / "onboarding/local-examples/telli/output"
OUT = pathlib.Path(__file__).resolve().parent / "telli.v2.example.json"
NS = "app.markedown"  # $extensions namespace (BUILD_PLAN §4 calls the same block "app.brandos")

# --------------------------------------------------------------------------- rules (ids used in provenance)
RULES = {
    "ramp.oklch.v1": "Tonal ramp: keep the seed's OKLCH hue, walk a fixed lightness ladder, chroma = min(seed chroma, sRGB gamut limit); the step nearest the seed is replaced by the seed itself.",
    "neutral.tint.v1": "Neutral ramp: same ladder; hue and chroma of the brand's own background neutral (if its chroma >= 0.003), else primary hue at chroma 0.008.",
    "on-color.contrast.v1": "Text colour on a fill: of the brand's own surface, background and text colours, then #FFFFFF and #000000, minus every value the owner rejected, pick the highest WCAG 2.x contrast. Under 4.5:1 the pair is flagged large-text-only; the fill is never changed.",
    "role.secondary.palette-order.v1": "Secondary: a colour the brand names as secondary; else the declared chromatic colour listed right after the primary.",
    "role.muted.contrast.v1": "Muted text: the lightest neutral-ramp step with >= 4.5:1 on background, surface and surface-container.",
    "role.outline.contrast.v1": "Outline: the lightest neutral-ramp step with >= 3:1 on background and surface (WCAG 1.4.11).",
    "role.outline-variant.v1": "Hairline: neutral-ramp step 200 (decorative, no contrast requirement).",
    "role.container.next-neutral.v1": "Tinted panel: the declared light neutral that is neither background nor surface.",
    "role.status.hue-match.v1": "Status colour: a declared palette colour not bound to primary/secondary/accent whose OKLCH hue lies in the status band (success 130-160 deg).",
    "role.status.default.v1": "Status colour with no brand evidence: fixed OKLCH (error L 0.55 C 0.20 h 27; warning L 0.75 C 0.15 h 75), gamut-clipped. Not a brand colour.",
    "chart.categorical.v1": "Chart series: primary, accent, then declared colours (OKLCH chroma >= 0.05) that already reach 3:1 on the chart surface, greedy farthest-first by OKLab distance; remaining slots are filled the same way from colours darkened along their own hue (OKLCH L -0.01 steps) until they reach 3:1. Stops at 6 or when the next colour is closer than 0.08 to one already chosen.",
    "type.ratio-fit.v1": "Missing type level: fit the geometric step of the known ladder, snap it to the nearest named ratio (1.125 1.2 1.25 1.333 1.414 1.5 1.618), multiply from body and round to 0.5 px.",
    "type.letter-spacing.default.v1": "Letter spacing not read from the source: 0.",
    "slide.scale.v1": "Slide type = screen type x k, k = max(1, 24 px / body-large); canvas 1280 x 720 px (= 960 x 540 pt, so pt = px x 0.75).",
    "document.heading-shift.v1": "A4 document headings reuse the declared scale two levels down (h1 <- Heading 3, h2 <- Heading 4, h3 <- Heading 5).",
    "print.px-to-pt.v1": "Print mode: pt = px x 0.75 (96 dpi). DTCG dimensions allow px/rem only, so $value stays px and the pt value is kept in $extensions.original.",
    "font.mono.fallback-body.v1": "No monospace face found: numbers and code use the body family.",
    "font.substitute.by-class.v1": "Brand font cannot be loaded (source and licence unknown): nearest free face from a static table by class (sans -> Inter, serif -> Source Serif 4). Placeholder until the owner supplies font files.",
    "space.base4.v1": "Spacing scale on a 4 px base unit (no gaps measured yet).",
    "radius.archetype-default.v1": "Corner radius by style archetype (minimal-technical 8 px, corporate-modern 4 px, bold-editorial 0 px, warm-human 12 px, playful 16 px, luxury-classic 2 px).",
    "layout.sector-default.v1": "Archetype and density from the sector default table (ONBOARDING_RULES D10: sector defaults only for roles without any evidence, never colours or fonts).",
    "generator.default.v1": "Value the generation engine hard-codes today; copied here so it is visible and overridable.",
    "theme.dark.primary-surface.v1": "Dark theme = the generator's dark slide: primary as background, on-primary as text.",
    "tagline.website-headline.v1": "Tagline: a stated tagline, else the largest headline on the company website.",
    "summary.model.v1": "Company summary written by the local model from web research. The only model-written text in the file.",
}

# --------------------------------------------------------------------------- colour maths
def hex2rgb(h: str) -> list[float]:
    h = h.lstrip("#")
    return [int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]


def rgb2hex(rgb) -> str:
    return "#" + "".join(f"{max(0, min(255, round(c * 255))):02X}" for c in rgb)


def _lin(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _delin(c: float) -> float:
    return 12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055


def luminance(h: str) -> float:
    r, g, b = (_lin(c) for c in hex2rgb(h))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def wcag(fg: str, bg: str) -> float:
    """WCAG 2.x contrast ratio, unrounded (never round before comparing with a threshold)."""
    a, b = luminance(fg), luminance(bg)
    return (max(a, b) + 0.05) / (min(a, b) + 0.05)


def apca(text: str, bg: str) -> float:
    """APCA-W3 0.0.98G-4g lightness contrast Lc (informative only; WCAG 2.x is the gate)."""
    def y(h):
        r, g, b = hex2rgb(h)
        v = 0.2126729 * r**2.4 + 0.7151522 * g**2.4 + 0.0721750 * b**2.4
        return v + (0.022 - v) ** 1.414 if v < 0.022 else v
    yt, yb = y(text), y(bg)
    if abs(yb - yt) < 0.0005:
        return 0.0
    if yb > yt:
        s = (yb**0.56 - yt**0.57) * 1.14
        return 0.0 if s < 0.1 else (s - 0.027) * 100
    s = (yb**0.65 - yt**0.62) * 1.14
    return 0.0 if s > -0.1 else (s + 0.027) * 100


def hex2oklab(h: str):
    r, g, b = (_lin(c) for c in hex2rgb(h))
    l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
    m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
    s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b
    l, m, s = (math.copysign(abs(v) ** (1 / 3), v) for v in (l, m, s))
    return (
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    )


def hex2oklch(h: str):
    L, a, b = hex2oklab(h)
    return L, math.hypot(a, b), math.degrees(math.atan2(b, a)) % 360


def _oklch2lin(L, C, h):
    a, b = C * math.cos(math.radians(h)), C * math.sin(math.radians(h))
    l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
    m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
    s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3
    return (
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    )


def oklch2hex(L, C, h) -> str:
    """OKLCH -> sRGB hex; out-of-gamut colours lose chroma (bisection), never hue or lightness."""
    ok = lambda c: all(-1e-4 <= v <= 1 + 1e-4 for v in _oklch2lin(L, c, h))
    if not ok(C):
        lo, hi = 0.0, C
        for _ in range(30):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if ok(mid) else (lo, mid)
        C = lo
    return rgb2hex([_delin(max(0.0, min(1.0, v))) for v in _oklch2lin(L, C, h)])


def ok_dist(a: str, b: str) -> float:
    return math.dist(hex2oklab(a), hex2oklab(b))


LADDER = {"50": 0.975, "100": 0.94, "200": 0.885, "300": 0.82, "400": 0.74, "500": 0.66, "600": 0.58, "700": 0.50, "800": 0.42, "900": 0.34, "950": 0.26}


def ramp(seed: str, anchor: bool = True, hue=None, chroma=None) -> tuple[dict[str, str], str | None]:
    L0, C0, h0 = hex2oklch(seed)
    h, C = (h0 if hue is None else hue), (C0 if chroma is None else chroma)
    steps = {k: oklch2hex(L, C, h) for k, L in LADDER.items()}
    at = None
    if anchor:
        at = min(LADDER, key=lambda k: abs(LADDER[k] - L0))
        steps[at] = seed.upper()
    return steps, at


# --------------------------------------------------------------------------- DTCG helpers
def color_value(h: str) -> dict:
    return {"colorSpace": "srgb", "components": [round(c, 4) for c in hex2rgb(h)], "hex": h.upper()}


def dim(v: float, unit: str = "px") -> dict:
    return {"value": round(v, 2) if v % 1 else int(v), "unit": unit}


def prov(status: str, **kw) -> dict:
    p = {"status": status}
    p.update({k: v for k, v in kw.items() if v is not None})
    if status in ("derived", "defaulted"):
        if "rule" not in p or p["rule"] not in RULES:
            raise ValueError(f"Invalid provenance rule: {p}")
    return {NS: p}


def tok(type_: str, value, description: str | None = None, **p) -> dict:
    t = {"$type": type_, "$value": value}
    if description:
        t["$description"] = description
    t["$extensions"] = prov(**p)
    return t


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


# --------------------------------------------------------------------------- load v1
v1 = json.loads((SRC / "master_brand.json").read_text())
bf = json.loads((SRC / "brand-file.json").read_text())
ob = v1["onboarding"]
tokens_v1 = {t["path"]: t for t in bf["tokens"]}


def v1_status(t: dict) -> str:
    # brand-file "derived" means "prefilled from evidence, not yet confirmed"; v2 keeps "derived" for computed values
    if t["status"] in ("confirmed", "flexible"):
        return "confirmed"
    return "declared" if t["declared"] else "measured"


def v1_sources(t: dict) -> int:
    top = t["score_breakdown"][0]["sources"] if t["score_breakdown"] else []
    return len({re.sub(r" p\.\d+$", "", s) for s in top})


def v1_prov(t: dict, **extra) -> dict:
    kw = dict(confidence=t["confidence"], evidence=t["evidence"][:5], sources=v1_sources(t), name=t.get("name"))
    if t["status"] == "flexible":
        kw["flexible"] = True
    if t.get("confirmed_by"):
        kw["confirmed_by"], kw["confirmed_at"] = t["confirmed_by"], t["confirmed_at"]
    kw.update(extra)
    return kw


# --------------------------------------------------------------------------- tier 1: primitives
brand: dict[str, dict] = {}
key_of: dict[str, str] = {}  # v1 token path -> primitive key
names = [t.get("name") for t in bf["tokens"] if t["$type"] == "color"]
for t in bf["tokens"]:
    if t["$type"] != "color" or t["status"] == "accident":
        continue
    key = slug(t["name"]) if t.get("name") and names.count(t["name"]) == 1 else t["path"].split(".", 1)[1]
    key_of[t["path"]] = key
    brand[key] = tok("color", color_value(t["value"]), t.get("name"), **v1_prov(t, status=v1_status(t), v1_path=t["path"]))

hexof = {k: v["$value"]["hex"] for k, v in brand.items()}
P = key_of["color.primary"]
A = key_of["color.accent"]
BG, SF, TX = key_of["color.background"], key_of["color.surface"], key_of["color.text"]
SEC_V1 = next(p["token"] for p in ob["palette"] if p["value"] == v1["visuals"]["colors"]["secondary"])
S = key_of[SEC_V1]

blue, blue_at = ramp(hexof[P])
orange, orange_at = ramp(hexof[A])
bgL, bgC, bgH = hex2oklch(hexof[BG])
if bgC >= 0.003:
    neutral, _ = ramp(hexof[BG], anchor=False, hue=bgH, chroma=bgC)
    neutral_from = f"color.brand.{BG}"
else:
    neutral, _ = ramp(hexof[P], anchor=False, chroma=0.008)
    neutral_from = f"color.brand.{P}"


def ramp_group(steps: dict, seed_key: str, at: str | None, rule: str) -> dict:
    g = {}
    for k, h in steps.items():
        if k == at:
            g[k] = tok("color", "{color.brand.%s}" % seed_key, status="derived", rule=rule, **{"from": [f"color.brand.{seed_key}"]}, note="anchor: the seed itself")
        else:
            g[k] = tok("color", color_value(h), status="derived", rule=rule, **{"from": [f"color.brand.{seed_key}"]})
    return g


ramps = {
    slug(brand[P]["$description"]).split("-")[-1]: ramp_group(blue, P, blue_at, "ramp.oklch.v1"),
    slug(brand[A]["$description"]): ramp_group(orange, A, orange_at, "ramp.oklch.v1"),
    "neutral": {k: tok("color", color_value(h), status="derived", rule="neutral.tint.v1", **{"from": [neutral_from]}) for k, h in neutral.items()},
}
P_RAMP, A_RAMP = list(ramps)[0], list(ramps)[1]

# --------------------------------------------------------------------------- tier 2: semantic roles
def alias(path: str) -> str:
    return "{%s}" % path


def on_color(fill_hex: str) -> tuple[str, float, bool]:
    avoid = {c.upper() for c in ob["avoid"]["colors"]}
    cands = [(f"color.brand.{k}", hexof[k]) for k in (SF, BG, TX)] + [(h, h) for h in ("#FFFFFF", "#000000")]
    cands = [c for c in cands if c[1].upper() not in avoid]
    path, h = max(cands, key=lambda c: wcag(c[1], fill_hex))  # first wins a tie, so a brand colour beats a literal
    r = wcag(h, fill_hex)
    return path, r, r >= 4.5


def on_token(fill_path: str, fill_hex: str) -> dict:
    path, r, ok = on_color(fill_hex)
    value = alias(path) if path.startswith("color.") else color_value(path)
    extra = {} if ok else {"needs_confirmation": True, "note": "No allowed colour reaches 4.5:1 on this fill: use it for large text (>= 24 px, or >= 18.66 px bold) and graphics only."}
    return tok("color", value, status="derived", rule="on-color.contrast.v1", **{"from": [fill_path]}, **extra,
               contrast={"against": fill_path, "wcag": round(r, 2), "apca_lc": round(apca(hexof_any(path), fill_hex), 1), "passes_4_5": ok, "passes_3": r >= 3.0})


def hexof_any(path: str) -> str:
    return path if path.startswith("#") else hexof[path.rsplit(".", 1)[1]]


t_primary = tokens_v1["color.primary"]
t_text = tokens_v1["color.text"]
role: dict[str, dict] = {}
role["primary"] = tok("color", alias(f"color.brand.{P}"), "Main brand and action colour", **v1_prov(t_primary, status=v1_status(t_primary)))
role["on-primary"] = on_token("color.role.primary", hexof[P])
role["secondary"] = tok("color", alias(f"color.brand.{S}"), "Second brand colour", status="derived", rule="role.secondary.palette-order.v1",
                        **{"from": [f"color.brand.{S}"]}, role_assumed=True, needs_confirmation=True,
                        note="The value is declared; its role as secondary is assumed from palette order.")
role["on-secondary"] = on_token("color.role.secondary", hexof[S])
t_acc = tokens_v1["color.accent"]
role["accent"] = tok("color", alias(f"color.brand.{A}"), "Highlight / call-to-action colour", **v1_prov(t_acc, status=v1_status(t_acc)))
role["on-accent"] = on_token("color.role.accent", hexof[A])
for name, key, desc in (("background", BG, "Page and slide background"), ("surface", SF, "Cards and panels")):
    t = tokens_v1[f"color.{name}"]
    role[name] = tok("color", alias(f"color.brand.{key}"), desc, **v1_prov(t, status=v1_status(t)))

light_neutrals = [k for k, v in brand.items() if k not in (BG, SF) and hex2oklch(hexof[k])[0] > 0.9 and hex2oklch(hexof[k])[1] < 0.02]
CONT = light_neutrals[0] if light_neutrals else None
if CONT:
    role["surface-container"] = tok("color", alias(f"color.brand.{CONT}"), "Tinted panel, table header", status="derived", rule="role.container.next-neutral.v1",
                                    **{"from": [f"color.brand.{CONT}"]}, role_assumed=True, note="The value is declared; its role is assumed.")
role["on-surface"] = tok("color", alias(f"color.brand.{TX}"), "Body and heading text", **v1_prov(t_text, status=v1_status(t_text)))

backs = [hexof[BG], hexof[SF]] + ([hexof[CONT]] if CONT else [])
muted_step = next(k for k in LADDER if all(wcag(neutral[k], b) >= 4.5 for b in backs))
outline_step = next(k for k in LADDER if all(wcag(neutral[k], b) >= 3.0 for b in backs[:2]))
role["on-surface-variant"] = tok("color", alias(f"color.ramp.neutral.{muted_step}"), "Muted / secondary text", status="derived", rule="role.muted.contrast.v1",
                                 **{"from": ["color.ramp.neutral", "color.role.background", "color.role.surface"]},
                                 contrast={"against": "color.role.background", "wcag": round(wcag(neutral[muted_step], hexof[BG]), 2), "passes_4_5": True})
role["outline"] = tok("color", alias(f"color.ramp.neutral.{outline_step}"), "Borders that must be seen (inputs, table rules)", status="derived", rule="role.outline.contrast.v1", **{"from": ["color.ramp.neutral"]})
role["outline-variant"] = tok("color", alias("color.ramp.neutral.200"), "Decorative hairline", status="derived", rule="role.outline-variant.v1", **{"from": ["color.ramp.neutral"]})

bound = {P, S, A, BG, SF, TX, CONT}
green = next((k for k in brand if k not in bound and 130 <= hex2oklch(hexof[k])[2] <= 160 and hex2oklch(hexof[k])[1] > 0.08), None)
if green:
    role["success"] = tok("color", alias(f"color.brand.{green}"), "Positive status", status="derived", rule="role.status.hue-match.v1", **{"from": [f"color.brand.{green}"]}, role_assumed=True, needs_confirmation=True)
    hexof_role_success = hexof[green]
    role["on-success"] = on_token("color.role.success", hexof[green])
ERR, WARN = oklch2hex(0.55, 0.20, 27), oklch2hex(0.75, 0.15, 75)
role["error"] = tok("color", color_value(ERR), "Negative status. Not a brand colour.", status="defaulted", rule="role.status.default.v1", confidence=0, needs_confirmation=True)
role["on-error"] = on_token("color.role.error", ERR)
role["warning"] = tok("color", color_value(WARN), "Warning status. Not a brand colour.", status="defaulted", rule="role.status.default.v1", confidence=0, needs_confirmation=True)
role["on-warning"] = on_token("color.role.warning", WARN)

# chart series
chart_bg = hexof[SF]


def chart_fit(h: str) -> tuple[str, float]:
    L, C, hue = hex2oklch(h)
    while wcag(oklch2hex(L, C, hue), chart_bg) < 3.0:
        L -= 0.01
    return (h if wcag(h, chart_bg) >= 3.0 else oklch2hex(L, C, hue)), L


fitted = {k: chart_fit(hexof[k])[0] for k in brand if hex2oklch(hexof[k])[1] >= 0.05}
order = [P, A]
for native_only in (True, False):  # pass 1: colours that pass as they are; pass 2: darkened ones fill the gaps
    pool = [k for k in fitted if k not in order and (fitted[k] == hexof[k]) == native_only]
    while pool and len(order) < 6:
        nxt = max(pool, key=lambda k: min(ok_dist(fitted[k], fitted[o]) for o in order))
        if min(ok_dist(fitted[nxt], fitted[o]) for o in order) < 0.08:  # too close to a series already chosen
            break
        order.append(nxt)
        pool.remove(nxt)
chart: dict[str, dict] = {}
chart_hex: list[str] = []
for i, k in enumerate(order, 1):
    h = fitted[k]
    if h == hexof[k]:
        chart[str(i)] = tok("color", alias(f"color.brand.{k}"), status="derived", rule="chart.categorical.v1", **{"from": [f"color.brand.{k}"]})
    else:
        chart[str(i)] = tok("color", color_value(h), status="derived", rule="chart.categorical.v1", **{"from": [f"color.brand.{k}"]},
                            note=f"{brand[k]['$description']} {hexof[k]} is {wcag(hexof[k], chart_bg):.2f}:1 on the chart surface; darkened to OKLCH L {chart_fit(hexof[k])[1]:.2f}.")
    chart_hex.append(h)

# --------------------------------------------------------------------------- fonts and type
t_head, t_body = tokens_v1["font.heading"], tokens_v1["font.body"]
alt_heading = [c["value"] for c in t_head["score_breakdown"] if c["declared"] and c["value"] != t_head["value"]]
DISPLAY = alt_heading[0] if alt_heading else None
SUBST = {"sans-serif": "Inter", "serif": "Source Serif 4"}
FONT_CLASS = {"ABC Diatype": "sans-serif", "Tiempos Text": "serif"}  # static table; NOT in the telli outputs (see fonts[].class_status)


def stack(family: str) -> list[str]:
    cls = FONT_CLASS.get(family, "sans-serif")
    return [family, SUBST[cls]] + (["system-ui"] if cls == "sans-serif" else []) + [cls]


family = {
    "heading": tok("fontFamily", stack(t_head["value"]), "Headings (levels 2-6), interface", **v1_prov(t_head, status="confirmed", alternatives=alt_heading,
                   note="Entries after the first are fallbacks (font.substitute.by-class.v1), not brand facts.")),
    "body": tok("fontFamily", stack(t_body["value"]), "Running text", **v1_prov(t_body, status="confirmed", note="Entries after the first are fallbacks, not brand facts.")),
    "mono": tok("fontFamily", alias("font.family.body"), "Numbers, code", status="derived", rule="font.mono.fallback-body.v1", **{"from": ["font.family.body"]}),
}
ev_by_id = {e["id"]: e for e in bf["evidence"]}
if DISPLAY:
    disp_ev = [e["id"] for e in bf["evidence"] if e["kind"] == "font" and e["raw_value"] == DISPLAY and e["declared"]]
    family["display"] = tok("fontFamily", stack(DISPLAY), "Main headline and pull quotes", status="declared", evidence=disp_ev,
                            confidence=next(c["share"] for c in t_head["score_breakdown"] if c["value"] == DISPLAY), sources=1,
                            note="Declared for 'Heading 1' and 'Heading serif'; the owner answered 'both' to the heading-typeface question.")


def canonical(short: str) -> str:
    for full in (t_head["value"], t_body["value"], DISPLAY or ""):
        if short.lower() in full.lower():
            return full
    return short


ROLE_KEYS = {"Heading 1": "h1", "Heading serif": "heading-serif", "Heading 2": "h2", "Heading 3": "h3", "Heading 4": "h4", "Heading 5": "h5", "Heading 6": "h6", "Body large": "body-lg", "Body": "body", "Eyebrow": "eyebrow"}
type_src = next(s["name"] for s in ob["sources"] if "typography" in s["name"])
type_tokens: dict[str, dict] = {}
px = lambda s: float(s.replace("px", ""))
for row in ob["type_scale"]:
    key = ROLE_KEYS.get(row["role"], slug(row["role"]))
    fam = canonical(row["font"])
    fam_alias = "display" if fam == DISPLAY else ("body" if key.startswith(("body", "eyebrow")) else "heading")
    size, line = px(row["size"]), px(row["line_height"])
    type_tokens[key] = tok("typography", {
        "fontFamily": alias(f"font.family.{fam_alias}"),
        "fontSize": dim(size),
        "fontWeight": row["weight"],
        "lineHeight": round(line / size, 3),
        "letterSpacing": dim(0),
    }, row["role"], status="declared", confidence=0.9, sources=1, source_name=type_src,
        original={"size": row["size"], "line_height": row["line_height"], "font": row["font"]},
        defaulted_fields=["letterSpacing"], note="letterSpacing: type.letter-spacing.default.v1")

ladder = sorted({px(r["size"]) for r in ob["type_scale"] if px(r["size"]) >= px(v1["visuals"]["typography"]["scale"]["body"])})
fit = (ladder[-1] / ladder[0]) ** (1 / (len(ladder) - 1))
RATIOS = [1.125, 1.2, 1.25, 1.333, 1.414, 1.5, 1.618]
ratio = min(RATIOS, key=lambda r: abs(r - fit))
body_px = px(v1["visuals"]["typography"]["scale"]["body"])
sm = round(body_px / ratio * 2) / 2
type_tokens["body-sm"] = tok("typography", {"fontFamily": alias("font.family.body"), "fontSize": dim(sm), "fontWeight": 400,
                                              "lineHeight": type_tokens["body"]["$value"]["lineHeight"], "letterSpacing": dim(0)},
                             "Small print, footnotes", status="derived", rule="type.ratio-fit.v1", **{"from": ["type.body"]},
                             params={"fitted_step": round(fit, 4), "snapped_ratio": ratio, "ladder_px": ladder})

weights_seen = sorted({r["weight"] for r in ob["type_scale"]})
weight = {{400: "regular", 500: "medium", 700: "bold"}.get(w, str(w)): tok("fontWeight", w, status="declared", confidence=0.9, sources=1, source_name=type_src) for w in weights_seen}

# --------------------------------------------------------------------------- spacing, radius
space = {str(n): tok("dimension", dim(n * 4), status="defaulted", rule="space.base4.v1", confidence=0) for n in (1, 2, 3, 4, 6, 8, 12, 16)}
ARCHETYPE, DENSITY = "minimal-technical", "balanced"
RADIUS_BY_ARCH = {"minimal-technical": 8, "corporate-modern": 4, "bold-editorial": 0, "warm-human": 12, "playful": 16, "luxury-classic": 2}
r0 = RADIUS_BY_ARCH[ARCHETYPE]
radius = {
    "none": tok("dimension", dim(0), status="defaulted", rule="radius.archetype-default.v1", confidence=0),
    "sm": tok("dimension", dim(r0 / 2), status="defaulted", rule="radius.archetype-default.v1", confidence=0),
    "md": tok("dimension", dim(r0), status="defaulted", rule="radius.archetype-default.v1", confidence=0, needs_confirmation=True),
    "lg": tok("dimension", dim(r0 * 2), status="defaulted", rule="radius.archetype-default.v1", confidence=0),
    "full": tok("dimension", dim(999), status="defaulted", rule="radius.archetype-default.v1", confidence=0),
}

# --------------------------------------------------------------------------- tier 3: components
k = max(1.0, 24 / px(next(r["size"] for r in ob["type_scale"] if r["role"] == "Body large")))


def scaled(src_key: str, desc: str) -> dict:
    v = dict(type_tokens[src_key]["$value"])
    v["fontSize"] = dim(round(v["fontSize"]["value"] * k))
    return tok("typography", v, desc, status="derived", rule="slide.scale.v1", **{"from": [f"type.{src_key}"]}, params={"k": round(k, 4)},
               original={"value": round(v["fontSize"]["value"] * 0.75, 2), "unit": "pt", "note": "size on a 960 x 540 pt PPTX slide"})


def d(rule: str, **kw):
    return dict(status="derived", rule=rule, **kw)


def ref(path: str, type_: str, desc: str | None = None, rule: str | None = None, status: str = "derived") -> dict:
    return tok(type_, alias(path), desc, status=status, rule=rule or "generator.default.v1", **{"from": [path]})


component = {
    "slide": {
        "canvas-width": tok("dimension", dim(1280), status="defaulted", rule="slide.scale.v1", confidence=0),
        "canvas-height": tok("dimension", dim(720), status="defaulted", rule="slide.scale.v1", confidence=0),
        "padding-x": tok("dimension", dim(64), status="defaulted", rule="generator.default.v1", confidence=0),
        "padding-y": tok("dimension", dim(48), status="defaulted", rule="generator.default.v1", confidence=0),
        "background": ref("color.role.background", "color", rule="generator.default.v1"),
        "title": {"type": scaled("h1", "Cover and section titles"), "color": ref("color.role.on-surface", "color")},
        "heading": {"type": scaled("h2", "Slide headline"), "color": ref("color.role.on-surface", "color")},
        "body": {"type": scaled("body-lg", "Bullets and paragraphs"), "color": ref("color.role.on-surface", "color")},
        "caption": {"type": scaled("eyebrow", "Kicker, footer, source line"), "color": ref("color.role.on-surface-variant", "color")},
    },
    "document": {
        "page-margin": tok("dimension", dim(75.59), status="defaulted", rule="generator.default.v1", confidence=0, original={"value": 20, "unit": "mm"}),
        "h1": ref("type.h3", "typography", "Document title", "document.heading-shift.v1"),
        "h2": ref("type.h4", "typography", None, "document.heading-shift.v1"),
        "h3": ref("type.h5", "typography", None, "document.heading-shift.v1"),
        "body": ref("type.body", "typography", None, "document.heading-shift.v1"),
        "caption": ref("type.body-sm", "typography", None, "document.heading-shift.v1"),
        "color": ref("color.role.on-surface", "color"),
    },
    "table": {
        "header": {"background": ref("color.role.surface-container", "color"), "color": ref("color.role.on-surface", "color"), "type": ref("type.eyebrow", "typography")},
        "cell": {"color": ref("color.role.on-surface", "color"), "type": ref("type.body", "typography")},
        "border": tok("border", {"color": alias("color.role.outline-variant"), "width": dim(1), "style": "solid"}, status="defaulted", rule="generator.default.v1", confidence=0),
    },
    "button": {
        "background": ref("color.role.primary", "color"), "color": ref("color.role.on-primary", "color"),
        "type": ref("type.h6", "typography"), "radius": ref("radius.md", "dimension"),
        "padding-x": ref("space.6", "dimension"), "padding-y": ref("space.3", "dimension"),
    },
    "card": {
        "background": ref("color.role.surface", "color"), "color": ref("color.role.on-surface", "color"),
        "radius": ref("radius.md", "dimension"), "padding": ref("space.6", "dimension"),
        "border": tok("border", {"color": alias("color.role.outline-variant"), "width": dim(1), "style": "solid"}, status="defaulted", rule="generator.default.v1", confidence=0),
    },
    "chart": {
        "series": {n: ref(f"color.chart.{n}", "color", rule="chart.categorical.v1") for n in chart},
        "axis": ref("color.role.outline", "color"), "grid": ref("color.role.outline-variant", "color"),
        "label": ref("type.eyebrow", "typography"),
    },
}

tokens = {
    "color": {"brand": brand, "ramp": ramps, "role": role, "chart": chart},
    "font": {"family": family, "weight": weight},
    "type": type_tokens,
    "space": space,
    "radius": radius,
    "component": component,
}

# --------------------------------------------------------------------------- alias resolution
def get(path: str, tree=None):
    node = tokens if tree is None else tree
    for part in path.split("."):
        node = node[part]
    return node


def resolve(path: str, overrides: dict | None = None):
    seen = []
    while True:
        if path in seen:
            raise ValueError(f"cycle {seen}")
        seen.append(path)
        node = None
        if overrides:
            try:
                node = get(path, overrides)
            except KeyError:
                node = None
        v = (node or get(path))["$value"]
        if isinstance(v, str) and v.startswith("{"):
            path = v[1:-1]
            continue
        return v


def rhex(path: str, overrides=None) -> str:
    return resolve(path, overrides)["hex"]


def walk(node, path=""):
    if isinstance(node, dict) and "$value" in node:
        yield path, node
    elif isinstance(node, dict):
        for kk, vv in node.items():
            if not kk.startswith("$"):
                yield from walk(vv, f"{path}.{kk}" if path else kk)


# --------------------------------------------------------------------------- modes
dark = {"color": {"role": {
    "background": tok("color", alias("color.role.primary"), status="derived", rule="theme.dark.primary-surface.v1", **{"from": ["color.role.primary"]}),
    "surface": tok("color", alias(f"color.ramp.{P_RAMP}.800" if blue_at != "800" else f"color.ramp.{P_RAMP}.900"), status="derived", rule="theme.dark.primary-surface.v1", **{"from": [f"color.ramp.{P_RAMP}"]}),
    "on-surface": tok("color", alias("color.role.on-primary"), status="derived", rule="theme.dark.primary-surface.v1", **{"from": ["color.role.on-primary"]}),
    "on-surface-variant": tok("color", alias(f"color.ramp.{P_RAMP}.200"), status="derived", rule="theme.dark.primary-surface.v1", **{"from": [f"color.ramp.{P_RAMP}"]},
                              contrast={"against": "color.role.primary", "wcag": round(wcag(blue["200"], hexof[P]), 2), "passes_4_5": wcag(blue["200"], hexof[P]) >= 4.5}),
    "outline-variant": tok("color", alias(f"color.ramp.{P_RAMP}.600"), status="derived", rule="theme.dark.primary-surface.v1", **{"from": [f"color.ramp.{P_RAMP}"]}),
}}}


def pt_of(tok_path: str) -> dict:
    v = dict(resolve(tok_path))
    return tok("typography", v, status="derived", rule="print.px-to-pt.v1", **{"from": [tok_path]},
               original={"value": round(v["fontSize"]["value"] * 0.75, 2), "unit": "pt"})


pdf_body = sorted({(e["detail"], e["id"]) for e in bf["evidence"] if e["kind"] == "font" and e["extractor"] == "mupdf" and e["salience"] > 0.3 and "Regular" in (e.get("detail") or "")})
print_mode = {"component": {"document": {
    "body": {**pt_of("type.body"), **{}},
    "h1": pt_of("type.h3"), "h2": pt_of("type.h4"), "h3": pt_of("type.h5"),
}}}
if pdf_body:
    m = re.search(r"up to ([\d.]+) pt", pdf_body[0][0])
    print_mode["component"]["document"]["body"]["$extensions"][NS].update({
        "needs_confirmation": True,
        "alternatives": [{"value": {"value": float(m.group(1)), "unit": "pt"}, "status": "measured", "evidence": [x[1] for x in pdf_body],
                          "note": "Body size measured in the two PDFs. They are set in a typeface the owner rejected, so the declared screen size wins until asked."}],
    })
modes = {
    "theme": {"default": "light", "description": "Slide and page themes. 'light' is the base token tree.", "contexts": {"light": {}, "dark": dark}},
    "medium": {"default": "screen", "description": "Screen (px) and print (pt; CMYK/spot in $extensions.print when a source declares them).", "contexts": {"screen": {}, "print": print_mode}},
}

# --------------------------------------------------------------------------- fonts registry
def font_entry(fam: str, roles: list[str], status: str, weights: list[int], evidence: list[str]) -> dict:
    cls = FONT_CLASS.get(fam, "sans-serif")
    sub = SUBST[cls]
    return {
        "family": fam, "roles": roles, "status": status,
        "class": cls, "class_status": "defaulted",
        "weights": weights,
        "source": {"kind": "unknown", "url": None},
        "licence": "unknown",
        "substitute": {
            "family": sub, "status": "defaulted", "rule": "font.substitute.by-class.v1", "needs_confirmation": True,
            "source": {"kind": "google", "family": sub, "url": "https://fonts.googleapis.com/css2?family=%s:wght@%s&display=swap" % (sub.replace(" ", "+"), ";".join(str(w) for w in weights))},
        },
        "stack": stack(fam),
        "evidence": evidence,
    }


diatype_weights = sorted({r["weight"] for r in ob["type_scale"] if canonical(r["font"]) == t_body["value"]} |
                         ({700} if any(e["raw_value"] == t_body["value"] and "Bold" in (e.get("detail") or "") for e in bf["evidence"]) else set()))
fonts = [font_entry(t_body["value"], ["heading", "body", "mono"], "confirmed", diatype_weights, t_body["evidence"][:8])]
if DISPLAY:
    fonts.append(font_entry(DISPLAY, ["display"], "declared", [400], family["display"]["$extensions"][NS]["evidence"]))
    fonts[-1]["note"] = "The guide says: " + next(e["detail"] for e in bf["evidence"] if e["raw_value"] == DISPLAY and e["declared"] and "weight" in (e.get("detail") or ""))
font_css_url = "https://fonts.googleapis.com/css2?" + "&".join(
    "family=%s:wght@%s" % (f["substitute"]["family"].replace(" ", "+"), ";".join(str(w) for w in f["weights"])) for f in fonts) + "&display=swap"

# --------------------------------------------------------------------------- legacy projection (a)
css_stack = lambda path: ", ".join(f"'{f}'" if " " in f else f for f in resolve(path))
legacy_colors = {
    "primary": rhex("color.role.primary"), "secondary": rhex("color.role.secondary"), "accent": rhex("color.role.accent"),
    "background": rhex("color.role.background"), "surface": rhex("color.role.surface"),
    "text_primary": rhex("color.role.on-surface"), "text_secondary": rhex("color.role.on-surface-variant"),
    # v2 extras (flat, resolved, never null) - ignored by today's generator, one getattr away
    "on_primary": rhex("color.role.on-primary"), "on_secondary": rhex("color.role.on-secondary"), "on_accent": rhex("color.role.on-accent"),
    "surface_container": rhex("color.role.surface-container"), "outline": rhex("color.role.outline"), "outline_variant": rhex("color.role.outline-variant"),
    "success": rhex("color.role.success"), "warning": rhex("color.role.warning"), "error": rhex("color.role.error"),
    "chart": [rhex(f"color.chart.{n}") for n in chart],
}
sz = lambda p: "%gpx" % resolve(p)["fontSize"]["value"]
legacy_typo = {
    "heading_font": resolve("font.family.heading")[0], "body_font": resolve("font.family.body")[0], "mono_font": resolve("font.family.mono")[0],
    "scale": {"h1": sz("type.h1"), "h2": sz("type.h2"), "body": sz("type.body")},
    "display_font": resolve("font.family.display")[0] if DISPLAY else None,
    "stacks": {r: css_stack(f"font.family.{r}") for r in family},
    "weights": {"h1": resolve("type.h1")["fontWeight"], "h2": resolve("type.h2")["fontWeight"], "body": resolve("type.body")["fontWeight"]},
    "line_heights": {"h1": resolve("type.h1")["lineHeight"], "h2": resolve("type.h2")["lineHeight"], "body": resolve("type.body")["lineHeight"]},
    "h1_font": resolve(resolve("type.h1")["fontFamily"][1:-1])[0],
    "font_css_url": font_css_url,
    "slide_scale": {"title": sz("component.slide.title.type"), "heading": sz("component.slide.heading.type"), "body": sz("component.slide.body.type"), "caption": sz("component.slide.caption.type")},
}
field_status = dict(ob["field_status"])
field_status.update({
    "visuals.colors.secondary": "derived", "visuals.colors.text_secondary": "derived", "visuals.typography.mono_font": "derived",
    "visuals.typography.heading_font": "confirmed", "identity.tagline": "measured",
    "visuals.layout_preferences.border_radius": "defaulted", "visuals.layout_preferences.style_archetype": "defaulted", "visuals.layout_preferences.density": "defaulted",
    "visuals.assets.logo_light": "not_found", "visuals.assets.logo_dark": "not_found", "visuals.assets.favicon": "not_found",
})
field_status.pop("visuals.assets", None)
field_status.pop("visuals.layout_preferences", None)

# --------------------------------------------------------------------------- voice, assets, rules
def stmt(value, status, **kw):
    return {"value": value, "status": status, **{a: b for a, b in kw.items() if b is not None}}


guide_story = next(s["name"] for s in ob["sources"] if "story" in s["name"])
site = next(s["name"] for s in ob["sources"] if s["labelled_as"] == "website")
voice = {
    "locale": stmt(bf["brand"]["default_locale"], "defaulted", rule="generator.default.v1", note="Hard-coded in onboarding/src/lib/profile.ts; not detected from the documents."),
    "reference_sentence": stmt(None, "not_found"),
    "audience": stmt(None, "not_found"),
    "tone": [],
    "keywords": [],
    "boilerplate": {
        "tagline": stmt(v1["identity"]["tagline"], "measured", rule="tagline.website-headline.v1", source_name=site),
        "mission": stmt(v1["identity"]["mission"], "declared", quote=v1["identity"]["mission"], source_name=guide_story, note="The source file of a statement is not recorded in the outputs; the story page is the one labelled 'vision, mission, and values'."),
        "vision": stmt(ob["vision"], "declared", quote=ob["vision"], source_name=guide_story),
        "about": stmt(ob["summary"], "derived", rule="summary.model.v1", needs_confirmation=True),
    },
    "legal_lines": [],
    "banned_terms": [],
}
assets = {"logos": [], "favicon": None, "hero_images": [], "generated_assets": [], "imagery": None}
style = {
    "archetype": stmt(ARCHETYPE, "defaulted", rule="layout.sector-default.v1", needs_confirmation=True, note="Sector: " + ob["sector"]["category"] + ". Same value the generator would default to; now it says so."),
    "density": stmt(DENSITY, "defaulted", rule="layout.sector-default.v1", needs_confirmation=True),
}

ex_by_rule: dict[str, dict] = {}
for ex in bf["exemplars"]:
    for rid in ex["rule_ids"]:
        ex_by_rule.setdefault(rid, {"good": [], "bad": []})[ex["polarity"]].append({"content": ex["content"], "why": ex["why"]})
CATALOGUE = {"color_equals": "C1", "font_family": "C6a"}
TOKEN_V2 = {"color.text": "color.role.on-surface", "font.body": "font.family.body", "font.heading": "font.family.heading"}
rules = []
for r in bf["rules"]:
    spec = dict(r["check_spec"])
    ctype = spec.pop("type")
    spec["token"] = TOKEN_V2.get(spec.get("token"), spec.get("token"))
    rules.append({
        "id": r["id"], "statement": r["statement"], "rationale": r["rationale"], "scope": r["scope"], "severity": r["severity"],
        "check": {"kind": r["check_kind"], "type": ctype, "params": spec, "catalogue": CATALOGUE.get(ctype)},
        "status": r["status"], "source": r["source"], "version": r["version"], "confidence": r["posterior"],
        "confirmed_by": r.get("confirmed_by"), "confirmed_at": r.get("confirmed_at"),
        "exemplars": ex_by_rule.get(r["id"], {"good": [], "bad": []}),
    })
if DISPLAY:
    rules.append({
        "id": "font-display-weight", "statement": f"Set {DISPLAY} in regular weight only.", "rationale": "The typography page of the brand guide says: " + fonts[-1]["note"].split(": ", 1)[1] + ".",
        "scope": {"doc_types": ["*"], "medium": ["*"]}, "severity": "warning",
        "check": {"kind": "exact", "type": "font_weight_in", "params": {"token": "font.family.display", "allowed": [400]}, "catalogue": None},
        "status": "candidate", "source": "extraction", "version": 1, "confidence": 0.9, "confirmed_by": None, "confirmed_at": None,
        "evidence": [e["id"] for e in bf["evidence"] if e["raw_value"] == DISPLAY and e["declared"] and "weight" in (e.get("detail") or "")],
        "exemplars": {"good": [], "bad": []},
    })
for fg, bg, label in (("color.role.on-primary", "color.role.primary", "text on the primary colour"), ("color.role.on-accent", "color.role.accent", "text on the accent colour")):
    rr = wcag(rhex(fg), rhex(bg))
    rules.append({
        "id": "contrast-" + bg.rsplit(".", 1)[1], "statement": f"Use {rhex(fg)} for {label} {rhex(bg)} ({rr:.2f}:1).",
        "rationale": "Computed with the WCAG 2.x formula, unrounded; 4.5:1 is the minimum for normal text.",
        "scope": {"doc_types": ["*"], "medium": ["*"]}, "severity": "blocking",
        "check": {"kind": "exact", "type": "contrast_min", "params": {"foreground": fg, "background": bg, "min": 4.5, "measured": round(rr, 3)}, "catalogue": "C3"},
        "status": "candidate", "source": "computed", "version": 1, "confidence": 1, "confirmed_by": None, "confirmed_at": None,
        "exemplars": {"good": [], "bad": []},
    })

# --------------------------------------------------------------------------- quality score
TRUST = {"confirmed": 1.0, "declared": 0.9, "measured": 0.6, "derived": 0.4, "defaulted": 0.1, "not_found": 0.0}


def st(path: str) -> str:
    return get(path)["$extensions"][NS]["status"]


SLOTS = [  # (id, weight, status, what to ask for)
    ("color.primary", 3, st("color.role.primary"), "Confirm the primary colour."),
    ("color.text", 3, st("color.role.on-surface"), "Confirm the text colour."),
    ("color.background", 3, st("color.role.background"), "Confirm the page background."),
    ("font.body", 3, st("font.family.body"), "Confirm the body typeface."),
    ("font.heading", 3, st("font.family.heading"), "Confirm the heading typeface."),
    ("color.secondary", 2, st("color.role.secondary"), "Which colour is your second brand colour? (A/B from the palette)"),
    ("color.accent", 2, st("color.role.accent"), "Confirm the accent colour."),
    ("color.surface", 2, st("color.role.surface"), "Confirm the card/panel colour."),
    ("type.scale", 2, st("type.h1"), "Upload a document or page that shows your heading and body sizes."),
    ("assets.logo", 2, "not_found", "Upload the logo (SVG preferred) for light backgrounds."),
    ("voice.tone", 2, "not_found", "Upload a tone-of-voice or writing guide, or pick between two sample sentences."),
    ("voice.audience", 2, "not_found", "Who do you write for? One sentence, or point to the page that says it."),
    ("fonts.loadable", 2, "defaulted", "Upload the font files (or name the licence) for " + " and ".join(f["family"] for f in fonts) + "."),
    ("color.muted", 1, st("color.role.on-surface-variant"), "Confirm the secondary text colour."),
    ("font.mono", 1, st("font.family.mono"), "Do you use a monospace face for numbers or code?"),
    ("layout.radius", 1, st("radius.md"), "Sharp or rounded corners? (A/B)"),
    ("layout.archetype", 1, "defaulted", "Which of two sample slides looks more like you? (A/B)"),
    ("layout.density", 1, "defaulted", "Airy or dense pages? (A/B)"),
    ("layout.spacing", 1, st("space.4"), "Upload a designed document so margins and gaps can be measured."),
    ("assets.logo_dark", 1, "not_found", "Upload the logo for dark backgrounds."),
    ("assets.favicon", 1, "not_found", "Give the website URL of the favicon or upload the icon."),
    ("assets.imagery", 1, "not_found", "Upload two or three typical images."),
    ("voice.keywords", 1, "not_found", "Name three to five terms you always use."),
    ("voice.tagline", 1, "measured", "Is the website headline your tagline?"),
    ("voice.mission", 1, "declared", "Confirm the mission sentence."),
    ("color.status", 1, st("color.role.error"), "Do you have colours for error and warning?"),
    ("color.chart", 1, st("color.chart.1"), "Confirm the chart colour order."),
    ("print.color", 1, "not_found", "Upload a print guideline (CMYK / Pantone values)."),
    ("rules.confirmed", 1, "confirmed" if sum(r["status"] == "confirmed" for r in rules) >= 2 else "not_found", "Answer the open questions."),
]
W = sum(w for _, w, _, _ in SLOTS)
coverage = sum(w for _, w, s, _ in SLOTS if s not in ("defaulted", "not_found")) / W
trust = sum(w * TRUST[s] for _, w, s, _ in SLOTS) / W

PAIRS = [  # (foreground, background, minimum, mode overrides)
    ("color.role.on-surface", "color.role.background", 4.5, None), ("color.role.on-surface", "color.role.surface", 4.5, None),
    ("color.role.on-surface", "color.role.surface-container", 4.5, None),
    ("color.role.on-surface-variant", "color.role.background", 4.5, None), ("color.role.on-surface-variant", "color.role.surface", 4.5, None),
    ("color.role.on-primary", "color.role.primary", 4.5, None), ("color.role.on-secondary", "color.role.secondary", 4.5, None),
    ("color.role.on-accent", "color.role.accent", 4.5, None), ("color.role.on-success", "color.role.success", 4.5, None),
    ("color.role.on-error", "color.role.error", 4.5, None), ("color.role.on-warning", "color.role.warning", 4.5, None),
    ("color.role.primary", "color.role.background", 3.0, None), ("color.role.accent", "color.role.background", 3.0, None),
    ("color.role.outline", "color.role.background", 3.0, None),
    ("color.role.on-surface", "color.role.background", 4.5, "dark"), ("color.role.on-surface-variant", "color.role.background", 4.5, "dark"),
    ("color.role.accent", "color.role.background", 3.0, "dark"),
] + [(f"color.chart.{n}", "color.role.surface", 3.0, None) for n in chart]
contrast_rows = []
for fg, bg, mn, mode in PAIRS:
    ov = dark if mode == "dark" else None
    r = wcag(rhex(fg, ov), rhex(bg, ov))
    contrast_rows.append({"foreground": fg, "background": bg, "theme": mode or "light", "fg_hex": rhex(fg, ov), "bg_hex": rhex(bg, ov),
                          "wcag": round(r, 2), "apca_lc": round(apca(rhex(fg, ov), rhex(bg, ov)), 1), "min": mn, "pass": r >= mn})
contrast = sum(c["pass"] for c in contrast_rows) / len(contrast_rows)

prims = list(hexof.items())
declared_keys = {kk for kk, vv in brand.items() if vv["$extensions"][NS]["status"] in ("declared", "confirmed")}
dupes = [(a, b) for i, (a, ha) in enumerate(prims) for b, hb in prims[i + 1 :] if ok_dist(ha, hb) < 0.02 and not (a in declared_keys and b in declared_keys)]
all_values = json.dumps(tokens)
checks = [
    ("aliases_resolve", all(resolve(p) is not None for p, _ in walk(tokens)), None),
    ("no_open_questions", ob["open_questions"] == 0, None),
    ("legacy_matches_tokens", legacy_colors["primary"] == rhex("color.role.primary") and legacy_typo["body_font"] == resolve("font.family.body")[0], None),
    ("type_scale_monotonic", all(resolve(f"type.h{i}")["fontSize"]["value"] > resolve(f"type.h{i+1}")["fontSize"]["value"] for i in range(1, 6)), None),
    ("no_near_duplicate_primitives", not dupes, None if not dupes else f"{len(dupes)} pair(s) closer than OKLab 0.02: " + ", ".join(f"{a}/{b}" for a, b in dupes)),
    ("no_rejected_value_in_tokens", not any(v in all_values for v in ob["avoid"]["colors"] + ob["avoid"]["fonts"]), None),
    ("fonts_loadable_or_substituted", all(f["source"]["kind"] != "unknown" or f.get("substitute") for f in fonts), None),
    ("flat_h1_font_matches_heading_font", legacy_typo["h1_font"] == legacy_typo["heading_font"],
     f"scale.h1 ({legacy_typo['scale']['h1']}) is declared for {legacy_typo['h1_font']}, but the flat heading_font is {legacy_typo['heading_font']}; a v1 reader sets the main headline in the wrong typeface."),
]
consistency = sum(ok for _, ok, _ in checks) / len(checks)
score = round(100 * (0.30 * coverage + 0.40 * trust + 0.15 * contrast + 0.15 * consistency))
by_status: dict[str, int] = {}
for _, t in list(walk(tokens)):
    s = t["$extensions"][NS]["status"]
    by_status[s] = by_status.get(s, 0) + 1
n_tok = sum(by_status.values())
by_tier: dict[str, dict[str, int]] = {}
for pth, t in walk(tokens):
    tier = "3_component" if pth.startswith("component.") else "2_semantic" if pth.startswith(("color.role.", "color.chart.", "font.family.")) else "1_derived_scale" if pth.startswith(("color.ramp.", "space.", "radius.")) or pth == "type.body-sm" else "1_primitive"
    by_tier.setdefault(tier, {}).setdefault(t["$extensions"][NS]["status"], 0)
    by_tier[tier][t["$extensions"][NS]["status"]] += 1
nxt = sorted(((w * (1 - TRUST[s]), i, sid, w, s, ask) for i, (sid, w, s, ask) in enumerate(SLOTS) if TRUST[s] < 0.9), reverse=True)
quality = {
    "score": score,
    "grade": "A" if score >= 85 else "B" if score >= 70 else "C" if score >= 50 else "D",
    "renderable": all(TRUST[s] > 0.1 for sid, w, s, _ in SLOTS if w == 3),
    "formula": "score = 100 x (0.30 coverage + 0.40 trust + 0.15 contrast + 0.15 consistency)",
    "coverage": round(coverage, 3), "trust": round(trust, 3), "contrast": round(contrast, 3), "consistency": round(consistency, 3),
    "tokens": {"total": n_tok, "by_status": dict(sorted(by_status.items())), "by_tier": dict(sorted(by_tier.items())),
               "share_brand_fact": round(sum(by_status.get(s, 0) for s in ("confirmed", "declared", "measured")) / n_tok, 3),
               "share_guess": round(sum(by_status.get(s, 0) for s in ("derived", "defaulted")) / n_tok, 3)},
    "slots": [{"id": sid, "weight": w, "status": s} for sid, w, s, _ in SLOTS],
    "contrast_pairs": contrast_rows,
    "consistency_checks": [{"id": cid, "pass": ok, **({"detail": det} if det else {})} for cid, ok, det in checks],
    "next_actions": sorted(({"slot": sid, "ask": ask, "status": s, "gain_points": round(100 * (0.40 * w * (1 - TRUST[s]) + (0.30 * w if s in ("defaulted", "not_found") else 0)) / W, 1)} for _, _, sid, w, s, ask in nxt),
                           key=lambda a: -a["gain_points"])[:8],
}

# --------------------------------------------------------------------------- assemble
doc = {
    "$schema": "./master_brand.v2.schema.json",
    "schema_version": "2.0",
    "brand_id": v1["brand_id"],
    "source_url": v1["source_url"],
    "updated_at": v1["updated_at"],
    "identity": v1["identity"],
    "visuals": {
        "colors": legacy_colors,
        "typography": legacy_typo,
        "assets": v1["visuals"]["assets"],
        "layout_preferences": {"border_radius": "%gpx" % r0, "style_archetype": ARCHETYPE, "density": DENSITY},
    },
    "learned_preferences": v1["learned_preferences"],
    "onboarding": {**{kk: vv for kk, vv in ob.items() if kk != "field_status"}, "field_status": field_status},
    "tokens": tokens,
    "modes": modes,
    "fonts": fonts,
    "assets": assets,
    "style": style,
    "voice": voice,
    "rules": rules,
    "derivation_rules": {rid: text for rid, text in RULES.items() if rid in all_values or rid in json.dumps([modes, fonts, voice, rules, style])},
    "quality": quality,
    "evidence_ref": {"file": "brand-file.json", "schema": bf["schema"], "id_prefix": "ev_", "rows": len(bf["evidence"])},
}
doc["onboarding"]["note"] = ob["note"] + " v2: null now only appears where no safe derivation exists; see tokens[...].$extensions for how each value got here."

if __name__ == "__main__":
    text = json.dumps(doc, indent=2, ensure_ascii=False)
    text = re.sub(r"\[\s*((?:-?[\d.]+|\"[^\"\n{}\[\]]{0,40}\")(?:,\s*(?:-?[\d.]+|\"[^\"\n{}\[\]]{0,40}\"))*)\s*\]", lambda m: "[" + re.sub(r",\s+", ", ", m.group(1)) + "]", text)
    text = re.sub(r"\{\s*\"value\": (-?[\d.]+),\s*\"unit\": \"(\w+)\"\s*\}", r'{"value": \1, "unit": "\2"}', text)
    OUT.write_text(text + "\n")
    print(f"wrote {OUT} ({OUT.stat().st_size / 1024:.1f} KB), {n_tok} tokens, score {score}")
    if "--report" in sys.argv:
        print("APCA self-test (expect 106.0 / -107.9):", round(apca("#000000", "#FFFFFF"), 1), round(apca("#FFFFFF", "#000000"), 1))
        print("primary OKLCH", [round(x, 3) for x in hex2oklch(hexof[P])], "anchor", blue_at, "| accent", [round(x, 3) for x in hex2oklch(hexof[A])], orange_at)
        print("background OKLCH", [round(x, 4) for x in (bgL, bgC, bgH)], "muted", muted_step, neutral[muted_step], "outline", outline_step, neutral[outline_step])
        print("ramp", P_RAMP, blue); print("ramp", A_RAMP, orange); print("neutral", neutral)
        print("type fit", round(fit, 4), "->", ratio, "ladder", ladder, "k", k)
        print("legacy colours", json.dumps(legacy_colors)); print("legacy typo", json.dumps(legacy_typo, indent=1))
        print("chart order", order, chart_hex)
        for c in contrast_rows:
            print(f"  {'PASS' if c['pass'] else 'FAIL'} {c['wcag']:>5}:1 (min {c['min']}) Lc {c['apca_lc']:>6} {c['fg_hex']} on {c['bg_hex']} [{c['theme']}] {c['foreground']} / {c['background']}")
        print("generator's hard-coded pairs on telli:")
        g = legacy_colors
        for label, fg, bg, mn in (("#FFFFFF on primary (dark slide text)", "#FFFFFF", g["primary"], 4.5), ("#FFFFFF on secondary (badge)", "#FFFFFF", g["secondary"], 4.5),
                                  ("#0F172A on accent (pill, CTA)", "#0F172A", g["accent"], 4.5), ("primary on accent (.brand-btn-primary)", g["primary"], g["accent"], 4.5),
                                  ("accent on primary (badge on dark slide)", g["accent"], g["primary"], 3.0), ("accent on background (bullet marker, metric)", g["accent"], g["background"], 3.0),
                                  ("secondary on background", g["secondary"], g["background"], 3.0), ("default #475569 on surface (if text_secondary null)", "#475569", g["surface"], 4.5),
                                  ("#FFFFFF on accent", "#FFFFFF", g["accent"], 4.5)):
            print(f"  {'PASS' if wcag(fg, bg) >= mn else 'FAIL'} {wcag(fg, bg):5.2f}:1 (min {mn}) {label}")
        print(json.dumps({kk: vv for kk, vv in quality.items() if kk not in ("contrast_pairs", "slots")}, indent=1))
