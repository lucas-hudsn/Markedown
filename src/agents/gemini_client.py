"""Unified Google Gemini client routing across Gemini 4 Argon, 3.1 Flash & Nano Banana 2.

Supports:
1. `langchain_google_genai.ChatGoogleGenerativeAI` with `.with_structured_output(Schema)`
2. `google.genai` SDK (`client.models.generate_content`)
3. Direct Gemini REST API (`v1beta/models/{model}:generateContent`) via `httpx`
4. Automatic model fallback chain (`gemini-4-argon -> gemini-3.1-pro -> gemini-2.5-pro`)
5. Deterministic offline fallback when `GEMINI_API_KEY` is not set or `MOCK_GEMINI=1`
"""

from __future__ import annotations

import json
import os
from typing import TypeVar

import httpx
from pydantic import BaseModel

SchemaT = TypeVar("SchemaT", bound=BaseModel)

PLANNER_MODEL = os.getenv("GEMINI_PLANNER_MODEL", "gemini-4-argon")
DESIGNER_MODEL = os.getenv("GEMINI_DESIGNER_MODEL", "gemini-3.1-flash")
CRITIC_MODEL = os.getenv("GEMINI_CRITIC_MODEL", "gemini-3.1-flash")
LITE_MODEL = os.getenv("GEMINI_LITE_MODEL", "gemini-3.1-flash-lite")
NANO_BANANA_MODEL = os.getenv("GEMINI_IMAGE_MODEL", "gemini-3.1-flash-image")
NANO_BANANA_PRO_MODEL = os.getenv("GEMINI_IMAGE_PRO_MODEL", "gemini-3-pro-image")

MODEL_FALLBACKS: dict[str, list[str]] = {
    "gemini-4-argon": ["gemini-4-argon", "gemini-3.1-pro", "gemini-2.5-pro"],
    "gemini-3.1-flash": ["gemini-3.1-flash", "gemini-2.5-flash"],
    "gemini-3.1-flash-lite": ["gemini-3.1-flash-lite", "gemini-2.5-flash-lite"],
    "gemini-3.1-flash-image": [
        "gemini-3.1-flash-image",
        "gemini-3-pro-image",
        "gemini-2.5-flash-image",
    ],
}


def is_gemini_configured() -> bool:
    """Return True if a live `GEMINI_API_KEY` is present and mock mode is not forced."""
    if os.getenv("MOCK_GEMINI", "").lower() in {"1", "true", "yes"}:
        return False
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    return bool(api_key and api_key != "your_gemini_api_key_here")


def generate_structured(
    model_name: str,
    system_prompt: str,
    user_prompt: str,
    schema: type[SchemaT],
    temperature: float = 0.3,
) -> SchemaT | None:
    """Call Gemini with structured Pydantic output, trying LangChain, google-genai, then REST."""
    if not is_gemini_configured():
        return None

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    candidates = MODEL_FALLBACKS.get(model_name, [model_name])

    # 1. Try langchain_google_genai if installed
    try:
        from langchain_google_genai import ChatGoogleGenerativeAI  # type: ignore

        for candidate in candidates:
            try:
                llm = ChatGoogleGenerativeAI(
                    model=candidate,
                    google_api_key=api_key,
                    temperature=temperature,
                )
                structured_llm = llm.with_structured_output(schema)
                result = structured_llm.invoke(
                    [
                        ("system", system_prompt),
                        ("human", user_prompt),
                    ]
                )
                if isinstance(result, schema):
                    return result
                if isinstance(result, dict):
                    return schema.model_validate(result)
            except Exception:
                continue
    except ImportError:
        pass

    # 2. Try google-genai SDK if installed
    try:
        from google import genai  # type: ignore
        from google.genai import types  # type: ignore

        client = genai.Client(api_key=api_key)
        for candidate in candidates:
            try:
                response = client.models.generate_content(
                    model=candidate,
                    contents=f"{system_prompt}\n\n{user_prompt}",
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
    except ImportError:
        pass

    # 3. Direct REST call via httpx
    for candidate in candidates:
        try:
            url = (
                f"https://generativelanguage.googleapis.com/v1beta/models/"
                f"{candidate}:generateContent?key={api_key}"
            )
            payload = {
                "systemInstruction": {"parts": [{"text": system_prompt}]},
                "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                "generationConfig": {
                    "temperature": temperature,
                    "responseMimeType": "application/json",
                },
            }
            with httpx.Client(timeout=30.0) as client:
                resp = client.post(url, json=payload)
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
