"""Centralized Security Controls & Sanitization Helpers (`src/security.py`).

Hardens the Markedown Presentation & Agentic Engine against OWASP Top 10 and
Aikido Security SAST/SCA checks:
- Strict path containment for `brand_path`, `asset_path`, `deck_id`, `brand_id`, and `slide_id` (CWE-22)
- SSRF allowlist & query-parameter encoding for upstream onboarding imports (CWE-918)
- Explicit CORS origin allowlisting without wildcard+credentials (CWE-942)
- OWASP HTTP security headers middleware helpers (CWE-693)
- Safe XML/SVG parsing via `defusedxml` blocking DTD/XXE/entity expansion (CWE-611)
- SVG active-content stripping (`<script>`, `on*=` handlers, `javascript:` URIs) & URL scheme validation (CWE-79)
- Safe CSS token escaping against `</style>` breakout (CWE-79)
"""

from __future__ import annotations

import os
import re
import tempfile
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import defusedxml.ElementTree as DefusedET
from defusedxml.common import DefusedXmlException

PROJECT_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = PROJECT_ROOT.parent
DEFAULT_OUTPUT_DIR = PROJECT_ROOT / os.getenv("OUTPUT_DIR", "outputs")

_SLUG_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}$")
_MODEL_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
_DATA_IMAGE_URI_RE = re.compile(
    r"^data:image/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$",
    re.IGNORECASE,
)

ALLOWED_ASSET_EXTENSIONS: frozenset[str] = frozenset({".png", ".jpg", ".jpeg", ".webp", ".svg"})
ALLOWED_BRAND_EXTENSIONS: frozenset[str] = frozenset({".json"})

DEFAULT_CORS_ORIGINS: tuple[str, ...] = (
    "http://localhost:3100",
    "http://127.0.0.1:3100",
    "http://localhost:3200",
    "http://127.0.0.1:3200",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
)

DEFAULT_ONBOARDING_ORIGINS: frozenset[str] = frozenset(
    {
        "http://localhost:3100",
        "http://127.0.0.1:3100",
    }
)

_BLOCKED_METADATA_HOSTS: frozenset[str] = frozenset(
    {
        "169.254.169.254",
        "metadata.google.internal",
        "metadata",
        "100.100.100.200",
    }
)

# Precompiled patterns for SVG active-content stripping
_SVG_DANGEROUS_TAG_PAIRS_RE = re.compile(
    r"<\s*(script|foreignObject|iframe|object|embed|applet)\b[^>]*>.*?</\s*\1\s*>",
    re.IGNORECASE | re.DOTALL,
)
_SVG_DANGEROUS_SELF_CLOSING_RE = re.compile(
    r"<\s*(?:script|foreignObject|iframe|object|embed|applet)\b[^>]*/?\s*>",
    re.IGNORECASE,
)
_SVG_DOCTYPE_ENTITY_RE = re.compile(r"<!(?:DOCTYPE|ENTITY)\b[^>]*>", re.IGNORECASE)
_SVG_EVENT_HANDLER_RE = re.compile(
    r"""\s+\bon[a-z]{2,30}\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)""",
    re.IGNORECASE,
)
_SVG_JS_URI_ATTR_RE = re.compile(
    r"""(\b(?:xlink:)?href\s*=\s*["'])\s*(?:javascript|vbscript|data\s*:\s*text/html):[^"']*(["'])""",
    re.IGNORECASE,
)
_CSS_BREAKOUT_RE = re.compile(
    r"(?:</\s*style|<\s*script|javascript\s*:|expression\s*\(|@import\b|url\s*\(\s*['\"]?\s*javascript:)",
    re.IGNORECASE,
)

SVG_XML_PARSE_ERROR = (DefusedET.ParseError, DefusedXmlException, ValueError)


def validate_safe_slug(value: str, field_name: str = "identifier") -> str:
    """Validate an identifier (`brand_id`, `deck_id`, `slide_id`, `artifact_id`) safe for filesystem paths."""
    cleaned = (value or "").strip()
    if (
        not cleaned
        or "\x00" in cleaned
        or ".." in cleaned
        or "/" in cleaned
        or "\\" in cleaned
        or not _SLUG_RE.fullmatch(cleaned)
    ):
        raise ValueError(f"Invalid {field_name}: must match [A-Za-z0-9][A-Za-z0-9._-]{{0,127}}.")
    return cleaned


def validate_session_id(session_id: str) -> str:
    """Validate Sebastian's onboarding session identifier before sending in query parameters."""
    cleaned = (session_id or "").strip()
    if not cleaned or not _SESSION_ID_RE.fullmatch(cleaned):
        raise ValueError("Invalid onboarding session_id format.")
    return cleaned


