"""SSRF-Hardened External Platform Surface Crawler & Brand Drift Assessor (`src/design_tools/surface_assessor.py`).

Crawls one or more public web surfaces (e.g., homepage, pricing, docs, careers, blog),
extracts deterministic visual, typographic, CSS custom property, and voice/copy signatures
using stdlib `html.parser` + linked same-origin stylesheet parsing (zero browser overhead),
and evaluates cross-surface brand drift against either:
- an existing Markedown `BrandMaster`, or
- an auto-inferred baseline from the root homepage when exploring a new platform standalone.
"""

from __future__ import annotations

import ipaddress
import logging
import re
import socket
from collections import Counter
from html.parser import HTMLParser
from typing import Any, Literal
from urllib.parse import urljoin, urlparse, urlunparse

import httpx
from pydantic import BaseModel, Field

from src.design_tools.brand_audit import GENERIC_COPY_CLICHES
from src.design_tools.brand_graph import (
    BrandGraphEdge,
    BrandGraphNode,
    BrandGraphSnapshot,
    build_brand_graph,
    merge_external_surfaces_into_graph,
)
from src.design_tools.color_math import delta_e_00, is_neutral
from src.models.brand import (
    BrandIdentity,
    BrandMaster,
    BrandVisuals,
    ColorPalette,
    Typography,
)

logger = logging.getLogger(__name__)

SurfaceRouteRole = Literal[
    "homepage",
    "pricing",
    "docs",
    "product",
    "about",
    "careers",
    "blog",
    "brand",
    "legal",
    "other",
]
SurfaceClusterLabel = Literal["on_brand", "minor_drift", "off_brand_outlier"]

MAX_FETCH_BYTES = 1_500_000
MAX_CSS_BYTES = 500_000
MAX_REDIRECTS = 3
DEFAULT_TIMEOUT_S = 8.0
DEFAULT_USER_AGENT = "MarkedownBrandGraphAssessor/1.0 (+https://markedown.local)"

_HEX_RE = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")
_RGB_RE = re.compile(
    r"rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([0-9.]+))?\s*\)",
    re.IGNORECASE,
)
_CSS_VAR_RE = re.compile(r"(--[a-zA-Z0-9_-]{2,48})\s*:\s*([^;}{]+);")
_FONT_FAMILY_RE = re.compile(r"font-family\s*:\s*([^;}{]+)", re.IGNORECASE)
_GOOGLE_FONT_FAMILY_RE = re.compile(r"family=([^&:]+)", re.IGNORECASE)

_GENERIC_FONT_KEYWORDS: frozenset[str] = frozenset(
    {
        "sans-serif",
        "serif",
        "monospace",
        "system-ui",
        "-apple-system",
        "blinkmacsystemfont",
        "ui-sans-serif",
        "ui-serif",
        "ui-monospace",
        "inherit",
        "initial",
        "unset",
        "cursive",
        "fantasy",
        "emoji",
        "math",
        "fangsong",
        "var",
    }
)

_BLOCKED_HOST_SUFFIXES: tuple[str, ...] = (".local", ".internal", ".localhost", ".lan", ".home")


# ---------------------------------------------------------------------------
# SSRF-Hardened Public URL Validation
# ---------------------------------------------------------------------------


def _normalize_hex(raw: str) -> str | None:
    cleaned = raw.strip().lstrip("#")
    if len(cleaned) == 3 and re.fullmatch(r"[0-9a-fA-F]{3}", cleaned):
        cleaned = "".join(ch * 2 for ch in cleaned)
    if not re.fullmatch(r"[0-9a-fA-F]{6}", cleaned):
        return None
    return f"#{cleaned.upper()}"


def _rgb_to_hex(r: int, g: int, b: int) -> str | None:
    if not (0 <= r <= 255 and 0 <= g <= 255 and 0 <= b <= 255):
        return None
    return f"#{r:02X}{g:02X}{b:02X}"


