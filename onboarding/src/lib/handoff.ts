// Pure, client- and server-safe helpers for cross-track handoff URLs (Platform & Creation Studio)
// and canonical DESIGN.md export filenames. Keep zero Node/server imports so client components can
// import directly without pulling taxonomy JSON or server config into browser bundles.

import type { Session } from "./types";

export const DEFAULT_PLATFORM_ORIGIN = "http://localhost:3200";
export const DEFAULT_STUDIO_ORIGIN = "http://localhost:8000";

/**
 * Canonical brand_id slug matching `slug()` in `src/lib/taxonomy.ts` and `buildMasterBrand()` in
 * `src/lib/master-brand.ts`.
 */
export function slugifyBrandId(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/**
 * Resolves the canonical `brand_id` for a session, matching `buildMasterBrand(session).brand_id`.
 */
export function resolveBrandId(session: Pick<Session, "company">): string {
  const raw = session.company?.name ?? "unnamed";
  return slugifyBrandId(raw) || "unnamed";
}

/**
 * Sanitizes an origin string so only explicit `http:` / `https:` origins without credentials or
 * stray path/query/hash segments are emitted. Falls back cleanly on unsafe or malformed schemes
 * such as `javascript:`, `data:`, `file:`, or `ftp:`.
 */
export function sanitizeOrigin(origin: string | undefined, fallback: string): string {
  const trimmed = origin?.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return fallback;
    if (!parsed.hostname || parsed.username || parsed.password || parsed.origin === "null") {
      return fallback;
    }
    return parsed.origin;
  } catch {
    return fallback;
  }
}

function readPublicEnv(key: "NEXT_PUBLIC_PLATFORM_URL" | "NEXT_PUBLIC_STUDIO_URL"): string | undefined {
  if (typeof process === "undefined" || !process.env) return undefined;
  return process.env[key];
}

/**
 * Builds the Brand Platform handoff URL (`<origin>/brand-kit?brand=<brand_id>`).
 */
export function buildPlatformHandoffUrl(session: Pick<Session, "company">, platformOrigin?: string): string {
  const origin = sanitizeOrigin(
    platformOrigin ?? readPublicEnv("NEXT_PUBLIC_PLATFORM_URL"),
    DEFAULT_PLATFORM_ORIGIN,
  );
  const brandId = resolveBrandId(session);
  return `${origin}/brand-kit?brand=${encodeURIComponent(brandId)}`;
}

/**
 * Builds the Creation Studio handoff URL (`<origin>/?brand=<brand_id>`).
 */
export function buildStudioHandoffUrl(session: Pick<Session, "company">, studioOrigin?: string): string {
  const origin = sanitizeOrigin(
    studioOrigin ?? readPublicEnv("NEXT_PUBLIC_STUDIO_URL"),
    DEFAULT_STUDIO_ORIGIN,
  );
  const brandId = resolveBrandId(session);
  return `${origin}/?brand=${encodeURIComponent(brandId)}`;
}

/**
 * Returns a filesystem-safe `<brand_id>-DESIGN.md` export filename.
 */
export function resolveDesignMdFilename(session: Pick<Session, "company">): string {
  const safeBase = resolveBrandId(session).replace(/^-+|-+$/g, "") || "unnamed";
  return `${safeBase}-DESIGN.md`;
}
