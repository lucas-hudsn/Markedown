"""Qontext Shared Memory Adapter with Local Markdown Fallback (Step 1.2).

Synchronizes `BrandMaster` into 4 structured Markdown context documents in Qontext:
1. `brand-identity.md` — Mission, tagline, ICP, and positioning keywords
2. `visual-tokens.md` — Color palette, CSS custom properties, typography, and layout rules
3. `voice-guidelines.md` — Tone of voice and learned presentation/visual rules
4. `artifact-history.md` — Living log of generated decks, visual edits, and user feedback

Always writes to a local file-backed fallback (`data/qontext_memory/<brand_id>/`) so demos
and tests remain 100% resilient when offline or if an external API hits rate limits.
"""

from __future__ import annotations

import json
import logging
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

from src.context.local_graph_memory import LocalGraphMemory
from src.design_tools.brand_graph import build_brand_graph, format_brand_graph_markdown
from src.design_tools.design_md import compile_design_md
from src.models.brand import BrandMaster
from src.security import resolve_contained_path, validate_safe_slug

logger = logging.getLogger(__name__)
PROJECT_ROOT = Path(__file__).resolve().parents[2]
try:
    from dotenv import load_dotenv

    load_dotenv(PROJECT_ROOT / ".env", override=False)
    load_dotenv(PROJECT_ROOT.parent / ".env", override=False)
except Exception:
    pass
DEFAULT_QONTEXT_LOCAL_DIR = PROJECT_ROOT / os.getenv("QONTEXT_LOCAL_DIR", "data/qontext_memory")


