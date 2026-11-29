"""End-to-end deterministic test suite for Markedown's Unified Product Workflows.

Covers:
1. SVG-to-PNG Rasterizer & Pillow Pixel Audit (`rasterizer.py` + `brand_context.py`) across all 4 real brands.
2. Curated Base-Image Studio Catalog, Preview Compositor & Secure Custom Upload (`base_catalog.py` + `/api/assets/base-templates*`).
3. Merch Base-Image Nano Banana Pro Escalation, Single-Item Refinement & Lookbook Consolidation (`merch_studio.py` + `omnichannel_artifacts.py`).
4. Tiered Gemini Decision Router Non-Overridable Guardrails & Document Commercial Math Verification/Repair (`decision_model.py` + `document_templates.py`).
5. Nano Banana Visual Editor Honest Pixel/Vision QA (no hardcoded 100 on blank PNGs).
6. All 8 Unified LangGraph Pipelines (`engine.py` + `adapters/`), Staged HITL Lifecycle, `swap_base_image`, `reject` Anti-Pattern Learning, Live/Replay SSE Streaming, Durable `WorkflowRunStore` & Traversal Guards.
7. Unified Workspace Status (`pending_approvals`) & Creation Studio UI Contract Checks.

All filesystem outputs, SQLite run stores, custom base templates, Qontext memory, and mutable brand
copies are strictly isolated inside `tmp_path` so real repo fixtures and `presentation/outputs/` are
never polluted.
"""

from __future__ import annotations

import base64
import importlib
import io
import json
import shutil
import sys
import types as pytypes
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw
from src import security as security_mod
from src.agents import gemini_client as gemini_client_mod
from src.api import server as server_mod
from src.api import workspace_router as workspace_router_mod
from src.api.server import app
from src.assets import base_catalog as base_catalog_mod
from src.assets.base_catalog import (
    BUILTIN_BASE_TEMPLATES_DIR,
    BaseTemplateCatalog,
    compose_base_template_preview,
    list_base_templates,
    resolve_base_template,
)
from src.context import qontext_client as qontext_mod
from src.context.brand_store import (
    ONBOARDING_EXAMPLE_BRAND_PATH,
    REPO_ROOT,
    load_brand,
)
from src.context.qontext_client import QontextClient
from src.design_tools import kit_builder as kit_builder_mod
from src.design_tools.brand_context import (
    build_brand_design_context,
    load_multimodal_asset_bytes,
)
from src.design_tools.rasterizer import (
    audit_raster_image_pixels,
    ensure_brand_logo_pngs,
)
from src.generators import merch_studio as merch_studio_mod
from src.generators import omnichannel_artifacts as omni_mod
from src.generators import svg_studio as svg_studio_mod
from src.multimodal import motion_and_voice as motion_mod
from src.multimodal import nano_banana as nano_banana_mod
from src.renderers import document_templates as doc_templates_mod
from src.renderers import html_deck as html_deck_mod
from src.renderers.document_templates import (
    build_default_document_slots,
    repair_document_slots,
    verify_document_commercial_integrity,
)
from src.workflows import decision_model as decision_mod
from src.workflows import run_store as run_store_mod
from src.workflows.adapters import landing_page_adapter as lp_adapter_mod
from src.workflows.adapters import presentation_adapter as pres_adapter_mod
from src.workflows.decision_model import (
    MerchVisionComparisonResult,
    _DecisionLLMOutput,
    run_gemini_decision_gate,
)
from src.workflows.run_store import WorkflowRunStore
from src.workflows.schemas import (
    PipelineDecisionVerdict,
    ValidationBundle,
    WorkflowRunRecord,
)

visual_editor_mod = importlib.import_module("src.agents.nodes.visual_editor")
client = TestClient(app)

TELLI_BRAND_PATH = (
    REPO_ROOT / "onboarding" / "local-examples" / "telli" / "output" / "master_brand.json"
)
ZALANDO_BRAND_PATH = (
    REPO_ROOT / "onboarding" / "local-examples" / "zalando" / "output" / "master_brand.json"
)
DB_BRAND_PATH = (
    REPO_ROOT / "onboarding" / "local-examples" / "deutsche-bahn" / "output" / "master_brand.json"
)

REAL_BRAND_FIXTURES: list[tuple[str, Path]] = [
    ("telli", TELLI_BRAND_PATH),
    ("mustermann", ONBOARDING_EXAMPLE_BRAND_PATH),
    ("zalando", ZALANDO_BRAND_PATH),
    ("deutsche-bahn", DB_BRAND_PATH),
]

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"


# ---------------------------------------------------------------------------
# Isolation & Deterministic Image Helpers
# ---------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def isolated_workspace(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Redirect ALL output directories, run stores, base uploads & Qontext memory into `tmp_path`."""
    out_dir = tmp_path / "outputs"
    out_dir.mkdir(parents=True, exist_ok=True)
    runs_dir = out_dir / "pipeline_runs"
    base_uploads_dir = out_dir / "base_templates"
    assets_dir = out_dir / "assets"
    merch_dir = out_dir / "merch"
    docs_dir = out_dir / "documents"
    motion_dir = out_dir / "motion"
    audio_dir = out_dir / "audio"
    kits_dir = out_dir / "brand_kits"
    qontext_dir = tmp_path / "qontext_memory"

    isolated_store = WorkflowRunStore(runs_dir=runs_dir)
    isolated_qontext = QontextClient(api_key="", local_dir=qontext_dir)

    monkeypatch.setattr(security_mod, "DEFAULT_OUTPUT_DIR", out_dir)
    monkeypatch.setattr(run_store_mod, "DEFAULT_PIPELINE_RUNS_DIR", runs_dir)
    monkeypatch.setattr(run_store_mod, "_DEFAULT_STORE", isolated_store)
    monkeypatch.setattr(base_catalog_mod, "CUSTOM_BASE_TEMPLATES_DIR", base_uploads_dir)
    monkeypatch.setattr(qontext_mod, "_DEFAULT_CLIENT", isolated_qontext)
    monkeypatch.setattr(qontext_mod, "DEFAULT_QONTEXT_LOCAL_DIR", qontext_dir)
    monkeypatch.setattr(visual_editor_mod, "DEFAULT_ASSETS_DIR", assets_dir)
    monkeypatch.setattr(nano_banana_mod, "DEFAULT_ASSETS_DIR", assets_dir)
    monkeypatch.setattr(merch_studio_mod, "DEFAULT_OUTPUT_DIR", out_dir)
    monkeypatch.setattr(merch_studio_mod, "DEFAULT_MERCH_DIR", merch_dir)
    monkeypatch.setattr(omni_mod, "DEFAULT_OUTPUT_DIR", out_dir)
    monkeypatch.setattr(lp_adapter_mod, "DEFAULT_OUTPUT_DIR", out_dir)
    monkeypatch.setattr(html_deck_mod, "DEFAULT_OUTPUT_DIR", out_dir)
    monkeypatch.setattr(pres_adapter_mod, "DEFAULT_OUTPUT_DIR", out_dir)
    monkeypatch.setattr(doc_templates_mod, "DEFAULT_DOCS_DIR", docs_dir)
    monkeypatch.setattr(svg_studio_mod, "DEFAULT_OUTPUT_DIR", out_dir)
    monkeypatch.setattr(svg_studio_mod, "DEFAULT_ASSETS_DIR", assets_dir)
    monkeypatch.setattr(motion_mod, "DEFAULT_MOTION_DIR", motion_dir)
    monkeypatch.setattr(motion_mod, "DEFAULT_AUDIO_DIR", audio_dir)
    monkeypatch.setattr(kit_builder_mod, "DEFAULT_KITS_DIR", kits_dir)
    monkeypatch.setattr(server_mod, "DEFAULT_OUTPUT_DIR", out_dir)
    monkeypatch.setattr(workspace_router_mod, "DEFAULT_OUTPUT_DIR", out_dir)
    monkeypatch.setattr(workspace_router_mod, "DEFAULT_KITS_DIR", kits_dir)
    monkeypatch.setattr(gemini_client_mod, "_NETWORK_REACHABLE", False)
    return out_dir


