// Card 2, the one field for web pages: what a typed or pasted piece of text becomes. Normalising an address,
// cutting up a paste, one row per address, telling an Instagram profile from a page, and the sentence a failed
// page gets. Pure code: no browser, no network, no model.

import assert from "node:assert/strict";
import { test } from "node:test";
import { isSetOfCompany } from "@/lib/example-match";
import { addRows, addSummary, BEHIND_LOGIN, looksLikeSignIn, MAX_ROWS, pageFailure, parseSource, parseSourceInput, readKeys, sourceKey, splitSourceInput, type Incoming, type SourceRow } from "@/lib/source-input";

const ok = (input: string) => {
  const p = parseSource(input);
  assert.ok(p.ok, `${input} should be an address, got: ${p.ok ? "" : p.reason}`);
  return p;
};
const typed = (text: string): Incoming[] => parseSourceInput(text).map((source) => ({ source, origin: "typed" as const }));
const none = new Set<string>();

// ------------------------------------------------------------------------------- one address

test("an address without a scheme gets https://, and keeps its path and query", () => {
  assert.deepEqual(ok("telli.com"), { ok: true, kind: "page", input: "telli.com", url: "https://telli.com/", key: "telli.com", label: "telli.com" });
  assert.equal(ok("brand.telli.com/colors").url, "https://brand.telli.com/colors");
  assert.equal(ok("www.Example.com/Brand/?lang=de#logo").url, "https://www.example.com/Brand/?lang=de");
  assert.equal(ok("www.Example.com/Brand/?lang=de#logo").label, "example.com/Brand?lang=de");
  // a typed scheme is kept: some sites only answer on http
  assert.equal(ok("http://example.com/a").url, "http://example.com/a");
});

test("what a paste carries around an address is dropped: brackets, quotes, the full stop of a sentence", () => {
  assert.equal(ok("<https://example.com/brand>").url, "https://example.com/brand");
  assert.equal(ok("“example.com/brand”.").url, "https://example.com/brand");
  assert.equal(ok("(example.com/press),").url, "https://example.com/press");
});

test("the key is the same for every spelling of one page", () => {
  const spellings = ["https://www.telli.com/", "http://telli.com", "telli.com/", "TELLI.com", "https://telli.com/#top", "https://telli.com/?utm_source=x&fbclid=1"];
  assert.deepEqual([...new Set(spellings.map(sourceKey))], ["telli.com"]);
  assert.equal(sourceKey("https://example.com/a?b=2&a=1"), sourceKey("example.com/a/?a=1&b=2"));
  assert.notEqual(sourceKey("example.com/a"), sourceKey("example.com/b"));
});

test("what is not a public web address says why", () => {
  const reason = (input: string) => {
    const p = parseSource(input);
    assert.equal(p.ok, false, `${input} should be refused`);
    return p.ok ? "" : p.reason;
  };
  assert.equal(reason("telli"), "Not a web address.");
  assert.equal(reason("brand portal"), "Not a web address.");
  assert.equal(reason("hello@example.com"), "That is an email address, not a web page.");
  assert.equal(reason("mailto:hello@example.com"), "Only http and https addresses can be read.");
  assert.equal(reason("ftp://example.com/guide.pdf"), "Only http and https addresses can be read.");
  assert.match(reason("localhost:3111"), /inside your network/);
  assert.match(reason("http://192.168.1.20/brand"), /inside your network/);
  assert.equal(reason("@not a handle!"), "Not an Instagram handle: letters, digits, dots and underscores only.");
  assert.equal(reason("   "), "Nothing to read.");
});

// ------------------------------------------------------------------------------- Instagram: recognised, for the next step

test("an Instagram profile is its own kind: by address and by @handle", () => {
  const expected = { kind: "instagram", url: "https://www.instagram.com/zalando/", key: "instagram:zalando", label: "@zalando", handle: "zalando" };
  for (const input of ["@zalando", "instagram.com/zalando", "https://www.instagram.com/zalando/", "https://instagram.com/zalando?hl=de", "instagram.com/zalando/reels"]) {
    const { ok: _, input: __, ...rest } = ok(input);
    assert.deepEqual(rest, expected, input);
  }
  assert.equal(ok("@Zeit.fuer_Brot").key, "instagram:zeit.fuer_brot");
  assert.equal(sourceKey("https://www.instagram.com/Zalando/"), "instagram:zalando");
});

test("a post, a reel, the login page and the bare domain are pages, not profiles", () => {
  for (const input of ["instagram.com/p/C8xYz12abc/", "https://www.instagram.com/reel/C8xYz12abc/", "instagram.com/accounts/login", "instagram.com", "instagram.com/explore/tags/brot"])
    assert.equal(ok(input).kind, "page", input);
});

