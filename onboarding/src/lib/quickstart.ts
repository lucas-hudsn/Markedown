// Pure, client- and server-safe helpers for Welcome Text/URL Quick-Start input normalization,
// unsafe URL scheme rejection, and curated 1-click example presets. Keep zero Node/server imports
// so client components can import directly without pulling server modules into browser bundles.

export interface QuickStartPreset {
  readonly id: string;
  readonly label: string;
  readonly companyName: string;
  readonly website?: string;
}

export type QuickStartResult =
  | {
      companyName: string;
      website: string | undefined;
      error: null;
    }
  | {
      companyName: "";
      website: undefined;
      error: string;
    };

export const QUICKSTART_PRESETS: readonly QuickStartPreset[] = [
  {
    id: "telli",
    label: "telli.com",
    companyName: "telli",
    website: "https://telli.com",
  },
  {
    id: "mustermann",
    label: "Mustermann Präzisionstechnik",
    companyName: "Mustermann Präzisionstechnik",
  },
  {
    id: "nordic-wind-robotics",
    label: "Nordic Wind Robotics",
    companyName: "Nordic Wind Robotics",
    website: "https://nordicwindrobotics.com",
  },
] as const;

const UNSAFE_SCHEME_RE =
  /^(javascript|data|file|vbscript|blob|about|mailto|tel|sms|ftp|ftps|ws|wss|view-source):/i;
const ANY_HIERARCHICAL_SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
const HTTP_SCHEME_RE = /^https?:\/\//i;
const MALFORMED_HTTP_SCHEME_RE = /^https?:(?!\/\/)/i;
const NON_HTTP_COLON_SCHEME_RE = /^[a-z][a-z0-9+-]*:/i;
const VALID_DOMAIN_HOST_RE = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+([a-z]{2,24}|xn--[a-z0-9-]+)$/i;
const PRIVATE_HOST_RE = /^(localhost|.*\.(local|internal|localhost))$/i;

const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "co.nz",
  "co.jp",
  "ne.jp",
  "or.jp",
  "com.br",
  "com.mx",
  "com.ar",
  "co.za",
  "co.in",
  "co.kr",
  "co.il",
  "co.de",
  "com.de",
  "com.sg",
  "com.hk",
  "com.tw",
  "com.cn",
  "com.tr",
]);

const HOSTED_PLATFORM_SUFFIXES = new Set([
  "github.io",
  "vercel.app",
  "netlify.app",
  "webflow.io",
  "framer.website",
  "framer.ai",
  "myshopify.com",
  "pages.dev",
  "herokuapp.com",
  "squarespace.com",
  "wixsite.com",
]);

function stripControlChars(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]+/g, "");
}

function fail(error: string): QuickStartResult {
  return { companyName: "", website: undefined, error };
}

/**
 * Detects unsafe or non-web URI schemes (including whitespace/control-character obfuscated variants
 * such as `java\tscript:alert(1)` or `data:text/html,...`).
 */
export function hasUnsafeUrlScheme(raw: string | undefined): boolean {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return false;
  const compact = stripControlChars(trimmed);
  if (UNSAFE_SCHEME_RE.test(compact)) return true;
  if (ANY_HIERARCHICAL_SCHEME_RE.test(compact) && !HTTP_SCHEME_RE.test(compact)) return true;
  return false;
}

type WebsiteValidation =
  | { ok: true; url: string; parsed: URL }
  | { ok: false; error: string };

function validateAndNormalizeWebsite(raw: string): WebsiteValidation {
  const trimmed = raw.trim();
  const compact = stripControlChars(trimmed);

  if (hasUnsafeUrlScheme(compact)) {
    return {
      ok: false,
      error: "Only http:// and https:// website addresses are allowed.",
    };
  }
  if (/^:\/\//.test(compact) || MALFORMED_HTTP_SCHEME_RE.test(compact)) {
    return {
      ok: false,
      error: "That does not look like a valid website URL. Try something like https://example.com.",
    };
  }
  if (NON_HTTP_COLON_SCHEME_RE.test(compact) && !HTTP_SCHEME_RE.test(compact)) {
    return {
      ok: false,
      error: "Only http:// and https:// website addresses are allowed.",
    };
  }
  if (/\s/.test(trimmed)) {
    return {
      ok: false,
      error: "Website URLs cannot contain spaces. Try something like https://example.com.",
    };
  }
  if (/^[^/?#]*@/.test(trimmed.replace(HTTP_SCHEME_RE, ""))) {
    return {
      ok: false,
      error: "Enter a website URL, not an email address.",
    };
  }

  const candidate = HTTP_SCHEME_RE.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      ok: false,
      error: "That does not look like a valid website URL. Try something like https://example.com.",
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      error: "Only http:// and https:// website addresses are allowed.",
    };
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: "Website URLs cannot include embedded credentials.",
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || PRIVATE_HOST_RE.test(host) || !VALID_DOMAIN_HOST_RE.test(host)) {
    return {
      ok: false,
      error: "Enter a public website address such as https://telli.com or telli.com.",
    };
  }

  const pathname = parsed.pathname.replace(/\/+$/, "");
  const pathPart = pathname || (parsed.search || parsed.hash ? "/" : "");
  const url = `${parsed.origin}${pathPart}${parsed.search}${parsed.hash}`;
  return { ok: true, url, parsed };
}

function looksLikeUrlOrDomainInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const compact = stripControlChars(trimmed);
  if (hasUnsafeUrlScheme(compact)) return true;
  if (HTTP_SCHEME_RE.test(compact) || MALFORMED_HTTP_SCHEME_RE.test(compact) || /^:\/\//.test(compact)) {
    return true;
  }
  if (/\s/.test(trimmed)) return false;
  if (/^www\./i.test(trimmed)) return true;

  // Bare domain (with optional port/path/query/hash) such as "telli.com" or "stripe.com/pricing".
  const authority = trimmed.split(/[/?#]/, 1)[0] ?? "";
  if (!authority || authority.includes("@")) return false;
  const hostOnly = authority.replace(/:\d+$/, "");
  return VALID_DOMAIN_HOST_RE.test(hostOnly);
}

function deriveCompanyNameFromUrl(parsed: URL): string {
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const parts = host.split(".").filter(Boolean);
  if (parts.length === 0) return host;
  if (parts.length === 1) return parts[0].replace(/[-_]+/g, " ").trim();

  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  const isCompoundSuffix =
    parts.length >= 3 &&
    (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo) || HOSTED_PLATFORM_SUFFIXES.has(lastTwo));

  const label = isCompoundSuffix ? parts[parts.length - 3] : parts[parts.length - 2];
  return label.replace(/[-_]+/g, " ").trim() || parts[0];
}

function cleanCompanyName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/**
 * Normalizes and validates Welcome Quick-Start inputs before any session or `/api/company` call.
 *
 * Supports:
 * - Company name + bare domain or full URL (`"Nordic Wind Robotics"`, `"nordicwindrobotics.com"`)
 * - Direct URL or bare domain pasted in either field (`"https://www.telli.com/about"` or `"telli.com"`)
 * - Company name only (`"Mustermann Präzisionstechnik"`)
 * - Friendly rejection of unsafe schemes (`javascript:`, `data:`, `file:`, `vbscript:`), malformed URLs,
 *   and blank inputs.
 */
export function normalizeQuickStartInput(rawName: string, rawWebsite?: string): QuickStartResult {
  const nameTrimmed = (rawName ?? "").trim();
  const websiteTrimmed = (rawWebsite ?? "").trim();

  if (!nameTrimmed && !websiteTrimmed) {
    return fail("Enter a company name or website URL to get started.");
  }

  // Always check explicit website input when provided.
  let normalizedWebsite: WebsiteValidation | null = null;
  if (websiteTrimmed) {
    normalizedWebsite = validateAndNormalizeWebsite(websiteTrimmed);
    if (!normalizedWebsite.ok) {
      return fail(normalizedWebsite.error);
    }
  }

  // User entered only a website URL in the website field.
  if (!nameTrimmed && normalizedWebsite?.ok) {
    return {
      companyName: deriveCompanyNameFromUrl(normalizedWebsite.parsed),
      website: normalizedWebsite.url,
      error: null,
    };
  }

  // Check if the company-name field itself contains a URL, bare domain, or unsafe scheme.
  if (looksLikeUrlOrDomainInput(nameTrimmed)) {
    const parsedFromName = validateAndNormalizeWebsite(nameTrimmed);
    if (!parsedFromName.ok) {
      return fail(parsedFromName.error);
    }
    return {
      companyName: deriveCompanyNameFromUrl(parsedFromName.parsed),
      website: normalizedWebsite?.ok ? normalizedWebsite.url : parsedFromName.url,
      error: null,
    };
  }

  return {
    companyName: cleanCompanyName(nameTrimmed),
    website: normalizedWebsite?.ok ? normalizedWebsite.url : undefined,
    error: null,
  };
}
