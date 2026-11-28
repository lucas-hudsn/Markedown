// Types for the brand import experiment (Firecrawl `branding` scrape format).
// Everything Firecrawl sends is untrusted and optional: the raw types are loose on purpose,
// and normalize.ts checks every value at run time before it reaches a BrandDraft.

/** `data.branding` of POST /v2/scrape. Field names follow the SDK's BrandingProfile (checked 28 Nov 2026). */
export type FirecrawlBranding = {
  colorScheme?: string;
  brandName?: string;
  logo?: string | null;
  /** The SDK says objects with `family`; the task text said strings. Both are read. */
  fonts?: unknown[];
  colors?: Record<string, unknown>;
  typography?: {
    fontFamilies?: Record<string, unknown>;
    fontStacks?: Record<string, unknown>;
    fontSizes?: Record<string, unknown>;
    fontWeights?: Record<string, unknown>;
    lineHeights?: Record<string, unknown>;
    [key: string]: unknown;
  };
  spacing?: Record<string, unknown>;
  components?: Record<string, unknown>;
  icons?: Record<string, unknown>;
  images?: Record<string, unknown>;
  animations?: Record<string, unknown>;
  layout?: Record<string, unknown>;
  tone?: Record<string, unknown>;
  personality?: Record<string, unknown>;
  /** Not in the docs or the SDK type, but in real answers: { buttons, colors, overall }, each 0..1. */
  confidence?: Record<string, unknown>;
  /** Also only in real answers: { framework: "tailwind", componentLibrary }. Kept in the raw payload, not used. */
  designSystem?: Record<string, unknown>;
  [key: string]: unknown;
};

/** What fetchBranding returns: the parts of one scrape response this feature keeps, as they came. */
export type RawBranding = {
  requestedUrl: string;
  fetchedAt: string;
  /** true when the data came from fixtures/branding, not from the API */
  mock: boolean;
  fixture?: string;
  branding: FirecrawlBranding;
  /** Firecrawl hosts the screenshot; its docs say the URL expires after 24 hours. */
  screenshot: string | null;
  metadata: Record<string, unknown>;
  /** first 20 000 characters of the page's markdown */
  markdown: string | null;
  warning: string | null;
};

export type BrandImportErrorCode =
  | "INVALID_URL"
  | "SITE_BLOCKED"
  | "TIMEOUT"
  | "NO_CREDITS"
  | "RATE_LIMITED"
  | "NOT_CONFIGURED" // no key, or the key was refused (401). Not in the task's list; added so the message can say what to do.
  | "UNKNOWN";

export class BrandImportError extends Error {
  code: BrandImportErrorCode;
  /** HTTP status Firecrawl answered with, when there was an answer */
  status?: number;
  constructor(code: BrandImportErrorCode, detail?: string, status?: number) {
    super(detail ?? code);
    this.name = "BrandImportError";
    this.code = code;
    this.status = status;
  }
}

/** One clear sentence per error, shown to the user as is. */
export const ERROR_MESSAGES: Record<BrandImportErrorCode, string> = {
  INVALID_URL: "That doesn't look like a public website address. Try something like example.com.",
  SITE_BLOCKED: "This website doesn't allow automated reading, so we couldn't import it. You can set the brand up manually.",
  TIMEOUT: "The website took too long to answer. Try again in a moment, or set the brand up manually.",
  NO_CREDITS: "The Firecrawl account is out of credits. Top it up, or switch on sample data with FIRECRAWL_MOCK=true.",
  RATE_LIMITED: "Too many imports at once. Wait a minute and try again.",
  NOT_CONFIGURED: "No working Firecrawl key is set. Add FIRECRAWL_API_KEY to onboarding/.env.local and restart, or use sample data with FIRECRAWL_MOCK=true.",
  UNKNOWN: "The import failed and we couldn't tell why. Try again, or set the brand up manually.",
};

export type ContrastWarning = {
  pair: "text-on-background" | "button-text-on-primary";
  label: string;
  foreground: string;
  background: string;
  ratio: number; // rounded to two decimals
  required: 4.5;
};

export type LogoSource = "logo" | "images.logo" | "favicon" | "ogImage" | "upload" | null;

/** Our own brand tokens. null means "not detected": the review screen shows an empty field for it. */
export type BrandDraft = {
  colorScheme: "light" | "dark" | null;
  colors: {
    primary: string | null;
    secondary: string | null;
    accent: string | null;
    background: string | null;
    surface: string | null;
    text: string | null;
    textMuted: string | null;
    /** text colour on the primary button; needed for the contrast check */
    onPrimary: string | null;
    semantic: { success: string | null; warning: string | null; error: string | null; link: string | null };
  };
  typography: {
    headingFont: string | null;
    bodyFont: string | null;
    monoFont: string | null;
    /** true when no heading font was found and the body font stands in */
    headingFromBody: boolean;
    /** px, e.g. { h1: 48, body: 16 } */
    scale: Record<string, number>;
    weights: { light: number | null; regular: number | null; medium: number | null; bold: number | null };
  };
  spacing: { baseUnit: number | null; radius: number | null };
  assets: {
    logoUrl: string | null;
    logoSource: LogoSource;
    faviconUrl: string | null;
    ogImageUrl: string | null;
    screenshotUrl: string | null;
  };
  voice: { tone: string | null; energy: string | null; audience: string | null };
  warnings: ContrastWarning[];
  meta: {
    sourceUrl: string;
    extractedAt: string;
    provider: "firecrawl";
    brandName: string | null;
    mock: boolean;
    /** Firecrawl's own scores (0..1), when the answer carries them. Missing on drafts stored before 28 Nov 2026. */
    providerConfidence?: { overall: number | null; colors: number | null; buttons: number | null } | null;
    /** 0..1 per section: the share of that section's fields that were detected (our own count, not Firecrawl's score). */
    confidence: { colors: number; typography: number; spacing: number; assets: number; voice: number };
  };
};

/** Where one onboarding session stands with the import step. */
export type BrandImportState = {
  session_id: string;
  status: "draft" | "saved" | "skipped";
  source_url: string | null;
  from_cache: boolean;
  cached_at: string | null;
  /** as imported and normalised; user edits never change it */
  draft: BrandDraft | null;
  /** final values after "Looks right, save" */
  brand: BrandDraft | null;
  raw: RawBranding | null;
  profile_id: string | null;
  profile_version: number | null;
  updated_at: string;
};

/** The state as the browser gets it: without the raw payload. */
export type PublicBrandImportState = Omit<BrandImportState, "raw">;

export type BrandProfile = {
  id: string;
  session_id: string;
  version: number;
  source: "firecrawl_import";
  created_at: string;
  updated_at: string;
  /** final values: what the user confirmed, edits included */
  brand: BrandDraft;
  /** the import as it came, kept apart for debugging */
  import: { draft: BrandDraft; raw: RawBranding };
};

export type ImportResult =
  | { ok: true; state: BrandImportState }
  | { ok: false; error: { code: BrandImportErrorCode; message: string } };