def _is_public_ip(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    # `is_global` is False for loopback, private RFC1918, link-local (169.254.x.x), multicast, unspecified
    return bool(ip.is_global and not ip.is_private and not ip.is_loopback and not ip.is_link_local and not ip.is_multicast and not ip.is_reserved)


def validate_public_http_url(url: str, *, resolve_dns: bool = True) -> str:
    """Validate that `url` is a safe public `http(s)` target (blocks SSRF to local/private networks)."""
    raw = (url or "").strip()
    if not raw or any(ch in raw for ch in ("\x00", "\r", "\n")):
        raise ValueError("URL must be a non-empty http(s) address.")
    if not re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*://", raw):
        raw = f"https://{raw}"

    parsed = urlparse(raw)
    if parsed.scheme.lower() not in {"http", "https"}:
        raise ValueError(f"Unsupported URL scheme '{parsed.scheme}'. Only http and https are permitted.")
    if parsed.username or parsed.password:
        raise ValueError("Credentials in URLs are not permitted.")
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host or "." not in host:
        raise ValueError(f"Host '{host or raw}' is not a valid public domain.")
    if host == "localhost" or any(host.endswith(suf) for suf in _BLOCKED_HOST_SUFFIXES):
        raise ValueError(f"Local or internal host '{host}' is blocked.")

    # Reject raw IP literals unless strictly public
    try:
        ipaddress.ip_address(host)
        if not _is_public_ip(host):
            raise ValueError(f"Non-public IP address '{host}' is blocked.")
    except ValueError as exc:
        if "blocked" in str(exc):
            raise
        # Hostname — optionally resolve DNS and verify every returned IP is strictly public
        if resolve_dns:
            try:
                infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), proto=socket.IPPROTO_TCP)
            except socket.gaierror as gai_exc:
                raise ValueError(f"Could not resolve host '{host}': {gai_exc}") from gai_exc
            if not infos:
                raise ValueError(f"No DNS records resolved for '{host}'.")
            for info in infos:
                resolved_ip = info[4][0]
                if not _is_public_ip(resolved_ip):
                    raise ValueError(f"Host '{host}' resolved to non-public IP '{resolved_ip}'.")

    clean_path = parsed.path or "/"
    normalized = urlunparse((parsed.scheme.lower(), parsed.netloc, clean_path, "", parsed.query, ""))
    return normalized


# ---------------------------------------------------------------------------
# Deterministic HTML & CSS Signature Extractor
# ---------------------------------------------------------------------------


class SurfaceSignature(BaseModel):
    """Deterministic visual, typographic, and copy signature extracted from a single web page."""

    url: str
    route_role: SurfaceRouteRole = "other"
    title: str = ""
    meta_description: str = ""
    theme_color: str | None = None
    headlines: list[str] = Field(default_factory=list)
    cta_labels: list[str] = Field(default_factory=list)
    css_variables: dict[str, str] = Field(default_factory=dict)
    colors: list[str] = Field(default_factory=list, description="Top observed hex colors ordered by frequency")
    chromatic_colors: list[str] = Field(default_factory=list, description="Top non-neutral brand hex colors")
    fonts: list[str] = Field(default_factory=list, description="Observed font families ordered by frequency")
    word_count: int = 0
    avg_sentence_words: float = 0.0
    exclamation_count: int = 0
    cliche_hits: list[str] = Field(default_factory=list)
    discovered_links: list[str] = Field(default_factory=list)
    stylesheet_urls: list[str] = Field(default_factory=list)


class SurfaceDriftItem(BaseModel):
    """Cross-surface brand alignment & drift evaluation for one crawled URL."""

    url: str
    route_role: SurfaceRouteRole
    title: str = ""
    alignment_score: int = Field(ge=0, le=100)
    cluster: SurfaceClusterLabel
    color_drift_avg_de00: float | None = None
    font_match_ratio: float = 1.0
    voice_alignment_score: int = Field(ge=0, le=100, default=100)
    matched_colors: list[str] = Field(default_factory=list)
    rogue_colors: list[dict[str, Any]] = Field(default_factory=list)
    rogue_fonts: list[str] = Field(default_factory=list)
    cliche_hits: list[str] = Field(default_factory=list)
    findings: list[str] = Field(default_factory=list)


class SurfaceAssessmentReport(BaseModel):
    """Complete external platform multi-surface brand drift report."""

    root_url: str
    baseline_mode: Literal["brand_master", "homepage_inferred"]
    brand_id: str
    surfaces_crawled: int
    overall_cohesion_score: int = Field(ge=0, le=100)
    on_brand_count: int = 0
    minor_drift_count: int = 0
    outlier_count: int = 0
    canonical_colors: list[str] = Field(default_factory=list)
    canonical_fonts: list[str] = Field(default_factory=list)
    surfaces: list[SurfaceDriftItem] = Field(default_factory=list)
    errors: list[dict[str, str]] = Field(default_factory=list)