def validate_model_name(model_name: str) -> str:
    """Validate a Gemini model identifier before embedding in an HTTPS endpoint path."""
    cleaned = (model_name or "").strip()
    if not cleaned or ".." in cleaned or not _MODEL_NAME_RE.fullmatch(cleaned):
        raise ValueError("Invalid model identifier.")
    return cleaned


def _is_hidden_or_secret_file(path: Path) -> bool:
    """Block dotfiles and credential files like `.env`, `.env.local`, `.git`, `.ssh`."""
    name_low = path.name.lower()
    if name_low.startswith("."):
        return True
    return any(
        part.lower() in {".git", ".ssh", ".aws", ".gnupg"}
        for part in path.parts
    )


def resolve_contained_path(base_dir: Path, *parts: str) -> Path:
    """Resolve `base_dir / parts...` and verify strict containment within `base_dir`."""
    base_resolved = base_dir.resolve()
    for part in parts:
        if "\x00" in part:
            raise ValueError("Null byte in path segment.")
        p_part = Path(part)
        if p_part.is_absolute() or ".." in p_part.parts:
            raise ValueError("Path traversal segment is not permitted.")
    candidate = base_resolved.joinpath(*parts).resolve()
    if not candidate.is_relative_to(base_resolved):
        raise ValueError("Resolved path escapes allowed base directory.")
    return candidate


def _allowed_brand_roots() -> list[Path]:
    """Return canonical directory roots permitted for `master_brand.json` loading."""
    roots: list[Path] = [
        (PROJECT_ROOT / "data").resolve(),
        (REPO_ROOT / "data").resolve(),
        (REPO_ROOT / "onboarding").resolve(),
        DEFAULT_OUTPUT_DIR.resolve(),
    ]
    env_brand = os.getenv("MASTER_BRAND_PATH", "").strip()
    if env_brand:
        env_p = Path(env_brand)
        if not env_p.is_absolute():
            env_p = PROJECT_ROOT / env_p
        roots.append(env_p.resolve().parent)
    if "PYTEST_CURRENT_TEST" in os.environ:
        roots.append(Path(tempfile.gettempdir()).resolve())
    return roots


def _allowed_asset_roots() -> list[Path]:
    """Return canonical directory roots permitted for local visual/SVG/raster assets."""
    roots: list[Path] = [
        DEFAULT_OUTPUT_DIR.resolve(),
        (PROJECT_ROOT / "assets" / "base_templates").resolve(),
        (PROJECT_ROOT / "data").resolve(),
        (REPO_ROOT / "onboarding").resolve(),
    ]
    if "PYTEST_CURRENT_TEST" in os.environ:
        roots.append(Path(tempfile.gettempdir()).resolve())
    return roots


def resolve_safe_brand_path(
    raw_path: str | Path,
    *,
    allow_missing: bool = False,
) -> Path:
    """Validate and resolve a `master_brand.json` or onboarding JSON path inside allowed roots."""
    raw_str = str(raw_path).strip()
    if not raw_str or "\x00" in raw_str:
        raise ValueError("Invalid brand path.")

    target = Path(raw_str)
    if not target.is_absolute():
        proj_candidate = (PROJECT_ROOT / target).resolve()
        repo_candidate = (REPO_ROOT / target).resolve()
        if proj_candidate.exists():
            resolved = proj_candidate
        elif repo_candidate.exists():
            resolved = repo_candidate
        else:
            resolved = proj_candidate
    else:
        resolved = target.resolve()

    if _is_hidden_or_secret_file(resolved):
        raise ValueError("Access to hidden or secret files is forbidden.")

    if resolved.suffix.lower() not in ALLOWED_BRAND_EXTENSIONS:
        raise ValueError("Brand path must reference a .json file.")

    allowed_roots = _allowed_brand_roots()
    if not any(resolved.is_relative_to(root) for root in allowed_roots):
        raise ValueError("Brand path is outside allowed workspace directories.")

    if not allow_missing and not resolved.is_file():
        raise FileNotFoundError("Brand file not found.")

    return resolved


