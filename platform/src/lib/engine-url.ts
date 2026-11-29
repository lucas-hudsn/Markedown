// Shared SSRF-safe Agentic Engine origin validation for Platform server routes.
// Permits loopback development hosts and explicit Docker Compose service hostnames only.

export const DEFAULT_ENGINE_URL = "http://127.0.0.1:8000";

export const ALLOWED_ENGINE_HOSTNAMES = new Set([
  "127.0.0.1",
  "localhost",
  "presentation",
  "host.docker.internal",
]);

export function resolveValidatedEngineOrigin(): { origin: string } | { error: string } {
  const raw = process.env.AGENT_ENGINE_URL?.trim() || DEFAULT_ENGINE_URL;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { error: "Invalid AGENT_ENGINE_URL configuration." };
  }

  if (parsed.protocol !== "http:") {
    return { error: "AGENT_ENGINE_URL must use http:// on an allowlisted local or Docker engine host." };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!ALLOWED_ENGINE_HOSTNAMES.has(hostname)) {
    return {
      error: "AGENT_ENGINE_URL hostname must be 127.0.0.1, localhost, presentation, or host.docker.internal.",
    };
  }

  if (parsed.username || parsed.password) {
    return { error: "AGENT_ENGINE_URL must not contain credentials." };
  }

  if ((parsed.pathname && parsed.pathname !== "/") || parsed.search || parsed.hash) {
    return { error: "AGENT_ENGINE_URL must be a base origin without path, query, or fragment." };
  }

  const portNum = Number(parsed.port);
  if (!parsed.port || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return { error: "AGENT_ENGINE_URL must specify a valid port." };
  }

  return { origin: `http://${hostname}:${portNum}` };
}

export function resolveEngineBaseUrl(): string {
  const validated = resolveValidatedEngineOrigin();
  return "origin" in validated ? validated.origin : DEFAULT_ENGINE_URL;
}
