"""Node 1 — `load_brand_context` (Step 1.4).

Reads `master_brand.json` and synchronizes/queries Qontext for learned
presentation rules, visual editing preferences, and brand identity context.
"""

from __future__ import annotations

from typing import Any

from src.agents.state import PresentationState
from src.context.brand_store import DEFAULT_BRAND_PATH, load_brand
from src.context.qontext_client import query_brand_context, sync_brand_to_qontext


def load_brand_context(state: PresentationState) -> dict[str, Any]:
    """Load `BrandMaster` and retrieve relevant shared memory from Qontext."""
    brand = state.get("brand")
    if brand is None:
        brand_path = state.get("brand_path") or str(DEFAULT_BRAND_PATH)
        brand = load_brand(brand_path)

    # Ensure Qontext local/cloud workspace has the latest brand markdown blocks
    sync_receipt = sync_brand_to_qontext(brand)
    user_prompt = state.get("user_prompt", "Create an executive presentation deck")
    qontext_context = query_brand_context(
        brand_id=brand.brand_id,
        query=f"{user_prompt} presentation rules tone visual guidelines",
    )

    events = list(state.get("events", []))
    events.append(
        {
            "node": "load_brand_context",
            "status": "completed",
            "message": f"Loaded brand '{brand.identity.name}' and retrieved Qontext rules ({sync_receipt['mode']}).",
        }
    )

    return {
        "brand": brand,
        "qontext_context": qontext_context,
        "revision_count": state.get("revision_count", 0),
        "max_revisions": state.get("max_revisions", 2),
        "events": events,
    }