def _make_textured_png_bytes(
    *,
    width: int = 512,
    height: int = 512,
    center_rgb: tuple[int, int, int] = (32, 72, 168),
    bg_rgb: tuple[int, int, int] = (242, 240, 236),
) -> bytes:
    """Create a realistic multi-tone studio PNG with strong luminance entropy for pixel QA."""
    im = Image.new("RGB", (width, height), bg_rgb)
    draw = ImageDraw.Draw(im)
    # Soft studio cyclorama horizontal shading gradient bands
    for band in range(0, height, 8):
        delta = int((band / max(height, 1)) * 28) - 14
        col = tuple(max(0, min(255, c + delta)) for c in bg_rgb)
        draw.rectangle([0, band, width, band + 8], fill=col)
    # Central product silhouette with subtle highlight & shadow stripes
    x0, y0, x1, y1 = int(width * 0.18), int(height * 0.16), int(width * 0.82), int(height * 0.84)
    draw.rounded_rectangle([x0, y0, x1, y1], radius=24, fill=center_rgb)
    hi_col = tuple(min(255, c + 36) for c in center_rgb)
    sh_col = tuple(max(0, c - 36) for c in center_rgb)
    draw.rectangle([x0 + 24, y0 + 24, x0 + 64, y1 - 24], fill=hi_col)
    draw.rectangle([x1 - 64, y0 + 24, x1 - 24, y1 - 24], fill=sh_col)
    # Crisp emblem accent block inside print zone
    draw.rectangle(
        [int(width * 0.40), int(height * 0.38), int(width * 0.60), int(height * 0.44)],
        fill=(255, 255, 255),
    )
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return buf.getvalue()


def _make_solid_png_bytes(
    *,
    width: int = 512,
    height: int = 512,
    rgb: tuple[int, int, int] = (255, 255, 255),
) -> bytes:
    im = Image.new("RGB", (width, height), rgb)
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    return buf.getvalue()


def _install_fake_google_genai(
    monkeypatch: pytest.MonkeyPatch,
    *,
    response_png_bytes_sequence: list[bytes],
    recorded_calls: list[dict[str, Any]],
) -> None:
    """Install a lightweight fake `google.genai` SDK module for deterministic live-path testing."""

    class _FakePart:
        def __init__(self, *, data: bytes, mime_type: str) -> None:
            self.inline_data = pytypes.SimpleNamespace(data=data, mime_type=mime_type)

        @classmethod
        def from_bytes(cls, *, data: bytes, mime_type: str) -> _FakePart:
            return cls(data=data, mime_type=mime_type)

    class _FakeTypes:
        Part = _FakePart

        @staticmethod
        def HttpOptions(**kwargs: Any) -> dict[str, Any]:
            return dict(kwargs)

        @staticmethod
        def GenerateContentConfig(**kwargs: Any) -> dict[str, Any]:
            return dict(kwargs)

    call_idx = {"n": 0}

    class _FakeModels:
        def generate_content(
            self,
            *,
            model: str,
            contents: Any,
            config: Any = None,
        ) -> Any:
            recorded_calls.append({"model": model, "contents": contents, "config": config})
            idx = min(call_idx["n"], len(response_png_bytes_sequence) - 1)
            call_idx["n"] += 1
            png_bytes = response_png_bytes_sequence[idx]
            part = _FakePart(data=png_bytes, mime_type="image/png")
            content = pytypes.SimpleNamespace(parts=[part])
            candidate = pytypes.SimpleNamespace(content=content)
            return pytypes.SimpleNamespace(candidates=[candidate])

    class _FakeClient:
        def __init__(self, **kwargs: Any) -> None:
            self.init_kwargs = kwargs
            self.models = _FakeModels()

    fake_genai = pytypes.ModuleType("google.genai")
    fake_genai.Client = _FakeClient  # type: ignore[attr-defined]
    fake_genai.types = _FakeTypes  # type: ignore[attr-defined]

    fake_types_mod = pytypes.ModuleType("google.genai.types")
    fake_types_mod.Part = _FakePart  # type: ignore[attr-defined]
    fake_types_mod.HttpOptions = _FakeTypes.HttpOptions  # type: ignore[attr-defined]
    fake_types_mod.GenerateContentConfig = _FakeTypes.GenerateContentConfig  # type: ignore[attr-defined]

    fake_google = sys.modules.get("google")
    if fake_google is None:
        fake_google = pytypes.ModuleType("google")
        monkeypatch.setitem(sys.modules, "google", fake_google)

    monkeypatch.setattr(fake_google, "genai", fake_genai, raising=False)
    monkeypatch.setitem(sys.modules, "google.genai", fake_genai)
    monkeypatch.setitem(sys.modules, "google.genai.types", fake_types_mod)


def _parse_sse_frames(raw_text: str) -> list[tuple[str, dict[str, Any]]]:
    """Parse standard `event: ...\\ndata: ...\\n\\n` SSE frames into `(event_name, json_dict)` pairs."""
    frames: list[tuple[str, dict[str, Any]]] = []
    for block in raw_text.strip().split("\n\n"):
        if not block.strip():
            continue
        event_name = ""
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event_name = line[len("event:") :].strip()
            elif line.startswith("data:"):
                data_lines.append(line[len("data:") :].strip())
        if event_name and data_lines:
            parsed = json.loads("\n".join(data_lines))
            assert isinstance(parsed, dict)
            frames.append((event_name, parsed))
    return frames


def _build_multipart_body(
    fields: dict[str, str],
    file_field: str,
    filename: str,
    file_bytes: bytes,
    file_content_type: str = "image/jpeg",
    boundary: str = "----MarkedownTestBoundary7MA4YWxkTrZu0gW",
) -> tuple[bytes, str]:
    """Construct a strict RFC 7578 `multipart/form-data` request body."""
    chunks: list[bytes] = []
    for name, val in fields.items():
        chunks.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
                f"{val}\r\n"
            ).encode()
        )
    chunks.append(
        (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'
            f"Content-Type: {file_content_type}\r\n\r\n"
        ).encode()
        + file_bytes
        + b"\r\n"
    )
    chunks.append(f"--{boundary}--\r\n".encode())
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


# ---------------------------------------------------------------------------
# 1. SVG-to-PNG Rasterizer & Pixel Audit (`rasterizer.py` + `brand_context.py`)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(("brand_label", "brand_path"), REAL_BRAND_FIXTURES)
def test_ensure_brand_logo_pngs_and_multimodal_bytes_real_brands(
    brand_label: str,
    brand_path: Path,
) -> None:
    """Verify `ensure_brand_logo_pngs` and `load_multimodal_asset_bytes` return real PNGs for all 4 brands."""
    if not brand_path.exists():
        pytest.skip(f"Fixture not found for {brand_label}: {brand_path}")

    brand = load_brand(brand_path)
    png_map = ensure_brand_logo_pngs(brand)
    assert png_map, f"Expected rasterized logo PNGs for {brand_label}"
    assert "logo_light" in png_map or "logo_dark" in png_map

    for slot, png_path in png_map.items():
        assert png_path.is_file(), f"Missing PNG file for {brand_label}:{slot}"
        raw = png_path.read_bytes()
        assert raw.startswith(PNG_MAGIC), f"Invalid PNG magic header for {brand_label}:{slot}"
        with Image.open(png_path) as im:
            assert im.width >= 64, f"Logo width < 64px for {brand_label}:{slot}"
            assert im.height >= 16

    svg_ref = brand.visuals.assets.logo_light or brand.visuals.assets.logo_dark
    assert svg_ref is not None
    loaded = load_multimodal_asset_bytes(svg_ref)
    assert loaded is not None, f"load_multimodal_asset_bytes returned None for {svg_ref}"
    img_bytes, mime_type = loaded
    assert mime_type == "image/png"
    assert img_bytes.startswith(PNG_MAGIC)
    with Image.open(io.BytesIO(img_bytes)) as im:
        assert im.width >= 64


def test_audit_raster_image_pixels_missing_blank_and_avoid_collision(tmp_path: Path) -> None:
    """Verify Pillow pixel audit flags missing files, flat blank renders, and avoided-color collisions."""
    # 1. Missing file
    missing_audit = audit_raster_image_pixels(tmp_path / "missing-studio-render.png")
    assert missing_audit.passed is False
    assert missing_audit.valid_image is False
    assert missing_audit.score == 0

    # 2. Solid flat blank image
    blank_path = tmp_path / "blank.png"
    blank_path.write_bytes(_make_solid_png_bytes(width=512, height=512, rgb=(255, 255, 255)))
    blank_audit = audit_raster_image_pixels(blank_path)
    assert blank_audit.valid_image is True
    assert blank_audit.non_blank_ok is False
    assert blank_audit.passed is False
    assert blank_audit.score < 100

    # 3. Dominant pixel collision with `onboarding.avoid` color (#2F6BFF -> RGB 47, 107, 255)
    avoid_path = tmp_path / "avoid_collision.png"
    avoid_path.write_bytes(
        _make_textured_png_bytes(
            width=512,
            height=512,
            center_rgb=(47, 107, 255),
            bg_rgb=(244, 244, 240),
        )
    )
    avoid_audit = audit_raster_image_pixels(
        avoid_path,
        target_body_hex="#0050D8",
        avoid_hexes=["#2F6BFF"],
        sample_region=(0.25, 0.25, 0.50, 0.50),
    )
    assert avoid_audit.valid_image is True
    assert avoid_audit.non_blank_ok is True
    assert len(avoid_audit.avoid_color_hits) >= 1
    assert avoid_audit.passed is False

    # 4. Clean studio render away from avoided hues passes cleanly
    clean_path = tmp_path / "clean_studio.png"
    clean_path.write_bytes(
        _make_textured_png_bytes(
            width=512,
            height=512,
            center_rgb=(0, 80, 216),
            bg_rgb=(245, 246, 248),
        )
    )
    clean_audit = audit_raster_image_pixels(
        clean_path,
        target_body_hex="#0050D8",
        avoid_hexes=["#FF00AA"],
        sample_region=(0.25, 0.25, 0.50, 0.50),
    )
    assert clean_audit.passed is True
    assert clean_audit.non_blank_ok is True
    assert clean_audit.min_dimension_ok is True
    assert clean_audit.avoid_color_hits == []


