"""Shared helpers for the utility_* experiments (code only, no dataset content)."""
import collections, json, math, os, re
from pathlib import Path

M3_ROLES = {
    "primary", "on-primary", "primary-container", "on-primary-container", "secondary", "on-secondary", "secondary-container",
    "on-secondary-container", "tertiary", "on-tertiary", "tertiary-container", "on-tertiary-container", "error", "on-error",
    "error-container", "on-error-container", "background", "on-background", "surface", "on-surface", "surface-variant",
    "on-surface-variant", "outline", "outline-variant", "inverse-surface", "inverse-on-surface", "inverse-primary", "surface-tint",
    "surface-dim", "surface-bright", "surface-container-lowest", "surface-container-low", "surface-container",
    "surface-container-high", "surface-container-highest", "primary-fixed", "primary-fixed-dim", "on-primary-fixed",
    "on-primary-fixed-variant", "secondary-fixed", "secondary-fixed-dim", "on-secondary-fixed", "on-secondary-fixed-variant",
    "tertiary-fixed", "tertiary-fixed-dim", "on-tertiary-fixed", "on-tertiary-fixed-variant",
}

# Tailwind v3 default palette, the 500/600 steps people paste as "brand" colours, plus other framework defaults.
FRAMEWORK_PRIMARIES = {
    "#3B82F6", "#2563EB", "#1D4ED8", "#6366F1", "#4F46E5", "#4338CA", "#8B5CF6", "#7C3AED", "#A855F7", "#9333EA", "#EC4899", "#DB2777",
    "#EF4444", "#DC2626", "#F97316", "#EA580C", "#F59E0B", "#D97706", "#EAB308", "#22C55E", "#16A34A", "#10B981", "#059669",
    "#14B8A6", "#0D9488", "#06B6D4", "#0891B2", "#0EA5E9", "#0284C7", "#F43F5E", "#E11D48", "#84CC16", "#D946EF",
    "#0F172A", "#111827", "#18181B", "#171717",            # slate/gray/zinc/neutral 900 used as "primary"
    "#6750A4", "#D0BCFF", "#6200EE", "#BB86FC", "#1976D2", "#2196F3", "#3F51B5",   # Material baselines
    "#0D6EFD", "#007BFF", "#1677FF", "#1890FF", "#0070F3", "#007AFF", "#0A84FF",  # Bootstrap, Ant, Vercel, iOS
    "#000000", "#FFFFFF",
}


def safe_dir_file(base_dir, filename):
    """Resolve a filename strictly inside `base_dir` to prevent path traversal."""
    base = Path(base_dir).resolve()
    name = os.path.basename(filename)
    if not name or name in (".", ".."):
        raise ValueError(f"Invalid filename: {filename!r}")
    target = (base / name).resolve()
    if not target.is_relative_to(base):
        raise ValueError(f"Path escapes base directory: {filename!r}")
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


def load(cache_dir):
    with safe_dir_file(cache_dir, "tokens.jsonl").open(encoding="utf-8") as fh:
        for line in fh:
            yield json.loads(line)


HEX = re.compile(r"^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$")


def norm_hex(v):
    """'#abc' / '#AABBCCFF' -> '#AABBCC'; anything else (rgba, oklch, refs) -> None."""
    if not isinstance(v, str):
        return None
    m = HEX.match(v.strip())
    if not m:
        return None
    h = m.group(1)
    if len(h) == 3:
        h = "".join(ch * 2 for ch in h)
    return "#" + h[:6].upper()


def rgb(h):
    return tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))


def _lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def lum(h):
    r, g, b = (_lin(x) for x in rgb(h))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a, b):
    la, lb = lum(a), lum(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


def oklch(h):
    r, g, b = (_lin(x) for x in rgb(h))
    l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
    m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
    s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b
    l_, m_, s_ = (x ** (1 / 3) for x in (l, m, s))
    L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_
    a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_
    bb = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
    C = math.hypot(a, bb)
    hh = math.degrees(math.atan2(bb, a)) % 360
    return L, C, hh


def hue_diff(a, b):
    d = abs(a - b) % 360
    return 360 - d if d > 180 else d


def px(v):
    """'16px' | '1rem' | '12pt' | 16 -> px float, else None."""
    m = re.match(r"^(-?[\d.]+)\s*(px|rem|em|pt)?$", str(v).strip())
    if not m:
        return None
    try:
        x = float(m.group(1))
    except ValueError:
        return None
    u = m.group(2) or "px"
    return x * 16 if u in ("rem", "em") else x * 96 / 72 if u == "pt" else x


SERIF = re.compile(r"(?<!sans-)(?<!sans )serif|georgia|times|garamond|playfair|merriweather|lora\b|baskerville|cormorant|fraunces|newsreader|crimson|bodoni|didot|spectral|literata|tiempos|canela|caslon|bitter|domine|gelasio|cardo|alegreya(?! sans)|vollkorn|charter|palatino|minion|noto serif|pt serif|dm serif|source serif|instrument serif|libre", re.I)
MONO = re.compile(r"mono|courier|consolas|menlo|code\b|jetbrains|sf mono|fira code", re.I)


def font_class(fam):
    if not fam:
        return None
    first = str(fam).split(",")[0]
    if MONO.search(first):
        return "mono"
    if SERIF.search(first):
        return "serif"
    return "sans"


def hex_colors(rec):
    """name(lowercased) -> '#RRGGBB' for flat hex colour tokens."""
    out = {}
    for k, v in rec["colors"].items():
        h = norm_hex(v) if isinstance(v, str) else None
        if h:
            out[k.lower()] = h
    return out


def is_m3(cols):
    """Material 3 / Stitch-style role set (generator output, tones are algorithmic)."""
    return len(M3_ROLES & set(cols)) >= 20


def repo_groups(recs):
    """Union-find over files that share a repository: a group never straddles train and test."""
    parent = {}

    def find(x):
        while parent.setdefault(x, x) != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for r in recs:
        ids = [f"r{i}" for i in r["repos"]] or [f"s{r['sha']}"]
        a = find(ids[0])
        for b in ids[1:]:
            parent[find(b)] = a
    return {r["sha"]: find(f"r{r['repos'][0]}" if r["repos"] else f"s{r['sha']}") for r in recs}


def quantiles(vals, qs=(0.1, 0.25, 0.5, 0.75, 0.9)):
    v = sorted(vals)
    if not v:
        return None
    return [round(v[min(len(v) - 1, int(q * len(v)))], 4) for q in qs]


def share(counter, n=None, top=10, digits=1):
    n = n or sum(counter.values()) or 1
    return [[k, round(100 * c / n, digits)] for k, c in collections.Counter(counter).most_common(top)]