def resolve_safe_asset_path(
    ref: str | None,
    *,
    allowed_extensions: frozenset[str] = ALLOWED_ASSET_EXTENSIONS,
) -> Path | None:
    """Safely resolve `/outputs/...`, `outputs/...`, or contained absolute local asset paths."""
    cleaned = (ref or "").strip()
    if not cleaned or "\x00" in cleaned:
        return None

    output_root = DEFAULT_OUTPUT_DIR.resolve()
    base_tpl_root = (PROJECT_ROOT / "assets" / "base_templates").resolve()
    resolved: Path | None = None

    if cleaned.startswith("/outputs/"):
        rel = cleaned[len("/outputs/") :]
        try:
            resolved = resolve_contained_path(output_root, rel)
        except ValueError:
            return None
    elif cleaned.startswith("outputs/"):
        rel = cleaned[len("outputs/") :]
        try:
            resolved = resolve_contained_path(output_root, rel)
        except ValueError:
            return None
    elif cleaned.startswith("/base-templates/"):
        rel = cleaned[len("/base-templates/") :]
        try:
            resolved = resolve_contained_path(base_tpl_root, rel)
        except ValueError:
            return None
    elif cleaned.startswith("assets/base_templates/"):
        rel = cleaned[len("assets/base_templates/") :]
        try:
            resolved = resolve_contained_path(base_tpl_root, rel)
        except ValueError:
            return None
    else:
        candidate = Path(cleaned)
        if not candidate.is_absolute():
            return None
        try:
            resolved = candidate.resolve()
        except OSError:
            return None
        if not any(resolved.is_relative_to(root) for root in _allowed_asset_roots()):
            return None

    if _is_hidden_or_secret_file(resolved):
        return None
    if resolved.suffix.lower() not in allowed_extensions:
        return None
    return resolved if resolved.is_file() else None


def validate_onboarding_base_url(url: str) -> str:
    """Validate the upstream onboarding server URL against an explicit host/origin allowlist (SSRF protection)."""
    cleaned = (url or "").strip()
    if not cleaned or "\x00" in cleaned:
        raise ValueError("Onboarding URL must not be empty.")

    parsed = urlparse(cleaned)
    if parsed.scheme not in {"http", "https"}:
        raise ValueError("Onboarding URL must use http or https.")
    if not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Onboarding URL must not contain credentials or empty host.")
    if parsed.params or parsed.query or parsed.fragment or parsed.path not in {"", "/"}:
        raise ValueError("Onboarding URL must be a base origin without path, query, or fragment.")

    host = parsed.hostname.lower()
    if host in _BLOCKED_METADATA_HOSTS:
        raise ValueError("Onboarding URL host is not permitted.")

    normalized_origin = f"{parsed.scheme}://{parsed.netloc}".rstrip("/")

    allowed_origins = set(DEFAULT_ONBOARDING_ORIGINS)
    env_url = os.getenv("ONBOARDING_URL", "").strip().rstrip("/")
    if env_url:
        allowed_origins.add(env_url)
    for item in os.getenv("ONBOARDING_ALLOWED_ORIGINS", "").split(","):
        origin = item.strip().rstrip("/")
        if origin:
            allowed_origins.add(origin)

    if normalized_origin not in allowed_origins:
        raise ValueError(
            "Onboarding URL origin is not in the permitted allowlist. "
            "Configure ONBOARDING_ALLOWED_ORIGINS to allow additional origins."
        )

    return normalized_origin


def get_cors_settings() -> tuple[list[str], bool]:
    """Return `(allow_origins, allow_credentials)` preventing insecure wildcard+credentials CORS."""
    raw = os.getenv("CORS_ALLOW_ORIGINS", "").strip()
    if not raw:
        return list(DEFAULT_CORS_ORIGINS), True

    origins = [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]
    if not origins:
        return list(DEFAULT_CORS_ORIGINS), True

    if "*" in origins:
        # Never combine wildcard origins with allow_credentials=True (CWE-942).
        return ["*"], False

    valid: list[str] = []
    for origin in origins:
        parsed = urlparse(origin)
        if parsed.scheme in {"http", "https"} and parsed.netloc and not parsed.path:
            valid.append(f"{parsed.scheme}://{parsed.netloc}")
    if not valid:
        return list(DEFAULT_CORS_ORIGINS), True
    return valid, True


def _microphone_origins() -> list[str]:
    """Origins the Studio delegates the microphone to: the embedded onboarding (voice intake) and platform
    (Copilot chat) apps.

    A cross-origin iframe gets the microphone only when the top page's Permissions-Policy lists its origin;
    the iframe's own `allow="microphone"` cannot widen it. With `./start.sh` the apps run on :3100 / :3200; in
    Docker on the host ports in `ONBOARDING_PUBLIC_URL` / `PLATFORM_PUBLIC_URL` (default :4310 / :4320).
    """
    origins = [f"http://{host}:{port}" for port in (3100, 3200, 4310, 4320) for host in ("localhost", "127.0.0.1")]
    for env_key in ("ONBOARDING_PUBLIC_URL", "PLATFORM_PUBLIC_URL"):
        parsed = urlparse(os.getenv(env_key, "").strip())
        if parsed.scheme in {"http", "https"} and parsed.netloc and not parsed.username and not parsed.password:
            origin = f"{parsed.scheme}://{parsed.netloc}"
            if origin not in origins:
                origins.append(origin)
    return origins