// ------------------------------------------------------------------------------- a paste

test("a paste is cut at line breaks, spaces, commas and semicolons; bullets drop out", () => {
  const paste = "- telli.com\n- https://brand.telli.com/colors,brand.telli.com/typography;  brand.telli.com/story\n\n• @telli\n";
  assert.deepEqual(splitSourceInput(paste), ["telli.com", "https://brand.telli.com/colors", "brand.telli.com/typography", "brand.telli.com/story", "@telli"]);
  assert.deepEqual(parseSourceInput(paste).map((p) => (p.ok ? `${p.kind} ${p.key}` : "bad")), ["page telli.com", "page brand.telli.com/colors", "page brand.telli.com/typography", "page brand.telli.com/story", "instagram instagram:telli"]);
  assert.deepEqual(splitSourceInput("  \n , ; - "), []);
});

// ------------------------------------------------------------------------------- the list

test("each address is one row; a second copy and an address already read are flagged, not added twice", () => {
  const first = addRows([], typed("telli.com brand.telli.com/colors"), none);
  assert.deepEqual(first.rows.map((r) => [r.id, r.kind, r.state, r.origin]), [["telli.com", "page", "new", "typed"], ["brand.telli.com/colors", "page", "new", "typed"]]);
  assert.equal(addSummary(first), "Added 2 addresses.");

  const again = addRows(first.rows, typed("https://www.telli.com/ brand.telli.com/story nonsense"), none);
  assert.deepEqual(again.rows.map((r) => r.id), ["telli.com", "brand.telli.com/colors", "brand.telli.com/story"]);
  assert.deepEqual(again.duplicates, ["telli.com"]);
  assert.deepEqual(again.invalid, [{ input: "nonsense", reason: "Not a web address." }]);
  assert.equal(addSummary(again), "Added brand.telli.com/story. telli.com is already in the list. “nonsense”: Not a web address.");

  // the session read brand.telli.com/typography before: typed again, it is listed as read and not offered for reading
  const read = readKeys([{ url: "https://brand.telli.com/typography" }]);
  const known = addRows(again.rows, typed("brand.telli.com/typography/"), read);
  assert.equal(known.rows.at(-1)!.state, "have");
  assert.deepEqual(known.alreadyRead, ["brand.telli.com/typography"]);
  assert.equal(addSummary(known), "brand.telli.com/typography was already read.");
  // the same address proposed by the app (the company's website, a page the web research found) is left out
  const proposed = addRows([], [{ source: parseSource("https://brand.telli.com/typography"), origin: "research" }], read);
  assert.deepEqual(proposed.rows, []);
});

test("a front page that forwarded to a language folder counts as read under its bare address", () => {
  const read = readKeys([{ url: "https://corporate.zalando.com/en" }, { url: "https://www.zeitfuerbrot.com/de-de/" }, { url: "https://brand.zalando.com/identity/colour/" }, {}]);
  assert.ok(read.has("corporate.zalando.com") && read.has("corporate.zalando.com/en"));
  assert.ok(read.has("zeitfuerbrot.com"));
  assert.ok(!read.has("brand.zalando.com"), "a page deep in a site does not make the site's front page read");
});

test("a kind this build cannot read is listed as a row that says so; a page found behind a login keeps its explanation", () => {
  const insta = addRows([], typed("@zalando"), none);
  assert.deepEqual(insta.rows.map((r) => [r.kind, r.state, r.reason]), [["instagram", "blocked", "Instagram profiles cannot be read yet. Add a page of your website instead."]]);
  // the next step switches the kind on: the same input is then a row to read
  assert.equal(addRows([], typed("@zalando"), none, { canRead: ["page", "instagram"] }).rows[0].state, "new");

  const gated = addRows([], [{ source: parseSource("https://brandportal.example.com"), origin: "discovered", note: "brand guide", blocked: "It is behind a login: export it as a PDF and drop it in." }], none);
  assert.deepEqual([gated.rows[0].state, gated.rows[0].reason, gated.rows[0].note], ["blocked", "It is behind a login: export it as a PDF and drop it in.", "brand guide"]);
});

test("the list takes a fixed number of pages to read at a time and says how many were left out", () => {
  const many = Array.from({ length: MAX_ROWS + 3 }, (_, i) => `example.com/page-${i + 1}`).join("\n");
  const r = addRows([], typed(many), none);
  assert.equal(r.rows.length, MAX_ROWS);
  assert.equal(r.overflow, 3);
  assert.match(addSummary(r), new RegExp(`The list takes ${MAX_ROWS} at a time: read these first, then add the other 3\\.`));
  // rows that are done make room again
  const done: SourceRow[] = r.rows.map((row) => ({ ...row, state: "read" }));
  assert.equal(addRows(done, typed("example.com/one-more"), none).added.length, 1);
});

