// The import step, as the API routes use it: read a website, keep the draft, save the confirmed profile, or skip.

import { fetchBranding, type FetchBrandingOptions } from "./firecrawlClient";
import { normalizeBranding, sanitizeDraft } from "./normalize";
import { loadProfile, loadState, newProfileId, readCache, saveProfile, saveState, writeCache } from "./store";
import { BrandImportError, ERROR_MESSAGES, type BrandImportState, type BrandProfile, type ImportResult, type PublicBrandImportState } from "./types";
import { normalizeUrl } from "./url";

const now = () => new Date().toISOString();

export function publicState(state: BrandImportState | null): PublicBrandImportState | null {
  if (!state) return null;
  const { raw: _raw, ...rest } = state;
  return rest;
}

export const getBrandImportState = (sessionId: string) => loadState(sessionId);

/**
 * Read the brand of `url` for this session. A response for the same domain that is less than seven days old
 * is reused, so trying the onboarding again costs no credits. `force` reads the site again.
 */
export async function importBrand(sessionId: string, url: unknown, opts: { force?: boolean } & FetchBrandingOptions = {}): Promise<ImportResult> {
  try {
    const target = normalizeUrl(url);
    const cached = opts.force ? null : await readCache(target.domain);
    // a cached scrape belongs to a domain; the draft still names the address that was typed
    const raw = cached ? { ...cached.raw, requestedUrl: target.url } : await fetchBranding(target.url, { ...opts, fresh: opts.force });
    // fixtures are free and must not shadow a real read later, so only real answers are kept
    if (!cached && !raw.mock) await writeCache(target.domain, raw);

    const previous = await loadState(sessionId);
    const state: BrandImportState = {
      session_id: sessionId,
      status: "draft",
      source_url: target.url,
      from_cache: !!cached,
      cached_at: cached?.fetched_at ?? null,
      draft: normalizeBranding(raw),
      brand: null,
      raw,
      // a re-import after saving keeps pointing at the same profile; the next save writes its next version
      profile_id: previous?.profile_id ?? null,
      profile_version: previous?.profile_version ?? null,
      updated_at: now(),
    };
    await saveState(state);
    return { ok: true, state };
  } catch (err) {
    const code = err instanceof BrandImportError ? err.code : "UNKNOWN";
    // the code and Firecrawl's status only: never the key, never the response body
    console.error(`[brand-import] ${code}${err instanceof BrandImportError && err.status ? ` (HTTP ${err.status})` : ""}`);
    return { ok: false, error: { code, message: ERROR_MESSAGES[code] } };
  }
}

/** "Looks right, save": the edited values become the brand profile. The import itself stays as it came. */
export async function saveBrandProfile(sessionId: string, edited: unknown): Promise<{ state: BrandImportState; profile: BrandProfile } | null> {
  const state = await loadState(sessionId);
  if (!state?.draft || !state.raw) return null;
  const brand = sanitizeDraft(edited ?? state.brand ?? state.draft, state.draft);
  const existing = state.profile_id ? await loadProfile(state.profile_id) : null;
  const profile: BrandProfile = {
    id: existing?.id ?? newProfileId(),
    session_id: sessionId,
    version: existing ? existing.version + 1 : 1,
    source: "firecrawl_import",
    created_at: existing?.created_at ?? now(),
    updated_at: now(),
    brand,
    import: { draft: state.draft, raw: state.raw },
  };
  await saveProfile(profile);
  Object.assign(state, { status: "saved", brand, profile_id: profile.id, profile_version: profile.version });
  await saveState(state);
  return { state, profile };
}

/** "Skip and set up manually": remember the decision so the step does not come back on reload. */
export async function skipBrandImport(sessionId: string): Promise<BrandImportState> {
  const previous = await loadState(sessionId);
  // a re-import that is dropped must not lose a profile that was saved before: go back to it
  const profile = previous?.profile_id ? await loadProfile(previous.profile_id) : null;
  const state: BrandImportState =
    previous && profile
      ? { ...previous, status: "saved", source_url: profile.brand.meta.sourceUrl, draft: profile.import.draft, brand: profile.brand, raw: profile.import.raw, profile_version: profile.version }
      : previous
        ? { ...previous, status: "skipped", brand: null, profile_id: null, profile_version: null }
        : { session_id: sessionId, status: "skipped", source_url: null, from_cache: false, cached_at: null, draft: null, brand: null, raw: null, profile_id: null, profile_version: null, updated_at: now() };
  await saveState(state);
  return state;
}