def classify_route_role(url: str, title: str = "") -> SurfaceRouteRole:
    """Classify a web page URL/title into a semantic brand touchpoint role."""
    parsed = urlparse(url)
    path = (parsed.path or "/").strip().lower()
    if path in {"", "/"}:
        return "homepage"
    blob = f"{path} {title.lower()}"
    role_rules: list[tuple[SurfaceRouteRole, tuple[str, ...]]] = [
        ("brand", ("/brand", "brand-kit", "brandkit", "press-kit", "styleguide", "design-system")),
        ("pricing", ("/pricing", "/plans", "/billing", "pricing")),
        ("docs", ("/docs", "/documentation", "/developers", "/api", "/reference", "/guide")),
        ("careers", ("/careers", "/jobs", "/hiring", "/join", "candidate")),
        ("blog", ("/blog", "/news", "/journal", "/articles", "/stories", "/changelog")),
        ("about", ("/about", "/company", "/story", "/mission", "/team")),
        ("legal", ("/legal", "/privacy", "/terms", "/imprint", "/impressum", "/security", "/dpa")),
        ("product", ("/product", "/platform", "/features", "/solutions", "/use-cases")),
    ]
    for role, needles in role_rules:
        if any(needle in blob for needle in needles):
            return role
    return "other"


class _SurfaceHTMLParser(HTMLParser):
    def __init__(self, base_url: str) -> None:
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.in_title = False
        self.in_style = False
        self.in_script = False
        self.heading_depth = 0
        self.cta_depth = 0

        self.title_parts: list[str] = []
        self.style_blocks: list[str] = []
        self.inline_styles: list[str] = []
        self.headlines: list[str] = []
        self._current_heading: list[str] = []
        self.cta_labels: list[str] = []
        self._current_cta: list[str] = []
        self.body_text_parts: list[str] = []
        self.meta_description: str = ""
        self.theme_color: str | None = None
        self.stylesheet_urls: list[str] = []
        self.google_fonts: list[str] = []
        self.links: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}

        if attr_map.get("style"):
            self.inline_styles.append(attr_map["style"])

        if t == "title":
            self.in_title = True
        elif t == "style":
            self.in_style = True
        elif t in {"script", "noscript", "svg"}:
            self.in_script = True
        elif t in {"h1", "h2", "h3"}:
            self.heading_depth += 1
            self._current_heading = []
        elif t == "button" or (
            t == "a" and any(k in attr_map.get("class", "").lower() for k in ("btn", "button", "cta"))
        ):
            self.cta_depth += 1
            self._current_cta = []
        elif t == "meta":
            name = attr_map.get("name", "").lower()
            prop = attr_map.get("property", "").lower()
            content = attr_map.get("content", "").strip()
            if name == "description" or (prop == "og:description" and not self.meta_description):
                if content:
                    self.meta_description = content[:300]
            elif name == "theme-color" and content:
                self.theme_color = _normalize_hex(content)
        elif t == "link":
            rel = attr_map.get("rel", "").lower()
            href = attr_map.get("href", "").strip()
            if "stylesheet" in rel and href:
                full = urljoin(self.base_url, href)
                if "fonts.googleapis.com" in full.lower():
                    for fam_match in _GOOGLE_FONT_FAMILY_RE.findall(full):
                        clean_fam = fam_match.replace("+", " ").split(":")[0].strip()
                        if clean_fam:
                            self.google_fonts.append(clean_fam)
                else:
                    self.stylesheet_urls.append(full)

        if t == "a" and attr_map.get("href"):
            href = attr_map["href"].strip()
            if href and not href.startswith(("#", "mailto:", "tel:", "javascript:")):
                self.links.append(urljoin(self.base_url, href))

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "title":
            self.in_title = False
        elif t == "style":
            self.in_style = False
        elif t in {"script", "noscript", "svg"}:
            self.in_script = False
        elif t in {"h1", "h2", "h3"} and self.heading_depth > 0:
            self.heading_depth -= 1
            text = " ".join("".join(self._current_heading).split()).strip()
            if text and len(text) <= 160 and text not in self.headlines:
                self.headlines.append(text)
            self._current_heading = []
        elif t in {"button", "a"} and self.cta_depth > 0:
            self.cta_depth -= 1
            text = " ".join("".join(self._current_cta).split()).strip()
            if 1 <= len(text) <= 60 and text not in self.cta_labels:
                self.cta_labels.append(text)
            self._current_cta = []

    def handle_data(self, data: str) -> None:
        if self.in_style:
            self.style_blocks.append(data)
            return
        if self.in_script:
            return
        if self.in_title:
            self.title_parts.append(data)
            return
        if self.heading_depth > 0:
            self._current_heading.append(data)
        if self.cta_depth > 0:
            self._current_cta.append(data)
        cleaned = data.strip()
        if cleaned:
            self.body_text_parts.append(cleaned)


