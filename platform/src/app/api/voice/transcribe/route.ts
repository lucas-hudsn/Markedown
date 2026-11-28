import { NextResponse } from "next/server";
import { getGeminiApiKey } from "@/lib/llm";

export const dynamic = "force-dynamic";

const TRANSCRIBE_MODELS = [
  process.env.GEMINI_AUDIO_MODEL?.trim() || "gemini-4-hydrogen",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-4-neon",
].filter((m, i, a) => a.indexOf(m) === i);

/** POST /api/voice/transcribe — transcribes a recorded browser audio clip using GEMINI_API_KEY. */
export async function POST(req: Request) {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return NextResponse.json({ error: "GEMINI_API_KEY is not configured" }, { status: 503 });
  }

  const form = await req.formData().catch(() => null);
  const file = form?.get("audio");
  if (!(file instanceof Blob) || file.size === 0) {
    return NextResponse.json({ error: "No audio captured" }, { status: 400 });
  }

  const mimeType = (file.type || "audio/webm").split(";")[0];
  const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");

  let lastError = "Transcription failed";
  for (const model of TRANSCRIBE_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: "Transcribe the spoken user command accurately. Output ONLY the plain transcript text with no quotes, markdown, or extra commentary. If there is only silence or noise, output an empty string.",
              },
              {
                inlineData: { mimeType, data: base64 },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      error?: { message?: string };
    };

    if (res.ok) {
      const text =
        data.candidates?.[0]?.content?.parts
          ?.map((p) => p.text ?? "")
          .join(" ")
          .trim() ?? "";
      return NextResponse.json({ text, model });
    }

    lastError = `${model} (${res.status}): ${data.error?.message || res.statusText}`;
    if (res.status !== 404 && res.status !== 400) break;
  }

  return NextResponse.json({ error: lastError }, { status: 502 });
}
