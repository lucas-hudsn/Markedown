// What the owner types into the one field of card 2 ("Your files and pages"), turned into rows of a list.
// Pure code, used by the page and by the server: no browser, no network, no model. A row has a kind:
// "page" is a public web page the headless browser can open; "instagram" is a public profile, read through
// Apify (src/lib/social). Whether a profile can be read on this server (a key, or a recording) is the page's
// business: it passes `blocked` with the reason when it cannot.

export type SourceKind = "page" | "instagram";

export type ParsedSource =
  | { ok: true; kind: SourceKind; input: string; url: string; key: string; label: string; handle?: string }
  | { ok: false; input: string; reason: string };

/**
 * new: in the list, not asked for yet · waiting: part of the running click, not started · reading: being read now
 * read: read in this click · have: was read before · failed: could not be read (reason says why)
 * blocked: listed but cannot be read by this app (behind a login, a file, an Instagram profile without an Apify key)
 */
export type RowState = "new" | "waiting" | "reading" | "read" | "have" | "failed" | "blocked";
export type RowOrigin = "typed" | "website" | "research" | "discovered";

export type SourceRow = {
  id: string; // the key: one row per address
  kind: SourceKind;
  url: string;
  label: string; // the address as shown: no scheme, no "www."
  state: RowState;
  reason?: string; // failed or blocked: why, in plain words
  note?: string; // where the row comes from, when the owner did not type it
  origin: RowOrigin;
};

/** What the server says about one address of a "read these pages" request. */
export type PageOutcome = { input: string; state: "read" | "have" | "failed"; url?: string; name?: string; reason?: string };

export const MAX_ROWS = 20;

// ------------------------------------------------------------------------------- one address

const TRACKING = /^(utm_|mc_|gclid$|fbclid$|ref$)/i;
const HANDLE = /^[A-Za-z0-9._]{1,30}$/;
// first path segments of instagram.com that are not a profile
const NOT_A_PROFILE = new Set(["p", "reel", "reels", "explore", "accounts", "stories", "tv", "direct", "about", "developer", "legal", "web", "directory", "challenge", "emails", "press", "privacy", "terms", "share", "_n", "_u"]);
// A fragment that is a route: brand portals such as Frontify ("…/brand-guidelines#/basics/colors") and docsify sites
// have one page per fragment. A plain anchor ("#logo") is a place on the same page and is dropped.
const ROUTE_FRAGMENT = /^#[/!]/;
const routeOf = (u: URL) => (ROUTE_FRAGMENT.test(u.hash) ? u.hash : "");

/** One key per source: no scheme, no "www.", no trailing slash, no anchor (a route fragment stays), no tracking parameters, lower case. */
export function sourceKey(input: string): string {
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return input.trim().toLowerCase();
  }
  const handle = instagramHandle(u);
  if (handle) return `instagram:${handle.toLowerCase()}`;
  const query = [...u.searchParams].filter(([k]) => !TRACKING.test(k)).map(([k, v]) => `${k}=${v}`).sort().join("&");
  return (u.hostname.replace(/^www\./i, "") + u.pathname.replace(/\/+$/, "") + (query ? `?${query}` : "") + routeOf(u)).toLowerCase();
}

/**
 * "instagram.com/zalando/" → "zalando". A post, a reel, a share link or the login page is not a profile.
 * "instagram.com/_u/zalando" is Instagram's deep link to a profile (common in website footers): the name follows "_u".
 */
function instagramHandle(u: URL): string | null {
  if (!/^(www\.)?(instagram\.com|instagr\.am)$/i.test(u.hostname)) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  const name = (parts[0]?.toLowerCase() === "_u" ? parts[1] : parts[0]) ?? "";
  return HANDLE.test(name) && !NOT_A_PROFILE.has(name.toLowerCase()) ? name : null;
}

const isPrivateHost = (host: string) =>
  host === "localhost" ||
  /\.(local|internal|localhost)$/.test(host) ||
  /^(127\.|10\.|192\.168\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host) ||
  /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
  host.includes(":");