def _extract_css_tokens(css_blobs: list[str]) -> tuple[dict[str, str], Counter[str], Counter[str]]:
    css_vars: dict[str, str] = {}
    color_counts: Counter[str] = Counter()
    font_counts: Counter[str] = Counter()

    for blob in css_blobs:
        for var_name, var_val in _CSS_VAR_RE.findall(blob):
            val_clean = var_val.strip()[:120]
            if var_name not in css_vars:
                css_vars[var_name] = val_clean
            for hx in _HEX_RE.findall(val_clean):
                norm = _normalize_hex(hx)
                if norm:
                    # Weight declared CSS custom property colors higher than arbitrary occurrences
                    color_counts[norm] += 3

        for hx in _HEX_RE.findall(blob):
            norm = _normalize_hex(hx)
            if norm:
                color_counts[norm] += 1

        for r_s, g_s, b_s, alpha_s in _RGB_RE.findall(blob):
            if alpha_s:
                try:
                    if float(alpha_s) < 0.25:
                        continue
                except ValueError:
                    pass
            norm = _rgb_to_hex(int(r_s), int(g_s), int(b_s))
            if norm:
                color_counts[norm] += 1

        for raw_stack in _FONT_FAMILY_RE.findall(blob):
            for part in raw_stack.split(","):
                fam = part.strip().strip("'\"").strip()
                if not fam or fam.startswith("var(") or fam.lower() in _GENERIC_FONT_KEYWORDS:
                    continue
                if len(fam) <= 48:
                    font_counts[fam] += 1
                    break  # prioritize primary family in each declaration

    return css_vars, color_counts, font_counts


def extract_surface_signature(
    url: str,
    html: str,
    stylesheets: list[str] | None = None,
) -> SurfaceSignature:
    """Deterministically extract colors, fonts, CSS vars, headlines, and voice metrics from HTML + CSS."""
    parser = _SurfaceHTMLParser(url)
    parser.feed(html or "")

    title = " ".join("".join(parser.title_parts).split()).strip()[:160]
    css_blobs = [*parser.style_blocks, *parser.inline_styles, *(stylesheets or [])]
    css_vars, color_counts, font_counts = _extract_css_tokens(css_blobs)

    if parser.theme_color:
        color_counts[parser.theme_color] += 5
    for gf in parser.google_fonts:
        font_counts[gf] += 4

    top_colors = [c for c, _ in color_counts.most_common(14)]
    chromatic = [c for c in top_colors if not is_neutral(c)][:8]
    top_fonts = [f for f, _ in font_counts.most_common(8)]

    body_text = " ".join(parser.body_text_parts)
    words = re.findall(r"[A-Za-zÀ-ÖØ-öø-ÿ0-9'-]+", body_text)
    sentences = [s.strip() for s in re.split(r"[.!?]+", body_text) if len(s.strip()) > 3]
    avg_sent_words = round(len(words) / max(1, len(sentences)), 1) if words else 0.0
    low_body = f"{title} {parser.meta_description} {body_text}".lower()
    cliche_hits = [c for c in GENERIC_COPY_CLICHES if c in low_body]

    # Filter same-origin internal links
    base_host = (urlparse(url).hostname or "").lower()
    same_origin_links: list[str] = []
    seen_links: set[str] = {url.rstrip("/")}
    for link in parser.links:
        lp = urlparse(link)
        if lp.scheme not in {"http", "https"} or (lp.hostname or "").lower() != base_host:
            continue
        clean_link = urlunparse((lp.scheme, lp.netloc, lp.path or "/", "", "", ""))
        if any(clean_link.lower().endswith(ext) for ext in (".png", ".jpg", ".jpeg", ".svg", ".webp", ".zip", ".mp4")):
            continue
        key = clean_link.rstrip("/")
        if key not in seen_links:
            seen_links.add(key)
            same_origin_links.append(clean_link)

    same_origin_css: list[str] = []
    seen_css: set[str] = set()
    for css_url in parser.stylesheet_urls:
        cp = urlparse(css_url)
        if cp.scheme in {"http", "https"} and (cp.hostname or "").lower() == base_host and css_url not in seen_css:
            seen_css.add(css_url)
            same_origin_css.append(css_url)

    return SurfaceSignature(
        url=url,
        route_role=classify_route_role(url, title),
        title=title,
        meta_description=parser.meta_description,
        theme_color=parser.theme_color,
        headlines=parser.headlines[:10],
        cta_labels=parser.cta_labels[:8],
        css_variables=dict(list(css_vars.items())[:40]),
        colors=top_colors,
        chromatic_colors=chromatic,
        fonts=top_fonts,
        word_count=len(words),
        avg_sentence_words=avg_sent_words,
        exclamation_count=body_text.count("!"),
        cliche_hits=cliche_hits,
        discovered_links=same_origin_links[:30],
        stylesheet_urls=same_origin_css[:4],
    )


# ---------------------------------------------------------------------------
# Safe HTTP Fetcher with Manual Redirect Validation
# ---------------------------------------------------------------------------