# ---------------------------------------------------------------------------
# 2. Base-Image Studio Catalog & Custom Upload Security
# ---------------------------------------------------------------------------


def test_builtin_base_templates_manifest_disk_and_http_serving() -> None:
    """Verify all 12 built-in studio templates exist on disk, decode >=768px, have normalized zones, and serve over HTTP."""
    manifest_path = BUILTIN_BASE_TEMPLATES_DIR / "manifest.json"
    assert manifest_path.is_file()
    catalog = BaseTemplateCatalog.model_validate_json(manifest_path.read_text(encoding="utf-8"))
    assert len(catalog.templates) == 12

    listed = list_base_templates()
    assert len(listed) == 12

    api_resp = client.get("/api/assets/base-templates")
    assert api_resp.status_code == 200
    api_data = api_resp.json()
    assert api_data["count"] == 12
    assert {t["template_id"] for t in api_data["templates"]} == {
        t.template_id for t in catalog.templates
    }

    for entry in listed:
        img_path = Path(entry.image_path)
        assert img_path.is_file(), f"Missing built-in base template image: {img_path}"
        with Image.open(img_path) as im:
            assert im.width >= 768 and im.height >= 768

        pz = entry.print_zone
        assert 0.0 <= pz.x <= 1.0 and 0.0 <= pz.y <= 1.0
        assert 0.0 < pz.w <= 1.0 and 0.0 < pz.h <= 1.0
        assert pz.x + pz.w <= 1.01 and pz.y + pz.h <= 1.01

        rx, ry, rw, rh = entry.recolorable_region
        assert all(0.0 <= v <= 1.0 for v in (rx, ry, rw, rh))
        assert rw > 0.0 and rh > 0.0

        assert entry.image_url.startswith("/base-templates/")
        http_img = client.get(entry.image_url)
        assert http_img.status_code == 200
        assert "image/png" in http_img.headers.get("content-type", "")
        assert http_img.content.startswith(PNG_MAGIC)


def test_compose_base_template_preview_produces_audited_studio_png(tmp_path: Path) -> None:
    """Verify `compose_base_template_preview` composites a brand logo onto a blank template and passes pixel audit."""
    brand = load_brand(ONBOARDING_EXAMPLE_BRAND_PATH)
    logo_pngs = ensure_brand_logo_pngs(brand)
    tpl = resolve_base_template("apparel", surface_theme="dark", template_id="apparel-tshirt-dark")
    assert tpl is not None

    out_png = tmp_path / "composed-apparel.png"
    composed = compose_base_template_preview(
        tpl,
        body_hex="#1F2933",
        ink_hex="#FFFFFF",
        accent_hex=brand.visuals.colors.accent,
        logo_png_path=logo_pngs.get("logo_dark") or logo_pngs.get("logo_light"),
        out_path=out_png,
        finish_mode="apparel_stitch",
        tagline="Precision CNC",
    )
    assert composed.is_file()
    assert composed.read_bytes().startswith(PNG_MAGIC)

    avoid_colors = list(brand.onboarding.avoid.colors) if brand.onboarding else []
    audit = audit_raster_image_pixels(
        composed,
        target_body_hex="#1F2933",
        avoid_hexes=avoid_colors,
        sample_region=tpl.recolorable_region,
    )
    assert audit.passed is True
    assert audit.valid_image is True
    assert audit.non_blank_ok is True
    assert audit.min_dimension_ok is True
    assert audit.avoid_color_hits == []


def test_custom_base_template_upload_multipart_json_exif_and_listing() -> None:
    """Verify multipart & JSON base64 uploads strip EXIF metadata and surface in brand template catalog."""
    # Build a JPEG containing EXIF metadata to confirm EXIF stripping on PNG re-encode
    img = Image.open(io.BytesIO(_make_textured_png_bytes(width=512, height=512)))
    exif = Image.Exif()
    exif[0x010E] = "Sensitive Studio Camera GPS Tag"
    exif[0x010F] = "CameraMakeTest"
    jpg_buf = io.BytesIO()
    img.convert("RGB").save(jpg_buf, format="JPEG", exif=exif.tobytes(), quality=92)
    jpg_bytes = jpg_buf.getvalue()
    assert b"Sensitive Studio Camera GPS Tag" in jpg_bytes

    brand_id = "test-studio-brand"

    # 1. Multipart upload (`multipart/form-data`)
    mp_body, mp_ct = _build_multipart_body(
        fields={
            "brand_id": brand_id,
            "item_type": "apparel",
            "label": "Custom Organic Zip Hoodie Blank",
            "variant_tone": "dark",
            "print_zone": json.dumps({"x": 0.30, "y": 0.25, "w": 0.40, "h": 0.25}),
        },
        file_field="file",
        filename="zip-hoodie.jpg",
        file_bytes=jpg_bytes,
        file_content_type="image/jpeg",
    )
    mp_resp = client.post(
        "/api/assets/base-templates/upload",
        content=mp_body,
        headers={"Content-Type": mp_ct},
    )
    assert mp_resp.status_code == 200
    mp_data = mp_resp.json()
    assert mp_data["status"] == "uploaded"
    mp_tpl = mp_data["template"]
    assert mp_tpl["is_custom"] is True
    assert mp_tpl["brand_id"] == brand_id

    saved_path = Path(mp_tpl["image_path"])
    assert saved_path.is_file()
    saved_raw = saved_path.read_bytes()
    assert saved_raw.startswith(PNG_MAGIC)
    assert b"Sensitive Studio Camera GPS Tag" not in saved_raw
    with Image.open(saved_path) as clean_im:
        assert len(clean_im.getexif()) == 0

    # 2. JSON base64 upload (`application/json`)
    png_b64 = base64.b64encode(_make_textured_png_bytes(width=400, height=400)).decode("ascii")
    json_resp = client.post(
        "/api/assets/base-templates/upload",
        json={
            "brand_id": brand_id,
            "item_type": "drinkware",
            "label": "Matte Espresso Cup Blank",
            "variant_tone": "light",
            "filename": "espresso-cup.png",
            "image_base64": f"data:image/png;base64,{png_b64}",
        },
    )
    assert json_resp.status_code == 200
    json_tpl = json_resp.json()["template"]
    assert json_tpl["is_custom"] is True
    assert Path(json_tpl["image_path"]).is_file()

    # 3. Both uploaded custom templates appear in `GET /api/assets/base-templates?brand_id=...`
    list_resp = client.get("/api/assets/base-templates", params={"brand_id": brand_id})
    assert list_resp.status_code == 200
    listed_ids = {t["template_id"] for t in list_resp.json()["templates"]}
    assert mp_tpl["template_id"] in listed_ids
    assert json_tpl["template_id"] in listed_ids


