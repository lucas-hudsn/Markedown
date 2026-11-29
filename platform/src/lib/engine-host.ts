// Which hosts the platform may send requests to as "the Agentic Engine" (AGENT_ENGINE_URL).
//
// A guard against server-side request forgery: the engine URL is configuration, never user input, but the
// platform still only calls a short list of hosts. localhost and 127.0.0.1 always; in Docker the engine is
// another container, reached by its service name, which AGENT_ENGINE_ALLOWED_HOSTS adds (e.g. "presentation").

export function isAllowedEngineHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "127.0.0.1" || host === "localhost") return true;
  const extra = (process.env.AGENT_ENGINE_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return extra.includes(host);
}