def _fetch_public_text(
    client: httpx.Client,
    url: str,
    *,
    max_bytes: int,
    resolve_dns: bool = True,
) -> tuple[str, str]:
    """Fetch a public text resource with redirect SSRF checks and strict byte caps."""
    current_url = validate_public_http_url(url, resolve_dns=resolve_dns)
    for _ in range(MAX_REDIRECTS + 1):
        resp = client.get(current_url, follow_redirects=False)
        if resp.status_code in {301, 302, 303, 307, 308} and resp.headers.get("location"):
            next_url = urljoin(current_url, resp.headers["location"])
            current_url = validate_public_http_url(next_url, resolve_dns=resolve_dns)
            continue
        resp.raise_for_status()
        content_type = (resp.headers.get("content-type") or "").lower()
        if content_type and not any(
            ct in content_type for ct in ("text/html", "text/css", "text/plain", "application/xhtml")
        ):
            raise ValueError(f"Unsupported content-type '{content_type}' at {current_url}")
        raw_bytes = resp.content[:max_bytes]
        return current_url, raw_bytes.decode(resp.encoding or "utf-8", errors="replace")
    raise ValueError(f"Too many redirects fetching '{url}'.")


def _pick_diverse_links(links: list[str], limit: int) -> list[str]:
    """Prioritize distinct brand touchpoint roles (brand, pricing, docs, product, about, careers, blog)."""
    priority: list[SurfaceRouteRole] = [
        "brand",
        "pricing",
        "product",
        "docs",
        "about",
        "careers",
        "blog",
        "legal",
        "other",
    ]
    by_role: dict[SurfaceRouteRole, list[str]] = {r: [] for r in priority}
    for link in links:
        by_role[classify_route_role(link)].append(link)

    chosen: list[str] = []
    # First pass: one representative page per distinct role
    for role in priority:
        if len(chosen) >= limit:
            break
        if by_role[role]:
            chosen.append(by_role[role].pop(0))
    # Second pass: fill remaining quota
    for role in priority:
        for link in by_role[role]:
            if len(chosen) >= limit:
                break
            chosen.append(link)
    return chosen


def _build_inferred_brand_from_homepage(sig: SurfaceSignature) -> BrandMaster:
    """Construct a temporary baseline `BrandMaster` from a root homepage signature for standalone audits."""
    host = (urlparse(sig.url).hostname or "external-platform").removeprefix("www.")
    slug = re.sub(r"[^a-z0-9-]+", "-", host.split(".")[0].lower()).strip("-") or "external-platform"
    primary = sig.chromatic_colors[0] if sig.chromatic_colors else (sig.colors[0] if sig.colors else "#0F172A")
    secondary = sig.chromatic_colors[1] if len(sig.chromatic_colors) > 1 else primary
    accent = sig.chromatic_colors[2] if len(sig.chromatic_colors) > 2 else secondary
    heading_font = sig.fonts[0] if sig.fonts else "Inter"
    body_font = sig.fonts[1] if len(sig.fonts) > 1 else heading_font

    return BrandMaster(
        brand_id=slug,
        source_url=sig.url,
        identity=BrandIdentity(
            name=sig.title.split("|")[0].split("—")[0].strip() or host,
            tagline=sig.headlines[0] if sig.headlines else (sig.meta_description[:100] or "External platform baseline"),
            mission=sig.meta_description or f"Auto-inferred baseline from {sig.url}",
        ),
        visuals=BrandVisuals(
            colors=ColorPalette(
                primary=primary,
                secondary=secondary,
                accent=accent,
                background="#FFFFFF",
                surface="#F8FAFC",
                text_primary="#0F172A",
                text_secondary="#475569",
            ),
            typography=Typography(heading_font=heading_font, body_font=body_font),
        ),
    )


# ---------------------------------------------------------------------------
# Cross-Surface Assessment & Graph Projection
# ---------------------------------------------------------------------------