def build_security_headers(request_path: str = "") -> dict[str, str]:
    """Return standard OWASP HTTP security headers for FastAPI responses."""
    mic = " ".join(f'"{o}"' for o in _microphone_origins())
    headers = {
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "SAMEORIGIN",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Permissions-Policy": f"camera=(), microphone=(self {mic}), geolocation=()",
        "Cross-Origin-Resource-Policy": "same-site",
    }
    if request_path.startswith("/api/"):
        headers["Cache-Control"] = "no-store"
    return headers


def sanitize_url(
    url: str | None,
    *,
    allow_relative: bool = True,
    allow_data_image: bool = False,
) -> str:
    """Validate and clean a URL for safe use in HTML `href` / `src` attributes."""
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", "", (url or "")).strip()
    if not cleaned:
        return ""

    if allow_data_image and cleaned.lower().startswith("data:"):
        return cleaned if _DATA_IMAGE_URI_RE.fullmatch(cleaned) else ""

    if allow_relative:
        if cleaned.startswith("#"):
            return cleaned
        if cleaned.startswith("/") and not cleaned.startswith("//"):
            return cleaned

    parsed = urlparse(cleaned)
    if parsed.scheme.lower() in {"http", "https", "mailto"} and (parsed.netloc or parsed.path):
        return cleaned
    return ""


def sanitize_svg_security(svg_content: str) -> str:
    """Strip active scripts, event handlers, DTDs, and dangerous URI schemes from SVG markup."""
    if not svg_content:
        return ""
    cleaned = _SVG_DOCTYPE_ENTITY_RE.sub("", svg_content)
    cleaned = _SVG_DANGEROUS_TAG_PAIRS_RE.sub("", cleaned)
    cleaned = _SVG_DANGEROUS_SELF_CLOSING_RE.sub("", cleaned)
    cleaned = _SVG_EVENT_HANDLER_RE.sub("", cleaned)
    cleaned = _SVG_JS_URI_ATTR_RE.sub(r"\1#\2", cleaned)
    return cleaned


def sanitize_css_token(value: str | None) -> str:
    """Sanitize a CSS custom property value so it cannot break out of `<style>` blocks."""
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", "", (value or "")).strip()
    if not cleaned:
        return ""
    cleaned = _CSS_BREAKOUT_RE.sub("", cleaned)
    return cleaned.replace("<", "").replace(">", "")


def parse_svg_xml_safely(svg_text: str) -> Any:
    """Parse an SVG XML string safely using `defusedxml`, blocking DTD/XXE/entity expansion."""
    if not svg_text or not svg_text.strip():
        raise ValueError("Empty SVG content.")
    if re.search(r"<!(?:DOCTYPE|ENTITY)\b", svg_text, re.IGNORECASE):
        raise ValueError("SVG XML must not contain DOCTYPE or ENTITY declarations.")
    return DefusedET.fromstring(svg_text)


def svg_xml_tostring(element: Any) -> str:
    """Serialize an XML Element parsed by `defusedxml` cleanly without `ns0:` namespace prefixes."""
    for node in element.iter():
        if isinstance(node.tag, str) and node.tag.startswith("{http://www.w3.org/2000/svg}"):
            node.tag = node.tag.split("}", 1)[1]
    return DefusedET.tostring(element, encoding="unicode")


def register_svg_namespace() -> None:
    """No-op hook retained for callers; `svg_xml_tostring` strips default SVG namespace cleanly."""
    return


def validate_uploaded_image_bytes(
    raw_bytes: bytes,
    *,
    max_bytes: int = 10 * 1024 * 1024,
) -> tuple[str, str]:
    """Validate uploaded raster image bytes by size and magic-byte header (PNG/JPEG/WEBP only)."""
    if not raw_bytes or len(raw_bytes) < 16:
        raise ValueError("Uploaded image payload is empty or too small.")
    if len(raw_bytes) > max_bytes:
        raise ValueError(f"Uploaded image exceeds maximum allowed size ({max_bytes // (1024 * 1024)} MB).")
    if raw_bytes[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png", "image/png"
    if raw_bytes[:3] == b"\xff\xd8\xff":
        return ".jpg", "image/jpeg"
    if raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        return ".webp", "image/webp"
    raise ValueError("Unsupported image format. Only PNG, JPEG, and WEBP uploads are allowed.")
