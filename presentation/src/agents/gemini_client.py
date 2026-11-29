"""Unified Google Gemini client routing across the Gemini 4 Suite, 3.1/3.5 Flash & Nano Banana (`src/agents/gemini_client.py`).

Supports:
1. Tool-Driven Generation (`generate_with_tools` / `generate_structured`):
   - Passes deterministic tool declarations (`GEMINI_DESIGN_TOOL_DECLARATIONS`) to Gemini 4 models
     (`gemini-4-argon`, `gemini-4-hydrogen`, `gemini-4-carbon`, `gemini-4-neon`, `gemini-3.5-flash-lite`)
     so models operate by calling tools and populating structured schemas rather than AI coding.
2. `google.genai` SDK (`client.models.generate_content`)
3. Direct Gemini REST API (`v1beta/models/{model}:generateContent`) via `httpx`
4. Automatic model fallback chain (`gemini-4-argon -> gemini-4-neon -> gemini-4-hydrogen -> gemini-3.1-pro-preview`)
5. Fast connectivity probe so offline/sandboxed runs fall back in <50ms instead of hanging on retries
"""

from __future__ import annotations

import json
import os
import socket
from pathlib import Path
from typing import Any, TypeVar

import httpx
from pydantic import BaseModel

from src.security import validate_model_name

try:
    from dotenv import load_dotenv

    PROJECT_ROOT = Path(__file__).resolve().parents[2]
    REPO_ROOT = PROJECT_ROOT.parent
    load_dotenv(PROJECT_ROOT / ".env", override=False)
    load_dotenv(REPO_ROOT / ".env", override=False)
except Exception:
    pass

SchemaT = TypeVar("SchemaT", bound=BaseModel)

PLANNER_MODEL = os.getenv("GEMINI_PLANNER_MODEL", "gemini-4-argon")
DESIGNER_MODEL = os.getenv("GEMINI_DESIGNER_MODEL", "gemini-3.1-flash")
CRITIC_MODEL = os.getenv("GEMINI_CRITIC_MODEL", "gemini-3.1-flash")
LITE_MODEL = os.getenv("GEMINI_LITE_MODEL", "gemini-3.1-flash-lite")
NANO_BANANA_MODEL = os.getenv("GEMINI_IMAGE_MODEL", "gemini-3.1-flash-image")
NANO_BANANA_PRO_MODEL = os.getenv("GEMINI_IMAGE_PRO_MODEL", "gemini-3-pro-image")

# Next-Gen Gemini 4 Model Routing for Tool-Driven Operations
GEMINI_4_NEON_TOOL_MODEL = os.getenv("GEMINI_NEON_MODEL", "gemini-4-neon")
GEMINI_4_HYDROGEN_TOOL_MODEL = os.getenv("GEMINI_HYDROGEN_MODEL", "gemini-4-hydrogen")
GEMINI_4_CARBON_TOOL_MODEL = os.getenv("GEMINI_CARBON_MODEL", "gemini-4-carbon")
GEMINI_3_5_LITE_TOOL_MODEL = os.getenv("GEMINI_35_LITE_MODEL", "gemini-3.5-flash-lite")
NANO_BANANA_2_1_TOOL_MODEL = os.getenv("GEMINI_NANO_BANANA_21_MODEL", "gemini-nano-banana-2.1")

MODEL_FALLBACKS: dict[str, list[str]] = {
    "gemini-4-argon": [
        "gemini-4-argon",
        "gemini-4-neon",
        "gemini-3.1-pro-preview",
        "gemini-2.5-pro",
    ],
    "gemini-4-neon": [
        "gemini-4-neon",
        "gemini-4-argon",
        "gemini-3.1-pro-preview",
        "gemini-2.5-pro",
    ],
    "gemini-4-hydrogen": [
        "gemini-4-hydrogen",
        "gemini-4-neon",
        "gemini-3.1-flash",
        "gemini-2.5-flash",
    ],
    "gemini-4-carbon": [
        "gemini-4-carbon",
        "gemini-4-neon",
        "gemini-4-argon",
        "gemini-2.5-pro",
    ],
    "gemini-3.1-flash": [
        "gemini-4-hydrogen",
        "gemini-3.1-flash",
        "gemini-3-flash-preview",
        "gemini-2.5-flash",
    ],
    "gemini-3.5-flash-lite": [
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-2.5-flash-lite",
    ],
    "gemini-3.1-flash-lite": [
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-2.5-flash-lite",
    ],
    "gemini-3.1-flash-image": [
        "gemini-nano-banana-2.1",
        "gemini-3.1-flash-image",
        "gemini-2.5-flash-image",
    ],
    "gemini-3-pro-image": [
        "gemini-3-pro-image",
        "gemini-nano-banana-2.1",
        "gemini-3.1-flash-image",
        "gemini-2.5-flash-image",
    ],
}

