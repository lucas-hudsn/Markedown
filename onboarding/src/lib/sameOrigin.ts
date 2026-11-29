import { bad } from "./http";

/**
 * True when the request comes from a page served by this same app (the browser says so with Origin or Sec-Fetch-Site).
 * Requests that say nothing (curl, scripts, other sites' servers) are not accepted.
 */
export function isSameOrigin(req: Request): boolean {
  const host = (req.headers.get("host") ?? new URL(req.url).host).toLowerCase();
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      return new URL(origin).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }
  return req.headers.get("sec-fetch-site") === "same-origin";
}

/** null when the request may go on, otherwise the 403 answer. */
export function refuseForeign(req: Request): Response | null {
  return isSameOrigin(req) ? null : bad("This request is only accepted from this app's own pages.", 403);
}