def assess_platform_surfaces(
    *,
    root_url: str | None = None,
    urls: list[str] | None = None,
    brand: BrandMaster | None = None,
    discover_links: bool = True,
    max_pages: int = 6,
    transport: httpx.BaseTransport | None = None,
    resolve_dns: bool = True,
) -> tuple[SurfaceAssessmentReport, BrandGraphSnapshot]:
    """Crawl public web surfaces, score cross-surface brand drift, and emit a Brand Graph snapshot."""
    capped_pages = max(1, min(10, int(max_pages)))
    seed_urls: list[str] = []
    if root_url:
        seed_urls.append(validate_public_http_url(root_url, resolve_dns=resolve_dns))
    for u in urls or []:
        validated = validate_public_http_url(u, resolve_dns=resolve_dns)
        if validated not in seed_urls:
            seed_urls.append(validated)
    if not seed_urls and brand and brand.source_url:
        seed_urls.append(validate_public_http_url(brand.source_url, resolve_dns=resolve_dns))
    if not seed_urls:
        raise ValueError("Provide either `root_url`, `urls`, or a brand with a valid public `source_url`.")

    signatures: list[SurfaceSignature] = []
    errors: list[dict[str, str]] = []
    visited: set[str] = set()
    queue: list[str] = list(seed_urls)

    client_kwargs: dict[str, Any] = {
        "timeout": DEFAULT_TIMEOUT_S,
        "headers": {"User-Agent": DEFAULT_USER_AGENT, "Accept": "text/html,text/css;q=0.9,*/*;q=0.5"},
    }
    if transport is not None:
        client_kwargs["transport"] = transport

    with httpx.Client(**client_kwargs) as client:
        while queue and len(signatures) < capped_pages:
            target = queue.pop(0)
            norm_key = target.rstrip("/")
            if norm_key in visited:
                continue
            visited.add(norm_key)
            try:
                final_url, html = _fetch_public_text(
                    client, target, max_bytes=MAX_FETCH_BYTES, resolve_dns=resolve_dns
                )
                visited.add(final_url.rstrip("/"))
                # First pass extracts stylesheet links
                prelim = extract_surface_signature(final_url, html)
                css_texts: list[str] = []
                for css_url in prelim.stylesheet_urls[:4]:
                    try:
                        _, css_body = _fetch_public_text(
                            client, css_url, max_bytes=MAX_CSS_BYTES, resolve_dns=resolve_dns
                        )
                        css_texts.append(css_body)
                    except (httpx.HTTPError, ValueError, OSError) as css_exc:
                        logger.debug("Skipping linked stylesheet %s: %s", css_url, css_exc)
                        continue
                sig = extract_surface_signature(final_url, html, stylesheets=css_texts) if css_texts else prelim
                signatures.append(sig)

                if discover_links and len(signatures) == 1 and len(queue) < capped_pages - 1:
                    remaining = capped_pages - len(signatures) - len(queue)
                    if remaining > 0:
                        discovered = _pick_diverse_links(
                            [lnk for lnk in sig.discovered_links if lnk.rstrip("/") not in visited],
                            limit=remaining,
                        )
                        queue.extend(discovered)
            except (httpx.HTTPError, ValueError, OSError) as exc:
                errors.append({"url": target, "error": str(exc)})

    if not signatures:
        raise ValueError(
            f"Unable to fetch any surfaces from {seed_urls[0]}: {errors[0]['error'] if errors else 'no response'}"
        )

    baseline_mode: Literal["brand_master", "homepage_inferred"] = (
        "brand_master" if brand is not None else "homepage_inferred"
    )
    active_brand = brand if brand is not None else _build_inferred_brand_from_homepage(signatures[0])

    base_graph = build_brand_graph(active_brand, include_clickhouse=False)

    # Canonical reference palette & fonts
    canonical_color_map: dict[str, tuple[str, str]] = {}
    for n in base_graph.nodes:
        if n.layer == "token" and n.kind in {"color_token", "palette_swatch"} and n.value.startswith("#"):
            canonical_color_map[n.id] = (n.label, n.value.upper())

    canonical_hexes = sorted({hex_v for _, hex_v in canonical_color_map.values()})
    canonical_fonts = [
        f
        for f in (
            active_brand.visuals.typography.heading_font,
            active_brand.visuals.typography.body_font,
            active_brand.visuals.typography.editorial_font,
            active_brand.visuals.typography.mono_font,
        )
        if f
    ]
    canonical_fonts_low = {f.strip().lower() for f in canonical_fonts}
    avoid_colors = {c.upper() for c in (active_brand.onboarding.avoid.colors if active_brand.onboarding else [])}
    avoid_fonts_low = {f.lower() for f in (active_brand.onboarding.avoid.fonts if active_brand.onboarding else [])}

    surface_items: list[SurfaceDriftItem] = []
    extra_nodes: list[BrandGraphNode] = []
    extra_edges: list[BrandGraphEdge] = []

    for idx, sig in enumerate(signatures):
        matched_colors: list[str] = []
        rogue_colors: list[dict[str, Any]] = []
        de_samples: list[float] = []
        findings: list[str] = []

        eval_colors = sig.chromatic_colors or sig.colors[:5]
        for hx in eval_colors:
            best_id: str | None = None
            best_label: str | None = None
            best_de: float | None = None
            for tok_id, (tok_label, tok_hex) in canonical_color_map.items():
                de = round(delta_e_00(hx, tok_hex), 2)
                if best_de is None or de < best_de:
                    best_de = de
                    best_id = tok_id
                    best_label = tok_label
            if best_de is not None:
                de_samples.append(best_de)
                if best_de <= 6.0:
                    matched_colors.append(hx)
                else:
                    is_avoided = any(delta_e_00(hx, av) <= 2.5 for av in avoid_colors)
                    rogue_colors.append(
                        {
                            "hex": hx,
                            "nearest_token_id": best_id,
                            "nearest_token_label": best_label,
                            "delta_e_00": best_de,
                            "violates_avoid": is_avoided,
                        }
                    )

        avg_de = round(sum(de_samples) / len(de_samples), 2) if de_samples else None

        # Font evaluation
        matched_fonts = [f for f in sig.fonts if f.strip().lower() in canonical_fonts_low]
        rogue_fonts = [f for f in sig.fonts if f.strip().lower() not in canonical_fonts_low]
        font_ratio = round(len(matched_fonts) / len(sig.fonts), 2) if sig.fonts else 1.0

        # Voice evaluation
        voice_score = max(40, 100 - len(sig.cliche_hits) * 15 - (10 if sig.exclamation_count > 6 else 0))

        # Overall alignment score (0–100)
        color_penalty = min(45, len(rogue_colors) * 14 + (10 if avg_de and avg_de > 12 else 0))
        font_penalty = round((1.0 - font_ratio) * 30) if sig.fonts else 0
        avoid_font_hits = [f for f in sig.fonts if f.strip().lower() in avoid_fonts_low]
        avoid_penalty = len(avoid_font_hits) * 18 + sum(15 for rc in rogue_colors if rc.get("violates_avoid"))
        voice_penalty = max(0, (100 - voice_score) // 2)
        alignment = max(0, min(100, 100 - color_penalty - font_penalty - avoid_penalty - voice_penalty))

        if alignment >= 80:
            cluster: SurfaceClusterLabel = "on_brand"
        elif alignment >= 58:
            cluster = "minor_drift"
        else:
            cluster = "off_brand_outlier"

        if rogue_colors:
            findings.append(
                f"{len(rogue_colors)} off-palette chromatic color(s): "
                + ", ".join(f"{r['hex']} (ΔE00={r['delta_e_00']})" for r in rogue_colors[:3])
            )
        if rogue_fonts:
            findings.append(f"Unmapped font(s) on page: {', '.join(rogue_fonts[:3])}")
        if avoid_font_hits:
            findings.append(f"Uses forbidden font(s): {', '.join(avoid_font_hits)}")
        if sig.cliche_hits:
            findings.append(f"Generic copy clichés detected: {', '.join(sig.cliche_hits[:3])}")
        if not findings:
            findings.append("Surface aligns cleanly with canonical colors, typography, and voice.")

        surface_items.append(
            SurfaceDriftItem(
                url=sig.url,
                route_role=sig.route_role,
                title=sig.title,
                alignment_score=alignment,
                cluster=cluster,
                color_drift_avg_de00=avg_de,
                font_match_ratio=font_ratio,
                voice_alignment_score=voice_score,
                matched_colors=matched_colors,
                rogue_colors=rogue_colors,
                rogue_fonts=rogue_fonts,
                cliche_hits=sig.cliche_hits,
                findings=findings,
            )
        )

        # Project surface node + evidence/drift edges into graph
        path_slug = re.sub(r"[^a-z0-9]+", "-", (urlparse(sig.url).path or "home").lower()).strip("-") or "home"
        surf_id = f"source:surface:{sig.route_role}-{path_slug[:24]}-{idx}"
        sev = "healthy" if cluster == "on_brand" else ("warning" if cluster == "minor_drift" else "critical")
        extra_nodes.append(
            BrandGraphNode(
                id=surf_id,
                layer="source",
                kind="crawled_surface",
                label=f"{sig.route_role.title()}: {sig.title[:42] or urlparse(sig.url).path or '/'}",
                value=f"{alignment}% · {cluster.replace('_', ' ')}",
                status="measured",
                severity=sev,
                metadata={
                    "url": sig.url,
                    "route_role": sig.route_role,
                    "alignment_score": alignment,
                    "cluster": cluster,
                    "colors": sig.colors[:8],
                    "fonts": sig.fonts[:6],
                    "headlines": sig.headlines[:4],
                    "findings": findings,
                },
            )
        )

        # Connect agreeing color matches as `evidences`
        for hx in matched_colors[:4]:
            for tok_id, (_, tok_hex) in canonical_color_map.items():
                if delta_e_00(hx, tok_hex) <= 6.0:
                    extra_edges.append(
                        BrandGraphEdge(
                            id=f"ev:{surf_id}:{tok_id}",
                            source=surf_id,
                            target=tok_id,
                            kind="evidences",
                            label=f"matches {hx}",
                            severity="healthy",
                        )
                    )
                    break

        # Connect rogue colors as `rogue_color` token nodes + `drifts_from` edges
        for rc in rogue_colors[:3]:
            rc_hex = str(rc["hex"])
            rogue_nid = f"token:rogue:color:{rc_hex.lstrip('#').lower()}"
            extra_nodes.append(
                BrandGraphNode(
                    id=rogue_nid,
                    layer="token",
                    kind="rogue_color",
                    label=f"Rogue Color: {rc_hex}",
                    value=rc_hex,
                    status="observed",
                    severity="critical" if rc.get("violates_avoid") else "warning",
                    metadata={
                        "nearest_token_id": rc.get("nearest_token_id"),
                        "nearest_token_label": rc.get("nearest_token_label"),
                        "delta_e_00": rc.get("delta_e_00"),
                        "surface_url": sig.url,
                        "reason": f"Observed {rc_hex} on {sig.route_role} ({sig.url}) with ΔE00={rc.get('delta_e_00')} from {rc.get('nearest_token_label')}.",
                    },
                )
            )
            extra_edges.append(
                BrandGraphEdge(
                    id=f"ev:{surf_id}:{rogue_nid}",
                    source=surf_id,
                    target=rogue_nid,
                    kind="evidences",
                    label=f"uses {rc_hex}",
                    severity="warning",
                )
            )
            if rc.get("nearest_token_id"):
                extra_edges.append(
                    BrandGraphEdge(
                        id=f"drift:{surf_id}:{rc['nearest_token_id']}:{rc_hex.lstrip('#').lower()}",
                        source=surf_id,
                        target=str(rc["nearest_token_id"]),
                        kind="drifts_from",
                        label=f"{sig.route_role} uses {rc_hex} (ΔE00={rc['delta_e_00']} vs {rc['nearest_token_label']})",
                        severity="critical" if rc.get("violates_avoid") or float(rc["delta_e_00"]) >= 25 else "warning",
                        metadata={"delta_e_00": rc["delta_e_00"], "rogue_hex": rc_hex},
                    )
                )

        # Connect rogue fonts
        for rf in rogue_fonts[:2]:
            rf_slug = re.sub(r"[^a-z0-9]+", "-", rf.lower()).strip("-") or "font"
            rogue_fid = f"token:rogue:font:{rf_slug}"
            extra_nodes.append(
                BrandGraphNode(
                    id=rogue_fid,
                    layer="token",
                    kind="rogue_font",
                    label=f"Rogue Font: {rf}",
                    value=rf,
                    status="observed",
                    severity="critical" if rf.lower() in avoid_fonts_low else "warning",
                    metadata={
                        "surface_url": sig.url,
                        "reason": f"Observed font '{rf}' on {sig.route_role} ({sig.url}) outside canonical typography.",
                    },
                )
            )
            extra_edges.append(
                BrandGraphEdge(
                    id=f"drift:{surf_id}:token:font:body_font:{rf_slug}",
                    source=surf_id,
                    target="token:font:body_font",
                    kind="drifts_from",
                    label=f"{sig.route_role} uses unmapped font '{rf}'",
                    severity="critical" if rf.lower() in avoid_fonts_low else "warning",
                )
            )

    merged_graph = merge_external_surfaces_into_graph(base_graph, active_brand, extra_nodes, extra_edges)

    avg_alignment = round(sum(s.alignment_score for s in surface_items) / len(surface_items))
    report = SurfaceAssessmentReport(
        root_url=signatures[0].url,
        baseline_mode=baseline_mode,
        brand_id=active_brand.brand_id,
        surfaces_crawled=len(surface_items),
        overall_cohesion_score=avg_alignment,
        on_brand_count=sum(1 for s in surface_items if s.cluster == "on_brand"),
        minor_drift_count=sum(1 for s in surface_items if s.cluster == "minor_drift"),
        outlier_count=sum(1 for s in surface_items if s.cluster == "off_brand_outlier"),
        canonical_colors=canonical_hexes,
        canonical_fonts=canonical_fonts,
        surfaces=surface_items,
        errors=errors,
    )
    return report, merged_graph


__all__ = [
    "SurfaceAssessmentReport",
    "SurfaceClusterLabel",
    "SurfaceDriftItem",
    "SurfaceRouteRole",
    "SurfaceSignature",
    "assess_platform_surfaces",
    "classify_route_role",
    "extract_surface_signature",
    "validate_public_http_url",
]