class QontextClient:
    """Adapter for Qontext shared brand memory with automatic local file fallback."""

    def __init__(
        self,
        api_key: str | None = None,
        api_url: str | None = None,
        workspace_id: str | None = None,
        local_dir: str | Path | None = None,
    ) -> None:
        self.api_key = api_key if api_key is not None else os.getenv("QONTEXT_API_KEY", "").strip()
        self.api_url = (
            api_url or os.getenv("QONTEXT_API_URL", "https://api.qontext.ai/v1")
        ).rstrip("/")
        self.workspace_id = workspace_id or os.getenv(
            "QONTEXT_WORKSPACE_ID", "markedown-brand-brain"
        )
        base_dir = Path(local_dir) if local_dir else DEFAULT_QONTEXT_LOCAL_DIR
        self.local_dir = base_dir if base_dir.is_absolute() else PROJECT_ROOT / base_dir
        self.graph_memory = LocalGraphMemory(base_dir=self.local_dir)

    @property
    def is_remote_configured(self) -> bool:
        return bool(self.api_key and self.api_key != "your_qontext_api_key_here")

    def _brand_dir(self, brand_id: str) -> Path:
        safe_brand_id = validate_safe_slug(brand_id, "brand_id")
        target = resolve_contained_path(self.local_dir, safe_brand_id)
        target.mkdir(parents=True, exist_ok=True)
        return target

    @staticmethod
    def build_markdown_documents(brand: BrandMaster) -> dict[str, str]:
        """Convert `BrandMaster` sections into structured Markdown documents for Qontext."""
        identity_lines = [
            f"# Brand Identity: {brand.identity.name}",
            "",
            f"- **Brand ID:** `{brand.brand_id}`",
            f"- **Source URL:** {brand.source_url}",
            f"- **Updated At:** {brand.updated_at}",
            f"- **Tagline:** {brand.identity.tagline}",
            f"- **Mission:** {brand.identity.mission}",
            f"- **Target Audience:** {brand.identity.target_audience}",
            f"- **Core Keywords:** {', '.join(brand.identity.keywords) or 'N/A'}",
        ]
        if brand.identity.company_profile:
            cp = brand.identity.company_profile
            identity_lines.extend(["", "## Company Profile & Flagship Offerings"])
            if cp.legal_name:
                identity_lines.append(
                    f"- **Legal Entity:** {cp.legal_name}"
                    + (f" (Founded {cp.founded_year})" if cp.founded_year else "")
                    + (f" · {cp.headquarters}" if cp.headquarters else "")
                )
            if cp.certifications:
                identity_lines.append(f"- **Certifications:** {', '.join(cp.certifications)}")
            if cp.boilerplate_short:
                identity_lines.append(f"- **Boilerplate:** {cp.boilerplate_short}")
            for off in cp.flagship_offerings:
                identity_lines.append(
                    f"- **Offering `{off.drawing_or_sku}` — {off.name}:** {', '.join(off.materials)} · {'; '.join(off.key_specs[:2])}"
                )
        if brand.identity.legal:
            lg = brand.identity.legal
            identity_lines.extend(["", "## Legal Imprint & Commercial Terms"])
            identity_lines.append(
                f"- **Address & Register:** {lg.street_address}, {lg.postal_code} {lg.city} · {lg.commercial_register} · VAT {lg.vat_id}"
            )
            if lg.managing_directors:
                identity_lines.append(f"- **Managing Directors:** {', '.join(lg.managing_directors)}")
            if lg.default_commercial_terms:
                identity_lines.append(
                    f"- **Commercial Terms:** {json.dumps(lg.default_commercial_terms, ensure_ascii=False)}"
                )
        if brand.identity.personas:
            identity_lines.extend(["", "## Target Buyer Personas (ICP)"])
            for p in brand.identity.personas:
                identity_lines.append(f"- **{p.role_title}** ({p.company_profile}): Pain points — {'; '.join(p.pain_points[:2])}")
        if brand.identity.messaging_pillars:
            identity_lines.extend(["", "## Messaging Pillars"])
            for mp in brand.identity.messaging_pillars:
                identity_lines.append(f"- **{mp.title} (`{mp.example_metric}`):** {mp.value_claim}")
        if brand.onboarding:
            ob = brand.onboarding
            identity_lines.extend(["", "## Onboarding & Sector Classification"])
            if ob.summary:
                identity_lines.append(f"- **Company Summary:** {ob.summary}")
            if ob.sector:
                identity_lines.append(
                    f"- **Taxonomy:** {ob.sector.sector} → {ob.sector.family} → **{ob.sector.category}** "
                    f"(confidence: {int(round(ob.sector.confidence * 100))}%)"
                )
            if ob.document_plan:
                planned = ", ".join(
                    f"{d.label} ({'✓ example measured' if d.has_example else 'planned'})"
                    for d in ob.document_plan
                )
                identity_lines.append(f"- **Document Plan:** {planned}")
            if ob.sources:
                srcs = ", ".join(f"`{s.name}` ({s.pages}p)" for s in ob.sources)
                identity_lines.append(f"- **Measured Specimen Files:** {srcs}")
        identity_lines.append("")
        identity_md = "\n".join(identity_lines)

        colors = brand.visuals.colors
        typo = brand.visuals.typography
        layout = brand.visuals.layout_preferences
        visual_lines = [
            f"# Visual Tokens: {brand.identity.name}",
            "",
            "## Color Palette",
            f"- **Primary:** `{colors.primary}` (`--brand-primary`)",
            f"- **Secondary:** `{colors.secondary}` (`--brand-secondary`)",
            f"- **Accent:** `{colors.accent}` (`--brand-accent`)",
            f"- **Background:** `{colors.background}` (`--brand-background`)",
            f"- **Surface:** `{colors.surface}` (`--brand-surface`)",
            f"- **Text Primary:** `{colors.text_primary}` (`--brand-text-primary`)",
            f"- **Text Secondary:** `{colors.text_secondary}` (`--brand-text-secondary`)",
            "",
            "## Typography",
            f"- **Heading Font:** `{typo.heading_font}` (`{typo.scale.h1}` / `{typo.scale.h2}`)",
            f"- **Body Font:** `{typo.body_font}` (`{typo.scale.body}`)",
            f"- **Mono Font:** `{typo.mono_font}`",
            "",
            "## Layout & Assets",
            f"- **Style Archetype:** `{layout.style_archetype}`",
            f"- **Density:** `{layout.density}`",
            f"- **Border Radius:** `{layout.border_radius}`",
            f"- **Logo Light:** `{brand.visuals.assets.logo_light or 'None'}`",
            f"- **Logo Dark:** `{brand.visuals.assets.logo_dark or 'None'}`",
            f"- **Logo Mark:** `{brand.visuals.assets.logo_mark or 'None'}`",
            f"- **Logo Mono:** `{brand.visuals.assets.logo_mono_black or 'None'}`",
            f"- **Favicon:** `{brand.visuals.assets.favicon or 'None'}`",
            f"- **Hero Images:** {', '.join(brand.visuals.assets.hero_images) or 'None'}",
            f"- **Curated Background & Media Assets:** {len(brand.visuals.assets.background_images)} asset(s)",
        ]
        if brand.visuals.assets.background_images:
            for bg in brand.visuals.assets.background_images:
                visual_lines.append(f"  - `{bg.asset_id}` ({bg.category}, {bg.dominant_surface}): `{bg.url}`")
        if brand.onboarding:
            ob = brand.onboarding
            if ob.avoid.colors or ob.avoid.fonts:
                visual_lines.extend(["", "## Onboarding Rejected Tokens (DO NOT USE)"])
                if ob.avoid.colors:
                    visual_lines.append(
                        f"- **Avoid Colors:** {', '.join(f'`{c}`' for c in ob.avoid.colors)}"
                    )
                if ob.avoid.fonts:
                    visual_lines.append(
                        f"- **Avoid Fonts:** {', '.join(f'`{f}`' for f in ob.avoid.fonts)}"
                    )
            if ob.field_status:
                confirmed_fields = [k for k, v in ob.field_status.items() if v == "confirmed"]
                measured_fields = [k for k, v in ob.field_status.items() if v == "measured"]
                if confirmed_fields or measured_fields:
                    visual_lines.extend(["", "## Onboarding Token Provenance"])
                    if confirmed_fields:
                        visual_lines.append(
                            f"- **Human-Confirmed Tokens:** {', '.join(f'`{k}`' for k in confirmed_fields)}"
                        )
                    if measured_fields:
                        visual_lines.append(
                            f"- **MuPDF-Measured Tokens:** {', '.join(f'`{k}`' for k in measured_fields)}"
                        )
        visual_lines.append("")
        visual_tokens_md = "\n".join(visual_lines)

        pres_rules = "\n".join(
            f"- {rule}" for rule in brand.learned_preferences.presentation_rules
        ) or "- Keep slides concise and visually balanced."
        vis_rules = "\n".join(
            f"- {rule}" for rule in brand.learned_preferences.visual_edit_rules
        ) or "- Harmonize imagery with primary and accent brand colors."

        voice_guidelines_md = "\n".join(
            [
                f"# Voice & Learned Guidelines: {brand.identity.name}",
                "",
                "## Tone of Voice",
                ", ".join(f"**{t}**" for t in brand.identity.tone_of_voice),
                "",
                "## Presentation Generation Rules",
                pres_rules,
                "",
                "## Visual & Nano Banana 2 Editing Rules",
                vis_rules,
                "",
            ]
        )

        design_md = compile_design_md(brand)
        graph_snapshot = build_brand_graph(brand, include_clickhouse=False)
        brand_graph_md = format_brand_graph_markdown(graph_snapshot)
        return {
            "DESIGN.md": design_md,
            "brand-graph.md": brand_graph_md,
            "brand-identity.md": identity_md,
            "visual-tokens.md": visual_tokens_md,
            "voice-guidelines.md": voice_guidelines_md,
        }

    def sync_brand_to_qontext(self, brand: BrandMaster) -> dict[str, Any]:
        """Write structured Markdown blocks + SQLite local Knowledge Graph and optionally push to Qontext Cloud."""
        brand_dir = self._brand_dir(brand.brand_id)
        docs = self.build_markdown_documents(brand)

        written_files: list[str] = []
        for filename, content in docs.items():
            file_path = brand_dir / filename
            file_path.write_text(content, encoding="utf-8")
            written_files.append(str(file_path))

        history_path = brand_dir / "artifact-history.md"
        if not history_path.exists():
            history_path.write_text(
                f"# Artifact & Feedback History: {brand.identity.name}\n\n"
                f"- **{brand.updated_at}:** Initialized Local Brand Graph Memory workspace.\n",
                encoding="utf-8",
            )
            written_files.append(str(history_path))

        # Ingest into the zero-API-key Local Qontext-Like Knowledge Graph Memory backend
        graph_receipt: dict[str, Any] = {}
        try:
            graph_snapshot = build_brand_graph(brand, include_clickhouse=False)
            graph_receipt = self.graph_memory.ingest_brand_graph(
                brand,
                snapshot=graph_snapshot,
                documents=docs,
                record_sync_episode=True,
            )
        except (OSError, ValueError, RuntimeError) as exc:
            logger.debug("Local graph memory sync skipped: %s", exc)
            graph_receipt = {}

        # Save snapshot metadata
        meta_path = brand_dir / "metadata.json"
        meta_payload = {
            "brand_id": brand.brand_id,
            "workspace_id": self.workspace_id,
            "synced_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "documents": list(docs.keys()) + ["artifact-history.md"],
            "local_backend": "local_graph_memory",
            "graph_stats": graph_receipt,
        }

        remote_synced = False
        remote_error: str | None = None
        if self.is_remote_configured:
            try:
                with httpx.Client(timeout=5.0) as client:
                    response = client.post(
                        f"{self.api_url}/workspaces/{self.workspace_id}/documents/sync",
                        headers={"Authorization": f"Bearer {self.api_key}"},
                        json={
                            "brand_id": brand.brand_id,
                            "documents": docs,
                        },
                    )
                    response.raise_for_status()
                    remote_synced = True
            except Exception as exc:  # Fallback cleanly on offline/rate-limit
                remote_error = type(exc).__name__

        meta_payload["remote_synced"] = remote_synced
        if remote_error:
            meta_payload["fallback_reason"] = remote_error
        meta_path.write_text(json.dumps(meta_payload, indent=2) + "\n", encoding="utf-8")

        return {
            "brand_id": brand.brand_id,
            "workspace_id": self.workspace_id,
            "mode": "qontext_cloud" if remote_synced else "local_fallback",
            "local_backend": "local_graph_memory",
            "local_graph_ready": bool(graph_receipt),
            "graph_stats": graph_receipt,
            "files": written_files,
            "remote_synced": remote_synced,
        }

    def query_brand_context(self, brand_id: str, query: str) -> str:
        """Query Qontext Cloud (if configured) or Local SQLite FTS5 + Graph-RAG Brand Memory."""
        if self.is_remote_configured:
            try:
                with httpx.Client(timeout=5.0) as client:
                    response = client.post(
                        f"{self.api_url}/workspaces/{self.workspace_id}/query",
                        headers={"Authorization": f"Bearer {self.api_key}"},
                        json={"brand_id": brand_id, "query": query, "top_k": 4},
                    )
                    response.raise_for_status()
                    data = response.json()
                    if isinstance(data, dict) and data.get("context"):
                        return str(data["context"])
            except Exception:
                pass

        # Primary zero-API-key Local Qontext-Like Knowledge Graph retrieval (FTS5 BM25 + 1-hop Graph-RAG)
        try:
            if self.graph_memory.has_brand_data(brand_id):
                retrieved = self.graph_memory.retrieve(brand_id=brand_id, query=query, top_k=6, hops=1)
                if retrieved.context_markdown:
                    return retrieved.context_markdown
        except (OSError, ValueError, RuntimeError) as exc:
            logger.debug("Falling back to markdown scan after local graph retrieval error: %s", exc)

        brand_dir = self._brand_dir(brand_id)
        doc_order = [
            "DESIGN.md",
            "brand-graph.md",
            "voice-guidelines.md",
            "brand-identity.md",
            "visual-tokens.md",
            "artifact-history.md",
        ]
        query_terms = {
            token.lower()
            for token in query.replace(",", " ").replace(".", " ").split()
            if len(token) > 2
        }

        scored_sections: list[tuple[int, str, str]] = []
        for idx, doc_name in enumerate(doc_order):
            doc_path = brand_dir / doc_name
            if not doc_path.exists():
                continue
            content = doc_path.read_text(encoding="utf-8").strip()
            lower_content = content.lower()
            score = sum(2 for term in query_terms if term in lower_content)
            # Prioritize voice guidelines and identity even when query is generic
            score += max(0, 4 - idx)
            scored_sections.append((score, doc_name, content))

        scored_sections.sort(key=lambda item: item[0], reverse=True)
        if not scored_sections:
            return f"No Qontext memory found for brand '{brand_id}'."

        blocks = [f"<!-- Qontext Memory ({doc_name}) -->\n{body}" for _, doc_name, body in scored_sections]
        return "\n\n---\n\n".join(blocks)

    def record_artifact_memory(
        self,
        brand_id: str,
        artifact_type: str,
        summary: str,
        new_rules: list[str] | None = None,
    ) -> dict[str, Any]:
        """Append deck generation summary or learned visual/copy rules into Markdown + Local Graph Episodes."""
        brand_dir = self._brand_dir(brand_id)
        history_path = brand_dir / "artifact-history.md"
        timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

        if not history_path.exists():
            history_path.write_text(
                f"# Artifact & Feedback History: {brand_id}\n\n",
                encoding="utf-8",
            )

        entry_lines = [
            f"- **{timestamp} [{artifact_type}]:** {summary}",
        ]
        if new_rules:
            for rule in new_rules:
                entry_lines.append(f"  - *Learned Rule:* {rule}")

        with history_path.open("a", encoding="utf-8") as fh:
            fh.write("\n".join(entry_lines) + "\n")

        episode_id: str | None = None
        try:
            ep = self.graph_memory.record_episode(
                brand_id=brand_id,
                episode_type=artifact_type,
                summary=summary,
                new_rules=new_rules,
            )
            episode_id = ep.episode_id
        except (OSError, ValueError, RuntimeError) as exc:
            logger.debug("Local graph episode write skipped: %s", exc)
            episode_id = None

        return {
            "brand_id": brand_id,
            "artifact_type": artifact_type,
            "recorded_at": timestamp,
            "history_file": str(history_path),
            "episode_id": episode_id,
            "local_backend": "local_graph_memory",
        }


_DEFAULT_CLIENT: QontextClient | None = None


def get_qontext_client() -> QontextClient:
    global _DEFAULT_CLIENT
    if _DEFAULT_CLIENT is None:
        _DEFAULT_CLIENT = QontextClient()
    return _DEFAULT_CLIENT


def sync_brand_to_qontext(brand: BrandMaster) -> dict[str, Any]:
    """Convenience function to sync `BrandMaster` to Qontext + local fallback."""
    return get_qontext_client().sync_brand_to_qontext(brand)


def query_brand_context(brand_id: str, query: str) -> str:
    """Convenience function to query Qontext brand memory."""
    return get_qontext_client().query_brand_context(brand_id, query)


def record_artifact_memory(
    brand_id: str,
    artifact_type: str,
    summary: str,
    new_rules: list[str] | None = None,
) -> dict[str, Any]:
    """Convenience function to append artifact generation summaries to Qontext memory."""
    return get_qontext_client().record_artifact_memory(
        brand_id=brand_id,
        artifact_type=artifact_type,
        summary=summary,
        new_rules=new_rules,
    )