/** One typed or pasted piece: a web address (https:// is added), an Instagram profile, or the reason it is neither. */
export function parseSource(raw: string): ParsedSource {
  // what a paste from a document or a chat carries around an address
  const input = raw.trim().replace(/^[<("'“‘[]+/, "").replace(/[>)"'”’\].,;:!?]+$/, "");
  if (!input) return { ok: false, input: raw.trim(), reason: "Nothing to read." };

  if (input.startsWith("@")) {
    const handle = input.slice(1);
    if (!HANDLE.test(handle)) return { ok: false, input, reason: "Not an Instagram handle: letters, digits, dots and underscores only." };
    return instagram(input, handle);
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? !/^https?:\/\//i.test(input) : /^(mailto|tel|sms|ftp|file|data|javascript):/i.test(input))
    return { ok: false, input, reason: "Only http and https addresses can be read." };
  if (/^[^/?#]*@/.test(input.replace(/^https?:\/\//i, ""))) return { ok: false, input, reason: "That is an email address, not a web page." };

  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return { ok: false, input, reason: "Not a web address." };
  }
  const host = u.hostname.toLowerCase();
  if (isPrivateHost(host)) return { ok: false, input, reason: "Only public pages can be read, not an address inside your network." };
  // a name with a dot and an ending of letters: "telli" or "brand portal" is not an address
  if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+([a-z]{2,}|xn--[a-z0-9-]+)$/.test(host)) return { ok: false, input, reason: "Not a web address." };

  const handle = instagramHandle(u);
  if (handle) return instagram(input, handle);

  if (!routeOf(u)) u.hash = "";
  const url = u.toString();
  return { ok: true, kind: "page", input, url, key: sourceKey(url), label: labelOf(url) };
}

function instagram(input: string, handle: string): ParsedSource {
  return { ok: true, kind: "instagram", input, url: `https://www.instagram.com/${handle}/`, key: `instagram:${handle.toLowerCase()}`, label: `@${handle}`, handle };
}

/** The address as a person reads it: "brand.telli.com/colors". */
export function labelOf(url: string): string {
  try {
    const u = new URL(url);
    let path = u.pathname.replace(/\/+$/, "");
    try {
      path = decodeURIComponent(path);
    } catch {
      /* keep the raw path */
    }
    return u.hostname.replace(/^www\./i, "") + path + u.search + routeOf(u);
  } catch {
    return url;
  }
}

// ------------------------------------------------------------------------------- a paste

/** Cuts typed or pasted text into pieces: at spaces, line breaks, commas and semicolons. Bullets and dashes drop out. */
export function splitSourceInput(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter((t) => /[\p{L}\p{N}]/u.test(t));
}

export function parseSourceInput(text: string): ParsedSource[] {
  return splitSourceInput(text).map(parseSource);
}

// ------------------------------------------------------------------------------- the list

/** Keys of the pages a session already holds. A front page that forwarded to "/en" counts as read under its bare address too. */
export function readKeys(files: { url?: string }[]): Set<string> {
  const keys = new Set<string>();
  for (const f of files) {
    if (!f.url) continue;
    keys.add(sourceKey(f.url));
    try {
      const u = new URL(f.url);
      if (/^\/([a-z]{2}([-_][a-z]{2})?)?\/?$/i.test(u.pathname) && !routeOf(u)) keys.add(u.hostname.replace(/^www\./i, "").toLowerCase());
    } catch {
      /* not an address: nothing more to add */
    }
  }
  return keys;
}

export type Incoming = { source: ParsedSource; origin: RowOrigin; note?: string; blocked?: string };

export type AddResult = {
  rows: SourceRow[];
  added: SourceRow[];
  duplicates: string[]; // labels already in the list
  alreadyRead: string[]; // labels the session has read before
  invalid: { input: string; reason: string }[];
  overflow: number; // left out because the list is full
};

/**
 * Adds parsed pieces to the list. One row per address: a second copy is reported, not added. An address the
 * session already read becomes a row that says so when the owner typed it, and is left out when the app
 * proposed it. `canRead`: the kinds this build can read; any other kind is listed as a row that cannot be read.
 */
export function addRows(
  rows: SourceRow[],
  incoming: Incoming[],
  read: Set<string>,
  opts: { canRead?: SourceKind[]; max?: number } = {},
): AddResult {
  const canRead = opts.canRead ?? ["page"];
  const max = opts.max ?? MAX_ROWS;
  const out: AddResult = { rows: [...rows], added: [], duplicates: [], alreadyRead: [], invalid: [], overflow: 0 };
  const waiting = () => out.rows.filter((r) => r.state === "new" || r.state === "waiting" || r.state === "reading" || r.state === "failed").length;
  for (const { source, origin, note, blocked } of incoming) {
    if (!source.ok) {
      out.invalid.push({ input: source.input, reason: source.reason });
      continue;
    }
    if (out.rows.some((r) => r.id === source.key)) {
      if (!out.duplicates.includes(source.label)) out.duplicates.push(source.label);
      continue;
    }
    const base = { id: source.key, kind: source.kind, url: source.url, label: source.label, origin, note };
    let row: SourceRow;
    if (read.has(source.key)) {
      out.alreadyRead.push(source.label);
      if (origin !== "typed") continue;
      row = { ...base, state: "have" };
    } else if (blocked) row = { ...base, state: "blocked", reason: blocked };
    else if (!canRead.includes(source.kind)) row = { ...base, state: "blocked", reason: CANNOT_READ_YET[source.kind] };
    else if (waiting() >= max) {
      out.overflow++;
      continue;
    } else row = { ...base, state: "new" };
    out.rows.push(row);
    out.added.push(row);
  }
  return out;
}

const CANNOT_READ_YET: Record<SourceKind, string> = {
  page: "Web pages cannot be read in this build.",
  instagram: "Instagram profiles cannot be read yet. Add a page of your website instead.",
};

/** What the field says after an add, in one or two short sentences. Also read out by a screen reader. */
export function addSummary(r: Pick<AddResult, "added" | "duplicates" | "alreadyRead" | "invalid" | "overflow">, max = MAX_ROWS): string {
  const parts: string[] = [];
  const listed = r.added.filter((x) => x.state !== "have");
  if (listed.length) parts.push(listed.length === 1 ? `Added ${listed[0].label}.` : `Added ${listed.length} addresses.`);
  if (r.duplicates.length) parts.push(r.duplicates.length === 1 ? `${r.duplicates[0]} is already in the list.` : `${r.duplicates.length} were already in the list.`);
  if (r.alreadyRead.length) parts.push(r.alreadyRead.length === 1 ? `${r.alreadyRead[0]} was already read.` : `${r.alreadyRead.length} were already read.`);
  for (const bad of r.invalid.slice(0, 2)) parts.push(`“${bad.input.slice(0, 40)}”: ${bad.reason}`);
  if (r.invalid.length > 2) parts.push(`${r.invalid.length - 2} more pieces are not web addresses.`);
  if (r.overflow) parts.push(`The list takes ${max} at a time: read these first, then add the other ${r.overflow}.`);
  return parts.join(" ");
}

// ------------------------------------------------------------------------------- when a page was not read

const SIGN_IN = /(^|[/.\-_])(login|log-in|signin|sign-in|sso|auth|oauth2?|saml2?|adfs|idp|authorize|anmelden|anmeldung)([/.\-_?]|$)/i;

/**
 * True when a page that was asked for ended on a sign-in page. Such a page shows the login screen's colours and
 * typeface, not the brand's (seen: a settings page that forwarded to github.com/login was measured as the brand).
 * An address that itself is a sign-in page is left alone: the owner asked for exactly that.
 */
export function looksLikeSignIn(asked: string, final: string): boolean {
  const where = (s: string) => {
    try {
      const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
      return u.hostname + u.pathname;
    } catch {
      return s;
    }
  };
  return SIGN_IN.test(where(final)) && !SIGN_IN.test(where(asked));
}

export const BEHIND_LOGIN = "That page is behind a login. Export it as a PDF and drop it in.";

/** A browser's error turned into a sentence the owner can act on. Messages that are already plain pass through. */
export function pageFailure(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err ?? "");
  const code = /net::(ERR_[A-Z_]+)/.exec(message)?.[1] ?? "";
  if (code === "ERR_NAME_NOT_RESOLVED") return "No website answers at that address. Check the spelling.";
  if (/^ERR_(CONNECTION_|TIMED_OUT|ADDRESS_UNREACHABLE|EMPTY_RESPONSE|INTERNET_DISCONNECTED|NETWORK_)/.test(code)) return "The site did not answer. Try again in a minute.";
  if (/^ERR_(CERT_|SSL_)/.test(code)) return "The site's security certificate was refused, so the page was not opened.";
  if (code === "ERR_TOO_MANY_REDIRECTS") return "The address forwards in a circle.";
  if (code) return `The page did not load (${code.replace(/^ERR_/, "").toLowerCase().replace(/_/g, " ")}).`;
  return message.trim() || "The page could not be read.";
}