def test_custom_base_template_upload_security_rejections() -> None:
    """Verify upload endpoint rejects bad magic bytes (400), >12MB payloads (413), and path traversal (400)."""
    valid_b64 = base64.b64encode(_make_textured_png_bytes(width=128, height=128)).decode("ascii")

    # 1. Invalid magic bytes (fake PNG / SVG payload) -> 400
    bad_magic_b64 = base64.b64encode(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>").decode("ascii")
    bad_magic_resp = client.post(
        "/api/assets/base-templates/upload",
        json={
            "brand_id": "telli",
            "item_type": "apparel",
            "label": "Fake SVG",
            "filename": "evil.svg",
            "image_base64": bad_magic_b64,
        },
    )
    assert bad_magic_resp.status_code == 400

    # 2. Oversized payload > 12 MB -> 413
    oversized_bytes = b"A" * (12 * 1024 * 1024 + 64)
    oversized_resp = client.post(
        "/api/assets/base-templates/upload",
        content=oversized_bytes,
        headers={"Content-Type": "application/json"},
    )
    assert oversized_resp.status_code == 413

    # 3. Path traversal in `brand_id` -> 400
    trav_brand_resp = client.post(
        "/api/assets/base-templates/upload",
        json={
            "brand_id": "../evil",
            "item_type": "apparel",
            "label": "Traversal Brand",
            "image_base64": valid_b64,
        },
    )
    assert trav_brand_resp.status_code == 400

    # 4. Path traversal in `item_type` -> 400
    trav_item_resp = client.post(
        "/api/assets/base-templates/upload",
        json={
            "brand_id": "telli",
            "item_type": "../evil",
            "label": "Traversal Item",
            "image_base64": valid_b64,
        },
    )
    assert trav_item_resp.status_code == 400


# ---------------------------------------------------------------------------
# 3. Merch Base-Image Nano Banana Pipeline & Lookbook Consolidation
# ---------------------------------------------------------------------------


def test_merch_base_image_nano_banana_live_escalation_and_qa(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify mocked live Nano Banana attaches base+logo PNGs, retries on QA fail, and escalates to Pro."""
    brand = load_brand(ONBOARDING_EXAMPLE_BRAND_PATH)
    recorded_calls: list[dict[str, Any]] = []
    attempt_1_png = _make_textured_png_bytes(width=512, height=512, center_rgb=(31, 41, 51))
    attempt_2_png = _make_textured_png_bytes(width=512, height=512, center_rgb=(31, 41, 51))

    _install_fake_google_genai(
        monkeypatch,
        response_png_bytes_sequence=[attempt_1_png, attempt_2_png],
        recorded_calls=recorded_calls,
    )
    monkeypatch.setattr(merch_studio_mod, "is_gemini_configured", lambda: True)
    monkeypatch.setenv("GEMINI_API_KEY", "test-fake-gemini-key")

    qa_calls = {"count": 0}

    def _fake_base_qa(*args: Any, **kwargs: Any) -> MerchVisionComparisonResult:
        qa_calls["count"] += 1
        if qa_calls["count"] == 1:
            return MerchVisionComparisonResult(
                passed=False,
                visual_score=58,
                model="gemini-4-neon",
                mode="gemini_multimodal_live",
                base_fidelity_score=86,
                logo_fidelity_score=42,
                color_fidelity_score=80,
                material_realism_score=74,
                summary="Logo drifted off upper chest print zone on attempt 1.",
                issues=[
                    {
                        "category": "logo_alignment",
                        "severity": "blocking",
                        "region": "print_zone",
                        "description": "Logo slightly off-center.",
                        "fix_instruction": "Center logo cleanly inside chest print zone.",
                    }
                ],
                retry_prompt_addon="Center logo cleanly",
                pixel_audit={"passed": True, "score": 100, "avoid_color_hits": []},
            )
        return MerchVisionComparisonResult(
            passed=True,
            visual_score=95,
            model="gemini-4-neon",
            mode="gemini_multimodal_live",
            base_fidelity_score=96,
            logo_fidelity_score=95,
            color_fidelity_score=94,
            material_realism_score=95,
            summary="Logo alignment, fabric shading, and silhouette fidelity passed cleanly.",
            issues=[],
            retry_prompt_addon="",
            pixel_audit={"passed": True, "score": 100, "avoid_color_hits": []},
        )

    monkeypatch.setattr(decision_mod, "run_multimodal_base_comparison_qa", _fake_base_qa)

    item = merch_studio_mod.generate_merch_item(
        brand,
        item_type="apparel",
        use_pro=False,
        max_vision_retries=2,
        output_dir=tmp_path / "outputs" / "merch" / brand.brand_id,
    )

    assert len(recorded_calls) == 2
    assert qa_calls["count"] == 2
    assert item.attempt_count == 2
    assert item.mode == "gemini_live"
    assert item.render_strategy == "nano_banana_base_edit"
    assert item.model == "gemini-3-pro-image"
    assert item.vision_qa.get("passed") is True
    assert item.vision_qa.get("visual_score") == 95
    assert Path(item.asset_path).is_file()

    # Attempt 1 started on Nano Banana 2.1, attempt 2 escalated to Pro with QA retry addon
    assert recorded_calls[0]["model"] == "gemini-nano-banana-2.1"
    assert recorded_calls[1]["model"] == "gemini-3-pro-image"
    assert "Center logo cleanly" in str(recorded_calls[1]["contents"][0])

    # Verify BOTH blank base template PNG bytes AND rasterized brand logo PNG bytes were passed in `contents`
    assert item.base_template_id is not None
    tpl = resolve_base_template("apparel", template_id=item.base_template_id, brand_id=brand.brand_id)
    assert tpl is not None
    expected_base_bytes = Path(tpl.image_path).read_bytes()
    assert item.logo_raster_path is not None
    expected_logo_bytes = Path(item.logo_raster_path).read_bytes()

    for call in recorded_calls:
        part_payloads = [
            p.inline_data.data
            for p in call["contents"]
            if hasattr(p, "inline_data") and getattr(p.inline_data, "data", None)
        ]
        assert expected_base_bytes in part_payloads, "Blank base-article PNG bytes missing from Gemini call"
        assert expected_logo_bytes in part_payloads, "Rasterized brand logo PNG bytes missing from Gemini call"


def test_refine_single_merch_item_preserves_siblings() -> None:
    """Verify `refine_single_merch_item` modifies ONLY the targeted item while preserving siblings."""
    brand = load_brand(ONBOARDING_EXAMPLE_BRAND_PATH)
    lookbook = merch_studio_mod.generate_merch_lookbook(
        brand,
        campaign_theme="Surgical Refinement Test Kit",
        item_types=["apparel", "tote_bag", "drinkware"],
        use_pro=False,
    )
    orig_ids = {it.item_type: it.item_id for it in lookbook.items}
    assert set(orig_ids.keys()) == {"apparel", "tote_bag", "drinkware"}

    refined = merch_studio_mod.refine_single_merch_item(
        brand,
        lookbook.lookbook_json_path,
        "tote_bag",
        instruction="Switch tote canvas to dark studio colorway with crisp contrast.",
        base_template_id="tote-canvas-dark",
        colorway="dark",
        use_pro=False,
    )
    new_items_by_type = {it.item_type: it for it in refined.items}
    assert set(new_items_by_type.keys()) == {"apparel", "tote_bag", "drinkware"}

    # Sibling items remain completely untouched with identical item_ids
    assert new_items_by_type["apparel"].item_id == orig_ids["apparel"]
    assert new_items_by_type["drinkware"].item_id == orig_ids["drinkware"]

    # Targeted item was regenerated with new item_id and requested base template
    assert new_items_by_type["tote_bag"].item_id != orig_ids["tote_bag"]
    assert new_items_by_type["tote_bag"].base_template_id == "tote-canvas-dark"
    assert new_items_by_type["tote_bag"].surface_theme == "dark"
    assert refined.design_md_lint.get("passed") is True


@pytest.mark.parametrize(("brand_label", "brand_path"), REAL_BRAND_FIXTURES)
def test_omnichannel_merch_lookbook_delegates_to_merch_studio_across_brands(
    brand_label: str,
    brand_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify `omnichannel_artifacts.generate_merch_lookbook` delegates cleanly to `merch_studio` and passes compliance."""
    if not brand_path.exists():
        pytest.skip(f"Fixture not found for {brand_label}: {brand_path}")

    brand = load_brand(brand_path)
    delegated_calls: list[str] = []
    real_studio_fn = merch_studio_mod.generate_merch_lookbook

    def _spy_studio_generate(*args: Any, **kwargs: Any) -> Any:
        delegated_calls.append(brand.brand_id)
        return real_studio_fn(*args, **kwargs)

    monkeypatch.setattr(merch_studio_mod, "generate_merch_lookbook", _spy_studio_generate)

    resp = omni_mod.generate_merch_lookbook(
        brand,
        item_kinds=["apparel", "tote_bag"],
        enable_nano_banana=False,
        brand_path=brand_path,
    )
    assert delegated_calls == [brand.brand_id]
    assert resp.compliance["passed"] is True
    assert resp.metadata["sebastian_rules_passed"] is True
    assert str(resp.metadata["studio_lookbook_id"]).startswith("lookbook-")
    assert len(resp.metadata["items"]) == 2
    html_text = Path(resp.html_path).read_text(encoding="utf-8")
    assert "CMYK Process" in html_text
    assert "<svg" in html_text


# ---------------------------------------------------------------------------
# 4. Tiered Gemini Decision Model & Commercial Math Verification/Repair
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "blocker_kwargs",
    [
        {"design_md_passed": False, "deterministic_score": 58},
        {"commercial_math_passed": False, "deterministic_score": 60},
        {"pixel_audit_passed": False, "deterministic_score": 55},
    ],
)
def test_decision_gate_hard_blockers_cannot_be_overridden_by_live_gemini(
    blocker_kwargs: dict[str, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Hard deterministic blockers can NEVER be overridden to APPROVE by live `gemini-4-carbon`."""
    brand = load_brand(ONBOARDING_EXAMPLE_BRAND_PATH)
    validation = ValidationBundle(**blocker_kwargs)

    fake_approve = _DecisionLLMOutput(
        verdict="APPROVE",
        confidence=0.98,
        composite_score=96,
        rationale="LLM attempted to rubber-stamp approval.",
    )
    monkeypatch.setattr(decision_mod, "is_gemini_configured", lambda: True)
    monkeypatch.setattr(decision_mod, "generate_structured", lambda **_: fake_approve)

    # Retries remaining -> MUST force AUTO_REVISE
    revise_verdict = run_gemini_decision_gate(
        brand,
        pipeline_type="business_document",
        validation=validation,
        revision_count=0,
        max_revisions=2,
    )
    assert revise_verdict.evaluation_mode == "gemini_live"
    assert revise_verdict.verdict == "AUTO_REVISE"
    assert len(revise_verdict.directives) >= 1
    assert revise_verdict.composite_score <= 72

    # Retries exhausted -> MUST force ESCALATE_TO_HUMAN
    escalate_verdict = run_gemini_decision_gate(
        brand,
        pipeline_type="business_document",
        validation=validation,
        revision_count=2,
        max_revisions=2,
    )
    assert escalate_verdict.evaluation_mode == "gemini_live"
    assert escalate_verdict.verdict == "ESCALATE_TO_HUMAN"
    assert escalate_verdict.escalation_reason is not None
    assert len(escalate_verdict.escalation_reason) > 10


def test_decision_gate_low_confidence_auto_escalates(monkeypatch: pytest.MonkeyPatch) -> None:
    """Low confidence (< 0.78) with `auto_escalate_on_uncertainty=True` forces ESCALATE_TO_HUMAN."""
    brand = load_brand(ONBOARDING_EXAMPLE_BRAND_PATH)
    clean_validation = ValidationBundle(deterministic_score=94, vision_score=92, vision_passed=True)

    uncertain_llm = _DecisionLLMOutput(
        verdict="APPROVE",
        confidence=0.62,
        composite_score=89,
        rationale="Design passes rules but tone alignment is ambiguous.",
    )
    monkeypatch.setattr(decision_mod, "is_gemini_configured", lambda: True)
    monkeypatch.setattr(decision_mod, "generate_structured", lambda **_: uncertain_llm)

    escalated = run_gemini_decision_gate(
        brand,
        pipeline_type="presentation",
        validation=clean_validation,
        revision_count=0,
        max_revisions=2,
        escalation_confidence_threshold=0.78,
        auto_escalate_on_uncertainty=True,
    )
    assert escalated.verdict == "ESCALATE_TO_HUMAN"
    assert escalated.confidence == pytest.approx(0.62, abs=0.001)
    assert escalated.escalation_reason is not None
    assert "0.62" in escalated.escalation_reason or "threshold" in escalated.escalation_reason.lower()

    # When auto_escalate_on_uncertainty is False, APPROVE is honored on a clean bundle
    approved = run_gemini_decision_gate(
        brand,
        pipeline_type="presentation",
        validation=clean_validation,
        revision_count=0,
        max_revisions=2,
        escalation_confidence_threshold=0.78,
        auto_escalate_on_uncertainty=False,
    )
    assert approved.verdict == "APPROVE"


def test_document_commercial_integrity_detects_and_repairs_math_and_placeholders() -> None:
    """Verify `verify_document_commercial_integrity` catches arithmetic & TODO errors and `repair_document_slots` fixes them."""
    brand = load_brand(ONBOARDING_EXAMPLE_BRAND_PATH)
    ctx = build_brand_design_context(brand, brand_path=ONBOARDING_EXAMPLE_BRAND_PATH, doc_type="offer")
    slots = build_default_document_slots(brand, "offer", brand_ctx=ctx)

    # Confirm baseline is valid
    baseline_check = verify_document_commercial_integrity(brand, slots)
    assert baseline_check["passed"] is True
    assert baseline_check["score"] == 100

    # Inject commercial math mismatch (250 * 38.40 = 9,600.00 != 123.45), wrong net_total, and TODO placeholder
    corrupted = slots.model_copy(deep=True)
    corrupted.line_items[0].total = "€ 123.45"
    corrupted.net_total = "€ 999.00"
    corrupted.terms_paragraph = "TODO: insert binding Incoterms and payment schedule."

    broken_check = verify_document_commercial_integrity(brand, corrupted)
    assert broken_check["passed"] is False
    assert broken_check["score"] < 100
    issue_codes = {iss["code"] for iss in broken_check["issues"]}
    assert "LINE_ITEM_MATH_MISMATCH" in issue_codes
    assert "NET_TOTAL_MISMATCH" in issue_codes
    assert "PLACEHOLDER_TOKEN_FOUND" in issue_codes

    # Deterministic repair reconciles every row, subtotal, VAT, and scrubs placeholders
    repaired = repair_document_slots(brand, ctx, corrupted, directives=[])
    repaired_check = verify_document_commercial_integrity(brand, repaired)
    assert repaired_check["passed"] is True
    assert repaired_check["score"] == 100
    assert repaired_check["issues"] == []
    assert repaired.line_items[0].total == "€ 9,600.00"
    assert repaired.net_total == "€ 23,105.00"
    assert "TODO" not in repaired.terms_paragraph.upper()


# ---------------------------------------------------------------------------
# 5. Visual Editor & Nano Banana Hardcoded-100 Removal
# ---------------------------------------------------------------------------


def test_edit_visual_asset_no_hardcoded_100_on_flat_blank_png(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify live `edit_visual_asset` does NOT return hardcoded score 100 when Pillow QA detects a flat blank PNG."""
    brand = load_brand(ONBOARDING_EXAMPLE_BRAND_PATH)
    recorded_calls: list[dict[str, Any]] = []
    blank_png = _make_solid_png_bytes(width=512, height=512, rgb=(255, 255, 255))

    _install_fake_google_genai(
        monkeypatch,
        response_png_bytes_sequence=[blank_png, blank_png],
        recorded_calls=recorded_calls,
    )
    monkeypatch.setattr(visual_editor_mod, "is_gemini_configured", lambda: True)
    # Keep Vision LLM offline so Pillow pixel auditor executes deterministically and honestly
    monkeypatch.setattr(decision_mod, "is_gemini_configured", lambda: False)
    monkeypatch.setenv("GEMINI_API_KEY", "test-fake-gemini-key")

    result = visual_editor_mod.edit_visual_asset(
        brand=brand,
        prompt="Studio product pedestal hero visual",
        use_pro=False,
        logo_mode="auto",
        base_template_id="apparel-tshirt-light",
        max_vision_retries=2,
    )

    assert result["mode"] == "gemini_live"
    # Flat blank PNG on attempt 1 triggered retry & Pro escalation on attempt 2 (equal-score tie still reports 2)
    assert len(recorded_calls) == 2
    assert result["attempt_count"] == 2
    assert recorded_calls[1]["model"] == "gemini-3-pro-image"
    assert result["pixel_audit"]["non_blank_ok"] is False
    assert result["vision_qa"]["passed"] is False
    assert result["design_md_lint"]["passed"] is False
    assert result["design_md_lint"]["score"] < 100

    # Also verify recovery when attempt 1 is flat blank and attempt 2 renders a real textured PNG
    recovery_calls: list[dict[str, Any]] = []
    good_png = _make_textured_png_bytes(width=512, height=512, center_rgb=(245, 246, 248))
    _install_fake_google_genai(
        monkeypatch,
        response_png_bytes_sequence=[blank_png, good_png],
        recorded_calls=recovery_calls,
    )
    recovered = visual_editor_mod.edit_visual_asset(
        brand=brand,
        prompt="Studio product pedestal hero visual",
        use_pro=False,
        logo_mode="auto",
        base_template_id="apparel-tshirt-light",
        max_vision_retries=2,
    )
    assert len(recovery_calls) == 2
    assert recovered["attempt_count"] == 2
    assert recovered["model"] == "gemini-3-pro-image"
    assert recovered["vision_qa"]["passed"] is True
    assert recovered["design_md_lint"]["passed"] is True


# ---------------------------------------------------------------------------
# 6. All 8 Pipelines on Unified LangGraph Engine + HITL + SSE + Durability
# ---------------------------------------------------------------------------


ALL_8_PIPELINE_CASES: list[tuple[str, dict[str, Any]]] = [
    (
        "presentation",
        {
            "prompt": "Precision CNC turning and milling capabilities pitch deck",
            "slide_count": 4,
            "enable_nano_banana": False,
        },
    ),
    (
        "merch_pack",
        {
            "campaign_theme": "Precision Engineering Trade Show Kit",
            "item_types": ["apparel", "tote_bag"],
            "enable_nano_banana": False,
        },
    ),
    (
        "business_document",
        {
            "doc_type": "offer",
            "custom_focus": "Q4 CNC Shaft Series",
        },
    ),
    (
        "sales_collateral",
        {
            "collateral_type": "executive_one_pager",
            "focus": "ISO 9001 CNC repeatability",
        },
    ),
    (
        "landing_page",
        {
            "campaign_goal": "Request a precision CNC quotation",
            "include_hero_visual": True,
        },
    ),
    (
        "brand_svg",
        {
            "prompt": "CNC quality inspection architecture diagram",
            "category": "system_architecture",
        },
    ),
    (
        "visual_asset",
        {
            "prompt": "Clean dark studio product highlight with crisp logo",
            "logo_mode": "ui_header_badge",
            "base_template_id": "apparel-tshirt-dark",
        },
    ),
    (
        "motion_reel",
        {
            "prompt": "5-second kinetic brand geometric title slide loop",
            "motion_mode": "title_slide_loop",
            "duration_seconds": 5,
            "aspect_ratio": "16:9",
        },
    ),
]


@pytest.mark.parametrize(("pipeline_type", "params"), ALL_8_PIPELINE_CASES)
def test_all_8_pipelines_autonomous_via_http_api(
    pipeline_type: str,
    params: dict[str, Any],
    isolated_workspace: Path,
) -> None:
    """Verify all 8 `PipelineType`s complete autonomously with valid ValidationBundle, DecisionVerdict, and saved artifact."""
    resp = client.post(
        "/api/workflows/runs",
        json={
            "pipeline_type": pipeline_type,
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "review_mode": "autonomous",
            "params": params,
        },
    )
    assert resp.status_code == 200, resp.text
    payload = resp.json()
    assert payload["status"] == "approved", f"{pipeline_type} ended with status={payload['status']}"

    run = payload["run"]
    assert run["pipeline_type"] == pipeline_type
    assert run["status"] == "approved"

    validation = ValidationBundle.model_validate(run["validation"])
    assert validation.design_md_passed is True
    assert validation.commercial_math_passed is True

    decision = PipelineDecisionVerdict.model_validate(run["decision"])
    assert decision.verdict == "APPROVE"
    assert decision.composite_score >= 75

    preview_url = run["preview_url"]
    assert isinstance(preview_url, str) and preview_url.startswith("/outputs/")
    rel_artifact = preview_url.removeprefix("/outputs/")
    artifact_file = isolated_workspace / rel_artifact
    assert artifact_file.is_file(), f"Saved artifact missing on disk for {pipeline_type}: {artifact_file}"
    assert artifact_file.stat().st_size > 100


def test_staged_checkpoints_hitl_full_lifecycle_and_rule_learning(tmp_path: Path) -> None:
    """Verify `staged_checkpoints` full HITL cycle: plan gate -> edit_plan -> revise+learn -> approve."""
    temp_brand = tmp_path / "temp_master_brand.json"
    shutil.copy(ONBOARDING_EXAMPLE_BRAND_PATH, temp_brand)
    brand_before = load_brand(temp_brand)

    # 1. Start in `staged_checkpoints` -> pauses at `awaiting_plan_approval`
    start_resp = client.post(
        "/api/workflows/runs",
        json={
            "pipeline_type": "presentation",
            "brand_path": str(temp_brand),
            "review_mode": "staged_checkpoints",
            "params": {
                "prompt": "Precision CNC customer pitch deck",
                "slide_count": 4,
                "enable_nano_banana": False,
            },
        },
    )
    assert start_resp.status_code == 200
    run_id = start_resp.json()["run"]["run_id"]
    assert start_resp.json()["status"] == "awaiting_plan_approval"
    assert start_resp.json()["run"]["current_stage"] == "human_plan_gate"
    assert len(start_resp.json()["run"]["plan_payload"]["slides"]) >= 3

    # 2. Edit plan -> generates draft and pauses at `awaiting_final_approval`
    edit_resp = client.post(
        f"/api/workflows/runs/{run_id}/respond",
        json={
            "action": "edit_plan",
            "plan_edits": {"title": "Mustermann Q4 Precision Roadmap"},
            "feedback": "Highlight Zeiss 3D CMM first-article inspection upfront.",
        },
    )
    assert edit_resp.status_code == 200
    assert edit_resp.json()["status"] == "awaiting_final_approval"
    assert edit_resp.json()["run"]["draft_payload"]["title"] == "Mustermann Q4 Precision Roadmap"

    # 3. Targeted revise with `target_ids` + `persist_as_brand_rule=True`
    learned_rule = "Always cite EN 10204 3.1 mill certificates on technical capability slides."
    revise_resp = client.post(
        f"/api/workflows/runs/{run_id}/respond",
        json={
            "action": "revise",
            "target_ids": ["slide-2"],
            "feedback": learned_rule,
            "persist_as_brand_rule": True,
            "rule_category": "presentation",
        },
    )
    assert revise_resp.status_code == 200
    rev_run = revise_resp.json()["run"]
    assert rev_run["status"] == "awaiting_final_approval"
    assert rev_run["revision_count"] >= 1
    assert "slide-2" in rev_run["draft_payload"].get("repaired_slide_ids", [])

    # Verify rule persisted into temp copy of `master_brand.json` & Qontext `artifact-history.md`
    reloaded_brand = load_brand(temp_brand)
    assert learned_rule in reloaded_brand.learned_preferences.presentation_rules

    history_path = (
        tmp_path / "qontext_memory" / brand_before.brand_id / "artifact-history.md"
    )
    assert history_path.is_file()
    assert learned_rule in history_path.read_text(encoding="utf-8")

    # 4. Final human approval -> `status == "approved"`
    approve_resp = client.post(
        f"/api/workflows/runs/{run_id}/respond",
        json={"action": "approve", "feedback": "Approved for customer release."},
    )
    assert approve_resp.status_code == 200
    final_run = approve_resp.json()["run"]
    assert final_run["status"] == "approved"
    assert final_run["final_payload"]["status"] == "approved"
    assert len(final_run["human_feedback_history"]) == 3


def test_swap_base_image_hitl_flow_on_merch_pack() -> None:
    """Verify `swap_base_image` HITL flow updates `before_preview_url` and swaps the selected base template."""
    start_resp = client.post(
        "/api/workflows/runs",
        json={
            "pipeline_type": "merch_pack",
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "review_mode": "final_approval",
            "params": {
                "campaign_theme": "Base Swap Test Kit",
                "item_types": ["apparel"],
                "base_template_id": "apparel-tshirt-light",
                "enable_nano_banana": False,
            },
        },
    )
    assert start_resp.status_code == 200
    start_run = start_resp.json()["run"]
    assert start_run["status"] == "awaiting_final_approval"
    assert start_run["before_preview_url"] == "/base-templates/merch/apparel-tshirt-light.png"
    run_id = start_run["run_id"]

    swap_resp = client.post(
        f"/api/workflows/runs/{run_id}/respond",
        json={
            "action": "swap_base_image",
            "target_ids": ["apparel"],
            "base_template_id": "apparel-hoodie-dark",
            "base_image_url": "/base-templates/merch/apparel-hoodie-dark.png",
            "feedback": "Use dark heavyweight hoodie base instead of light tee.",
        },
    )
    assert swap_resp.status_code == 200
    swapped_run = swap_resp.json()["run"]
    assert swapped_run["revision_count"] >= 1
    assert swapped_run["before_preview_url"] == "/base-templates/merch/apparel-hoodie-dark.png"
    items = swapped_run["draft_payload"]["items"]
    assert len(items) == 1
    assert items[0]["base_template_id"] == "apparel-hoodie-dark"


def test_reject_hitl_flow_persists_antipattern_and_decrements_pending(tmp_path: Path) -> None:
    """Verify `reject` HITL action marks run rejected, saves anti-pattern rule, and decrements pending approvals."""
    temp_brand = tmp_path / "temp_reject_brand.json"
    shutil.copy(ONBOARDING_EXAMPLE_BRAND_PATH, temp_brand)

    start_resp = client.post(
        "/api/workflows/runs",
        json={
            "pipeline_type": "business_document",
            "brand_path": str(temp_brand),
            "review_mode": "final_approval",
            "params": {"doc_type": "offer"},
        },
    )
    assert start_resp.status_code == 200
    run_id = start_resp.json()["run"]["run_id"]
    assert start_resp.json()["status"] == "awaiting_final_approval"

    pending_before = client.get("/api/workflows/runs", params={"pending_only": "true"}).json()
    assert pending_before["pending_count"] == 1

    anti_rule = "Avoid informal first-name greetings on German DIN 5008 commercial offers."
    rej_resp = client.post(
        f"/api/workflows/runs/{run_id}/respond",
        json={
            "action": "reject",
            "feedback": anti_rule,
            "persist_as_brand_rule": True,
            "rule_category": "document",
        },
    )
    assert rej_resp.status_code == 200
    assert rej_resp.json()["status"] == "rejected"
    assert rej_resp.json()["run"]["status"] == "rejected"

    pending_after = client.get("/api/workflows/runs", params={"pending_only": "true"}).json()
    assert pending_after["pending_count"] == 0

    reloaded = load_brand(temp_brand)
    assert anti_rule in reloaded.learned_preferences.document_rules


def test_workflow_sse_streaming_live_and_replay() -> None:
    """Verify live SSE (`POST ?stream=true`) and replay SSE (`GET /stream`) emit valid JSON frames."""
    # 1. Live SSE in autonomous mode -> `event: stage` + `event: complete`
    live_complete_resp = client.post(
        "/api/workflows/runs?stream=true",
        json={
            "pipeline_type": "business_document",
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "review_mode": "autonomous",
            "params": {"doc_type": "email-signature"},
        },
    )
    assert live_complete_resp.status_code == 200
    assert "text/event-stream" in live_complete_resp.headers.get("content-type", "")
    frames = _parse_sse_frames(live_complete_resp.text)
    event_names = [name for name, _ in frames]
    assert "stage" in event_names
    assert "complete" in event_names
    complete_payload = next(data for name, data in frames if name == "complete")
    assert complete_payload["status"] == "approved"
    completed_run_id = complete_payload["run_id"]

    # 2. Live SSE in staged_checkpoints mode -> `event: stage` + `event: awaiting_human`
    live_pause_resp = client.post(
        "/api/workflows/runs?stream=true",
        json={
            "pipeline_type": "brand_svg",
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "review_mode": "staged_checkpoints",
            "params": {"prompt": "Precision CNC architecture diagram"},
        },
    )
    assert live_pause_resp.status_code == 200
    pause_frames = _parse_sse_frames(live_pause_resp.text)
    pause_events = [name for name, _ in pause_frames]
    assert "stage" in pause_events
    assert "awaiting_human" in pause_events
    pause_payload = next(data for name, data in pause_frames if name == "awaiting_human")
    assert pause_payload["status"] == "awaiting_plan_approval"

    # 3. Replay SSE (`GET /api/workflows/runs/{run_id}/stream`)
    replay_resp = client.get(f"/api/workflows/runs/{completed_run_id}/stream")
    assert replay_resp.status_code == 200
    assert "text/event-stream" in replay_resp.headers.get("content-type", "")
    replay_frames = _parse_sse_frames(replay_resp.text)
    replay_events = [name for name, _ in replay_frames]
    assert "run_started" in replay_events
    assert "state" in replay_events
    state_payload = next(data for name, data in replay_frames if name == "state")
    assert state_payload["run_id"] == completed_run_id
    assert state_payload["status"] == "approved"


def test_workflow_run_store_durability_and_run_id_traversal_rejection(tmp_path: Path) -> None:
    """Verify `WorkflowRunStore` survives re-instantiation and strictly rejects traversal `run_id`s."""
    durable_dir = tmp_path / "durable_store_runs"
    store_a = WorkflowRunStore(runs_dir=durable_dir)
    rec = WorkflowRunRecord(
        run_id="run-durable-test-001",
        pipeline_type="merch_pack",
        brand_id="telli",
        brand_name="telli",
        brand_path=str(TELLI_BRAND_PATH),
        status="awaiting_final_approval",
        review_mode="final_approval",
        current_stage="human_review_gate",
        created_at="2026-11-28T20:00:00.000000Z",
        updated_at="2026-11-28T20:00:00.000000Z",
    )
    store_a.create_run(rec)

    # Fresh re-instantiation reads identically from SQLite + JSON on disk
    store_b = WorkflowRunStore(runs_dir=durable_dir)
    loaded = store_b.get_run("run-durable-test-001")
    assert loaded is not None
    assert loaded.run_id == "run-durable-test-001"
    assert loaded.status == "awaiting_final_approval"
    assert store_b.count_pending_approvals(brand_id="telli") == 1
    assert len(store_b.list_runs(brand_id="telli", pending_only=True)) == 1

    # Direct store traversal guard
    with pytest.raises(ValueError, match="run_id"):
        store_b.get_run("../etc/passwd")

    # HTTP API traversal rejections -> 400
    for bad_id in ("bad..traversal", "..hidden", "evil%5Cescape"):
        get_resp = client.get(f"/api/workflows/runs/{bad_id}")
        assert get_resp.status_code == 400, f"Expected 400 for GET run_id={bad_id}"

        stream_resp = client.get(f"/api/workflows/runs/{bad_id}/stream")
        assert stream_resp.status_code == 400, f"Expected 400 for stream run_id={bad_id}"

        respond_resp = client.post(
            f"/api/workflows/runs/{bad_id}/respond",
            json={"action": "approve"},
        )
        assert respond_resp.status_code == 400, f"Expected 400 for respond run_id={bad_id}"


# ---------------------------------------------------------------------------
# 7. Unified Workspace & Creation Studio UI Contract Check
# ---------------------------------------------------------------------------


def test_workspace_status_reports_pending_approvals(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify `GET /api/workspace/status` exposes live `counts.pending_approvals`."""
    monkeypatch.setattr(
        workspace_router_mod,
        "_probe_local_service",
        lambda base_url, path, timeout=0.75, *, public_url=None: {
            "online": False,
            "status_code": None,
            "url": public_url or base_url,
            "internal_url": base_url,
            "detail": None,
        },
    )

    resp_zero = client.get("/api/workspace/status")
    assert resp_zero.status_code == 200
    assert resp_zero.json()["counts"]["pending_approvals"] == 0

    client.post(
        "/api/workflows/runs",
        json={
            "pipeline_type": "business_document",
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "review_mode": "staged_checkpoints",
            "params": {"doc_type": "offer"},
        },
    )

    resp_one = client.get("/api/workspace/status")
    assert resp_one.status_code == 200
    assert resp_one.json()["counts"]["pending_approvals"] == 1


def test_unified_ui_exposes_workflow_stepper_hitl_and_studio_controls() -> None:
    """Verify `GET /` and `/app/app.js` serve all required Unified Creation Studio & HITL DOM elements."""
    html_resp = client.get("/")
    assert html_resp.status_code == 200
    assert "text/html" in html_resp.headers.get("content-type", "")
    html_body = html_resp.text

    for dom_id in (
        'id="studio-review-mode"',
        'id="workflow-stepper"',
        'id="studio-hitl-drawer"',
        'id="merch-base-picker"',
        'id="form-motion"',
    ):
        assert dom_id in html_body, f"Missing expected Creation Studio element {dom_id} in index.html"

    # `#btn-animate-merch-reel` is dynamically injected inside the HITL/Merch preview toolbar in app.js
    js_resp = client.get("/app/app.js")
    assert js_resp.status_code == 200
    assert "btn-animate-merch-reel" in js_resp.text
    assert "/api/workflows/runs" in js_resp.text
    assert "/api/assets/base-templates" in js_resp.text


# ---------------------------------------------------------------------------
# 8. Wave-4 Security Hardening, Dark-Theme Cross-Brand & Indexing Regressions
# ---------------------------------------------------------------------------


def test_security_client_params_stripped_and_no_host_path_leakage(
    isolated_workspace: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify CWE-22 client param stripping, engine output_dir guard, and CWE-209 zero OS path leakage."""
    from src.workflows.engine import start_workflow_run

    evil_dir = "/tmp/markedown_evil_escape_should_never_be_used"
    resp = client.post(
        "/api/workflows/runs",
        json={
            "pipeline_type": "business_document",
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "review_mode": "autonomous",
            "params": {
                "doc_type": "email-signature",
                "output_dir": evil_dir,
                "brand_path": "/etc/passwd",
                "_resolved_brand_path": "/etc/passwd",
            },
        },
    )
    assert resp.status_code == 200, resp.text
    payload = resp.json()
    run = payload["run"]
    assert "output_dir" not in run["params"]
    assert "brand_path" not in run["params"]
    assert "_resolved_brand_path" not in run["params"]
    assert not Path(evil_dir).exists()

    # Verify HTTP JSON and SSE replay responses never leak absolute OS filesystem paths
    host_markers = (str(REPO_ROOT), str(isolated_workspace), "/Users/")
    list_resp = client.get("/api/workflows/runs")
    get_resp = client.get(f"/api/workflows/runs/{run['run_id']}")
    tpl_resp = client.get("/api/assets/base-templates")
    stream_resp = client.get(f"/api/workflows/runs/{run['run_id']}/stream")
    for label, body_text in (
        ("POST /api/workflows/runs", resp.text),
        ("GET /api/workflows/runs", list_resp.text),
        ("GET /api/workflows/runs/{id}", get_resp.text),
        ("GET /api/assets/base-templates", tpl_resp.text),
        ("GET /api/workflows/runs/{id}/stream", stream_resp.text),
    ):
        for marker in host_markers:
            if marker and len(marker) > 3:
                assert marker not in body_text, f"Host path marker {marker!r} leaked in {label}"

    # Direct engine guard outside pytest temp escape rejects uncontained output_dir
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    with pytest.raises(ValueError, match="output_dir"):
        start_workflow_run(
            pipeline_type="business_document",
            brand_path=ONBOARDING_EXAMPLE_BRAND_PATH,
            review_mode="autonomous",
            params={"doc_type": "email-signature", "output_dir": "/etc/markedown_blocked"},
        )


def test_security_upload_item_type_allowlist_and_respond_base_image_url_validation() -> None:
    """Verify unsupported upload item_type and untrusted respond base_image_url both fail with HTTP 400."""
    good_png_b64 = base64.b64encode(_make_textured_png_bytes(width=320, height=320)).decode("ascii")
    bad_upload = client.post(
        "/api/assets/base-templates/upload",
        json={
            "filename": "custom.png",
            "item_type": "../../evil_type",
            "label": "Evil Upload",
            "image_base64": good_png_b64,
        },
    )
    assert bad_upload.status_code == 400

    start = client.post(
        "/api/workflows/runs",
        json={
            "pipeline_type": "merch_pack",
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "review_mode": "final_approval",
            "params": {"item_types": ["apparel"], "enable_nano_banana": False},
        },
    )
    assert start.status_code == 200
    run_id = start.json()["run"]["run_id"]

    for bad_url in (
        "https://evil.example.com/payload.png",
        "javascript:alert(1)",
        "/etc/passwd",
        "/outputs/../../etc/passwd",
    ):
        bad_resp = client.post(
            f"/api/workflows/runs/{run_id}/respond",
            json={
                "action": "swap_base_image",
                "target_ids": ["apparel"],
                "base_image_url": bad_url,
                "feedback": "Try untrusted base image URL",
            },
        )
        assert bad_resp.status_code == 400, f"Expected 400 for base_image_url={bad_url}"


def test_security_onboarding_brand_files_are_never_overwritten_by_rule_learning(
    isolated_workspace: Path,
) -> None:
    """Verify `persist_as_brand_rule=True` targeting `onboarding/` redirects to `learned_overrides/`."""
    orig_bytes = ONBOARDING_EXAMPLE_BRAND_PATH.read_bytes()

    start = client.post(
        "/api/workflows/runs",
        json={
            "pipeline_type": "business_document",
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "review_mode": "final_approval",
            "params": {"doc_type": "offer"},
        },
    )
    assert start.status_code == 200
    run_id = start.json()["run"]["run_id"]

    revise = client.post(
        f"/api/workflows/runs/{run_id}/respond",
        json={
            "action": "revise",
            "feedback": "Always include DIN ISO 2768-mK tolerance note.",
            "persist_as_brand_rule": True,
            "rule_category": "document",
        },
    )
    assert revise.status_code == 200
    assert ONBOARDING_EXAMPLE_BRAND_PATH.read_bytes() == orig_bytes
    override_files = list((isolated_workspace / "learned_overrides").glob("*.json"))
    assert len(override_files) >= 1


@pytest.mark.parametrize("artifact_type", ["visual", "svg", "motion"])
def test_market_appeal_critic_accepts_visual_svg_and_motion_artifact_types(
    artifact_type: str,
) -> None:
    """Verify `/api/critic/market-appeal` accepts all newly unified workflow artifact types without HTTP 422."""
    resp = client.post(
        "/api/critic/market-appeal",
        json={
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "artifact_type": artifact_type,
            "artifact_title": f"Mustermann {artifact_type} campaign deliverable",
            "artifact_summary": "Precision CNC turning showcase with verified DIN 5008 visual hierarchy.",
            "artifact_copy": "ISO 9001 certified tolerances down to 0.005 mm for DACH industrial OEMs.",
        },
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["artifact_type"] == artifact_type
    assert 0 <= int(data["overall_appeal_score"]) <= 100


def test_telli_dark_theme_cross_pipeline_contrast_and_polarity() -> None:
    """Verify onboarding-v2 dark-bg `telli` (`#101010` bg, `#FFFFFF` text) passes WCAG contrast across pipelines."""
    if not TELLI_BRAND_PATH.exists():
        pytest.skip(f"telli fixture missing: {TELLI_BRAND_PATH}")

    telli = load_brand(TELLI_BRAND_PATH)

    # 1. Light-theme brand SVG resolves light canvas/surface & dark ink
    svg_art = svg_studio_mod.generate_branded_svg(
        telli,
        prompt="Voice AI orchestration pipeline architecture",
        category="system_architecture",
        surface_theme="light",
    )
    assert svg_art.contrast_verified is True
    assert svg_art.design_md_lint.get("passed") is True

    # 2. Merch lookbook keeps light items light, dark items dark, dynamic logo polarity, 100/100 HTML lint
    lookbook = merch_studio_mod.generate_merch_lookbook(
        telli,
        campaign_theme="telli Voice AI Summit Kit",
        item_types=["apparel", "tote_bag", "packaging_box"],
        enable_nano_banana=False,
        record_memory=False,
    )
    assert lookbook.design_md_lint.get("passed") is True
    assert lookbook.design_md_lint.get("score") == 100
    items_by_type = {it.item_type: it for it in lookbook.items}
    assert items_by_type["tote_bag"].surface_theme == "light"
    assert items_by_type["tote_bag"].production_spec.logo_variant_used == "logo_light"
    assert items_by_type["tote_bag"].production_spec.wcag_contrast_passed is True
    assert items_by_type["packaging_box"].surface_theme == "light"
    assert items_by_type["packaging_box"].production_spec.logo_variant_used == "logo_light"
    assert items_by_type["packaging_box"].production_spec.wcag_contrast_passed is True

    # 3. Business document (`offer`) passes lint and embeds dark-surface logo on dark sheet
    doc = doc_templates_mod.render_planned_document(
        telli,
        "offer",
        brand_path=TELLI_BRAND_PATH,
    )
    assert doc.design_md_lint.get("passed") is True
    assert doc.rule_check_passed is True
    assert doc.commercial_integrity.get("passed") is True
    doc_html = Path(doc.html_path).read_text(encoding="utf-8")
    assert 'aria-label="telli (dark)"' in doc_html

    # 4. Motion reel (`1:1`) passes both SVG and HTML5 player lint
    reel = motion_mod.generate_veo_motion_asset(
        telli,
        motion_mod.VeoMotionRequest(
            prompt="telli kinetic voice wave reel",
            motion_mode="title_slide_loop",
            aspect_ratio="1:1",
            duration_seconds=5,
        ),
        record_memory=False,
    )
    assert reel.design_md_lint.get("passed") is True
    assert reel.player_lint.get("passed") is True
    assert reel.sebastian_rules_passed is True
    assert Path(reel.player_html_path).is_file()


def test_workspace_router_indexes_motion_reels_and_visual_assets() -> None:
    """Verify `GET /api/workspace/artifacts` indexes newly created `motion_reel` and `visual_asset` outputs."""
    motion_resp = client.post(
        "/api/workflows/runs",
        json={
            "pipeline_type": "motion_reel",
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "review_mode": "autonomous",
            "params": {
                "prompt": "Workspace indexing kinetic reel",
                "motion_mode": "title_slide_loop",
                "aspect_ratio": "16:9",
            },
        },
    )
    assert motion_resp.status_code == 200, motion_resp.text

    visual_resp = client.post(
        "/api/workflows/runs",
        json={
            "pipeline_type": "visual_asset",
            "brand_path": str(ONBOARDING_EXAMPLE_BRAND_PATH),
            "review_mode": "autonomous",
            "params": {
                "prompt": "Workspace indexing studio hero visual",
                "logo_mode": "ui_header_badge",
            },
        },
    )
    assert visual_resp.status_code == 200, visual_resp.text

    gallery = client.get("/api/workspace/artifacts")
    assert gallery.status_code == 200, gallery.text
    artifacts = gallery.json()["artifacts"]
    categories = {art["category"] for art in artifacts}
    assert "Motion" in categories
    assert "Visuals" in categories
    motion_urls = [art["preview_url"] for art in artifacts if art["category"] == "Motion"]
    visual_urls = [art["preview_url"] for art in artifacts if art["category"] == "Visuals"]
    assert any(url.startswith("/outputs/motion/") and url.endswith(".html") for url in motion_urls)
    assert any(url.startswith("/outputs/assets/") for url in visual_urls)