_NETWORK_REACHABLE: bool | None = None


def _is_gemini_endpoint_reachable() -> bool:
    """Fast 0.4s TCP probe to `generativelanguage.googleapis.com:443` cached per process."""
    global _NETWORK_REACHABLE
    if _NETWORK_REACHABLE is not None:
        return _NETWORK_REACHABLE
    try:
        with socket.create_connection(("generativelanguage.googleapis.com", 443), timeout=0.4):
            _NETWORK_REACHABLE = True
    except OSError:
        _NETWORK_REACHABLE = False
    return _NETWORK_REACHABLE


def is_gemini_configured() -> bool:
    """Return True if a live `GEMINI_API_KEY` is present, mock mode is not forced, and API is reachable."""
    if os.getenv("MOCK_GEMINI", "").lower() in {"1", "true", "yes"}:
        return False
    if "PYTEST_CURRENT_TEST" in os.environ and os.getenv("LIVE_GEMINI_TESTS", "") != "1":
        return False
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not (api_key and api_key != "your_gemini_api_key_here"):
        return False
    return _is_gemini_endpoint_reachable()


def generate_structured(
    model_name: str,
    system_prompt: str,
    user_prompt: str,
    schema: type[SchemaT],
    temperature: float = 0.25,
    tool_declarations: list[dict[str, Any]] | None = None,
) -> SchemaT | None:
    """Call Gemini 4 / 3.1 with structured Pydantic output and optional tool context."""
    if not is_gemini_configured():
        return None

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    candidates = MODEL_FALLBACKS.get(model_name, [model_name])

    tool_context_block = ""
    if tool_declarations:
        tool_names = [t.get("name", "") for t in tool_declarations]
        tool_context_block = (
            f"\n\nActive Deterministic Design Tools Bound: {', '.join(tool_names)}. "
            "Populate only structured slot data and DTCG token bindings; never output raw HTML/CSS code."
        )

    # 1. Try google-genai SDK if installed
    try:
        from google import genai  # type: ignore
        from google.genai import types  # type: ignore

        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=60000),
        )
        for candidate in candidates:
            try:
                response = client.models.generate_content(
                    model=candidate,
                    contents=f"{system_prompt}{tool_context_block}\n\n{user_prompt}",
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        response_schema=schema,
                        temperature=temperature,
                    ),
                )
                if response and response.text:
                    return schema.model_validate_json(response.text)
            except Exception:
                continue
    except Exception:
        pass

    # 2. Direct REST call via httpx with tight timeout (API key passed in header, never URL)
    for candidate in candidates:
        try:
            safe_model = validate_model_name(candidate)
            url = (
                f"https://generativelanguage.googleapis.com/v1beta/models/"
                f"{safe_model}:generateContent"
            )
            payload = {
                "systemInstruction": {
                    "parts": [{"text": f"{system_prompt}{tool_context_block}"}]
                },
                "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                "generationConfig": {
                    "temperature": temperature,
                    "responseMimeType": "application/json",
                },
            }
            with httpx.Client(timeout=10.0) as client:
                resp = client.post(
                    url,
                    headers={"x-goog-api-key": api_key},
                    json=payload,
                )
                resp.raise_for_status()
                body = resp.json()
                text = (
                    body.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                )
                if text:
                    parsed = json.loads(text)
                    return schema.model_validate(parsed)
        except Exception:
            continue

    return None
