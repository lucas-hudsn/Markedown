// SSRF-safe transparent localhost proxy from Platform (:3200) to Agentic Engine (:8000).
// Supports GET, POST, PATCH, DELETE and zero-buffering SSE (`text/event-stream`) streaming.

import { NextResponse } from "next/server";
import { isAllowedEngineHost } from "@/lib/engine-host";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DEFAULT_ENGINE_URL = "http://127.0.0.1:8000";

const ALLOWED_PATH_PREFIXES = [
  "api/workflows",
  "api/advisor",
  "api/brand",
  "api/audit",
  "api/generate",
  "api/edit",
  "api/workspace",
  "api/health",
  "api/holistic",
  "outputs",
  "base-templates",
] as const;

const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "cache-control",
  "content-type",
  "last-event-id",
] as const;

const HOP_BY_HOP_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "content-encoding",
]);

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

function resolveValidatedEngineOrigin(): { origin: string } | { error: string } {
  const raw = process.env.AGENT_ENGINE_URL?.trim() || DEFAULT_ENGINE_URL;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { error: "Invalid AGENT_ENGINE_URL configuration." };
  }

  if (parsed.protocol !== "http:") {
    return { error: "AGENT_ENGINE_URL must use http:// on localhost or 127.0.0.1." };
  }
  if (!isAllowedEngineHost(parsed.hostname)) {
    return { error: "AGENT_ENGINE_URL hostname must be 127.0.0.1, localhost, or listed in AGENT_ENGINE_ALLOWED_HOSTS." };
  }
  if (parsed.username || parsed.password) {
    return { error: "AGENT_ENGINE_URL must not contain credentials." };
  }
  const portNum = Number(parsed.port);
  if (!parsed.port || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return { error: "AGENT_ENGINE_URL must specify a valid port." };
  }

  return { origin: `http://${parsed.hostname}:${portNum}` };
}

function hasUnsafeSegment(segment: string): boolean {
  if (!segment || segment === "." || segment === "..") return true;
  if (segment.includes("/") || segment.includes("\\") || segment.includes("\0")) return true;
  if (segment.includes("..") || segment.includes("@") || segment.includes(":")) return true;
  if (/[\r\n\t]/.test(segment)) return true;
  return false;
}

function validateAndJoinPath(reqUrl: URL, segments: string[] | undefined): { path: string } | { status: number; error: string } {
  // Inspect raw pathname before normalization for encoded path traversal attempts.
  const rawPathname = reqUrl.pathname;
  if (/(?:^|\/)\.\.(?:\/|$)|%2e%2e|%2f|%5c|%00/i.test(rawPathname)) {
    return { status: 400, error: "Path traversal or encoded separator is not permitted." };
  }

  if (!Array.isArray(segments) || segments.length === 0) {
    return { status: 400, error: "Target engine path is required." };
  }

  const cleanSegments: string[] = [];
  for (const rawSeg of segments) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSeg);
    } catch {
      return { status: 400, error: "Malformed URL encoding in path segment." };
    }
    if (hasUnsafeSegment(rawSeg) || hasUnsafeSegment(decoded)) {
      return { status: 400, error: "Invalid path segment." };
    }
    cleanSegments.push(rawSeg);
  }

  const joined = cleanSegments.join("/");
  const allowed = ALLOWED_PATH_PREFIXES.some((prefix) => joined === prefix || joined.startsWith(`${prefix}/`));
  if (!allowed) {
    return { status: 403, error: `Engine proxy path "${joined}" is not allowlisted.` };
  }

  return { path: joined };
}

async function proxyToEngine(req: Request, context: RouteContext): Promise<Response> {
  const engineRes = resolveValidatedEngineOrigin();
  if ("error" in engineRes) {
    return NextResponse.json({ error: engineRes.error }, { status: 403 });
  }

  const { path: segments } = await context.params;
  const incomingUrl = new URL(req.url);
  const pathCheck = validateAndJoinPath(incomingUrl, segments);
  if ("error" in pathCheck) {
    return NextResponse.json({ error: pathCheck.error }, { status: pathCheck.status });
  }

  const targetUrl = new URL(`/${pathCheck.path}${incomingUrl.search}`, engineRes.origin);
  if (targetUrl.origin !== engineRes.origin) {
    return NextResponse.json({ error: "Cross-origin engine proxy target rejected." }, { status: 403 });
  }

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const val = req.headers.get(name);
    if (val) headers.set(name, val);
  }

  const method = req.method.toUpperCase();
  let body: ArrayBuffer | undefined;
  if (method !== "GET" && method !== "HEAD") {
    const buf = await req.arrayBuffer().catch(() => null);
    if (buf && buf.byteLength > 0) {
      body = buf;
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(targetUrl, {
      method,
      headers,
      body,
      redirect: "manual",
      cache: "no-store",
      signal: req.signal,
    });
  } catch (err) {
    if (req.signal.aborted) {
      return new Response(null, { status: 499 });
    }
    const detail = err instanceof Error ? err.message : undefined;
    return NextResponse.json(
      {
        error: "Agentic Engine (:8000) is currently offline.",
        offline: true,
        ...(detail ? { detail } : {}),
      },
      { status: 503 },
    );
  }

  const responseHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_RESPONSE_HEADERS.has(key.toLowerCase())) {
      responseHeaders.set(key, value);
    }
  });

  const contentType = responseHeaders.get("content-type")?.toLowerCase() ?? "";
  if (contentType.includes("text/event-stream")) {
    responseHeaders.set("Cache-Control", "no-cache, no-transform");
    responseHeaders.set("Connection", "keep-alive");
    responseHeaders.set("X-Accel-Buffering", "no");
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export async function GET(req: Request, context: RouteContext) {
  return proxyToEngine(req, context);
}

export async function POST(req: Request, context: RouteContext) {
  return proxyToEngine(req, context);
}

export async function PATCH(req: Request, context: RouteContext) {
  return proxyToEngine(req, context);
}

export async function DELETE(req: Request, context: RouteContext) {
  return proxyToEngine(req, context);
}