// ------------------------------------------------------------------------------- when a page was not read

test("a page that ended on a sign-in screen is not a source", () => {
  assert.ok(looksLikeSignIn("https://github.com/settings/profile", "https://github.com/login?return_to=x"));
  assert.ok(looksLikeSignIn("instagram.com/zalando", "https://www.instagram.com/accounts/login/"));
  assert.ok(looksLikeSignIn("brandportal.example.com", "https://sso.example.com/adfs/ls"));
  assert.ok(!looksLikeSignIn("https://www.telli.com", "https://www.telli.com/"));
  assert.ok(!looksLikeSignIn("corporate.zalando.com", "https://corporate.zalando.com/en"));
  // the owner asked for the sign-in page itself: that is their call
  assert.ok(!looksLikeSignIn("example.com/login", "https://example.com/login"));
  assert.match(BEHIND_LOGIN, /behind a login.*PDF/);
});

test("a browser error becomes a sentence the owner can act on", () => {
  assert.equal(pageFailure(new Error("The page did not load (net::ERR_NAME_NOT_RESOLVED).")), "No website answers at that address. Check the spelling.");
  assert.equal(pageFailure(new Error("The page did not load (net::ERR_CONNECTION_REFUSED).")), "The site did not answer. Try again in a minute.");
  assert.match(pageFailure(new Error("The page did not load (net::ERR_CERT_DATE_INVALID).")), /certificate/);
  assert.equal(pageFailure(new Error("The page did not load (net::ERR_ABORTED).")), "The page did not load (aborted).");
  // sentences that are already plain pass through
  assert.equal(pageFailure(new Error("That is not a web address.")), "That is not a web address.");
  assert.equal(pageFailure(new Error(BEHIND_LOGIN)), BEHIND_LOGIN);
  assert.equal(pageFailure(undefined), "The page could not be read.");
});

// ------------------------------------------------------------------------------- whose example set

test("an example set belongs to one company: its own name, also with a legal form, and nobody else", () => {
  const zalando = { id: "zalando", name: "Zalando" };
  const db = { id: "deutsche-bahn", name: "Deutsche Bahn" };
  assert.ok(isSetOfCompany("Zalando", zalando));
  assert.ok(isSetOfCompany("Zalando SE", zalando));
  assert.ok(isSetOfCompany("  zalando  ", zalando));
  assert.ok(isSetOfCompany("Deutsche Bahn AG", db));
  assert.ok(!isSetOfCompany("Zalandor", zalando));
  assert.ok(!isSetOfCompany("Zeit für Brot", zalando));
  assert.ok(!isSetOfCompany("Bahn", db));
  assert.ok(!isSetOfCompany(undefined, zalando));
  assert.ok(!isSetOfCompany("", zalando));
});

// ------------------------------------------------------------------------------- a brand portal that routes by fragment

test("a fragment that is a route is its own page: three pages of a hash-routed brand portal are three rows", () => {
  const base = "https://brand.x.com/d/8HnUrs/brand-guidelines";
  const pasted = `${base}#/basics/colors ${base}#/basics/typography ${base}#/basics/logo`;
  const r = addRows([], typed(pasted), none);
  assert.deepEqual(r.rows.map((x) => x.url), [`${base}#/basics/colors`, `${base}#/basics/typography`, `${base}#/basics/logo`]);
  assert.deepEqual(r.rows.map((x) => x.label), ["brand.x.com/d/8HnUrs/brand-guidelines#/basics/colors", "brand.x.com/d/8HnUrs/brand-guidelines#/basics/typography", "brand.x.com/d/8HnUrs/brand-guidelines#/basics/logo"]);
  assert.equal(new Set(r.rows.map((x) => x.id)).size, 3);
  assert.deepEqual(r.duplicates, []);
  // one of them read before: only that one is "already read", the others can still be read
  const read = readKeys([{ url: `${base}#/basics/colors` }]);
  assert.deepEqual(addRows([], typed(pasted), read).rows.map((x) => x.state), ["have", "new", "new"]);
  // "#!/…" routes too; a plain anchor is still a place on the same page
  assert.notEqual(sourceKey("docs.x.com/#!/colors"), sourceKey("docs.x.com/#!/logo"));
  assert.equal(sourceKey(`${base}#logo`), sourceKey(base));
  assert.equal(ok(`${base}#top`).url, base);
  // a hash-routed page at the root of a site does not make the site's front page count as read
  assert.equal(readKeys([{ url: "https://docs.x.com/#/colors" }]).has("docs.x.com"), false);
});
