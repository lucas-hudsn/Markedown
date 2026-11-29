// SSRF-safe transparent proxy from Platform (:3200) to Agentic Engine (:8000).
// Supports GET, POST, PATCH, DELETE and zero-buffering SSE (`text/event-stream`) streaming.

import { NextResponse } from "next/server";
import { resolveValidatedEngineOrigin } from "@/lib/engine-url";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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

function hasUnsafeSegment(segment: string, allowColon: boolean = false): boolean {
  if (!segment || segment === "." || segment === "..") return true;
  if (segment.includes("/") || segment.includes("\\") || segment.includes("\0")) return true;
  if (segment.includes("..") || segment.includes("@")) return true;
  if (segment.includes(":")) {
    if (!allowColon || segment.includes("://")) return true;
  }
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

  const isGraphNeighborhood =
    segments.length >= 5 &&
    segments[0] === "api" &&
    segments[1] === "brand" &&
    segments[2] === "graph" &&
    segments[3] === "neighborhood";

  const cleanSegments: string[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const rawSeg = segments[i];
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSeg);
    } catch {
      return { status: 400, error: "Malformed URL encoding in path segment." };
    }
    const allowColon = isGraphNeighborhood && i >= 4;
    if (hasUnsafeSegment(rawSeg, allowColon) || hasUnsafeSegment(decoded, allowColon)) {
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
