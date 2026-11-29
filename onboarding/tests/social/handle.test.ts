// Instagram profile names: what counts as one, what a sentence to the guide names, and which profiles the app
// may propose for a company. Pure code: no network, no model.

import assert from "node:assert/strict";
import { test } from "node:test";
import { handleOf, instagramCandidates, instagramInText, instagramUrl, namedLike, normalizeHandle, notAProfile, onOwnSite } from "@/lib/social/handle";

test("a profile name, however the owner writes it, becomes one lower-case name", () => {
  for (const [input, want] of [
    ["telli", "telli"],
    ["@telli", "telli"],
    ["  @Telli  ", "telli"],
    ["instagram.com/telli", "telli"],
    ["https://www.instagram.com/telli/?hl=de", "telli"],
    ["http://instagram.com/Zalando_Official/", "zalando_official"],
    ["instagr.am/northwind.labs", "northwind.labs"],
    ["northwindlabs.specimen", "northwindlabs.specimen"],
  ] as const)
    assert.equal(normalizeHandle(input), want, input);
});

test("what is not a profile is refused: posts, reels, other sites, bad characters, dots in the wrong place", () => {
  for (const input of [
    "", "   ", null, 42, "@", "two words", "name!", "a".repeat(31), ".telli", "telli.", "tel..li",
    "https://www.instagram.com/p/DQabc123/", "instagram.com/reel/DQabc123", "instagram.com/explore/tags/x", "instagram.com/accounts/login",
    "https://telli.com/instagram", "https://evil.example/instagram.com/telli", "javascript:alert(1)",
  ])
    assert.equal(normalizeHandle(input), null, String(input));
});

test("an address is told apart from a web page before anything is fetched", () => {
  assert.equal(handleOf("https://www.instagram.com/telli/"), "telli");
  assert.equal(handleOf("@telli"), "telli");
  assert.equal(handleOf("https://www.telli.com/"), null);
  assert.equal(handleOf("telli"), null); // a bare word in a list of addresses is not a profile
  assert.equal(handleOf("info@telli.com"), null);
  assert.equal(instagramUrl("telli"), "https://www.instagram.com/telli/");
});

test("a post or a reel on Instagram is not a profile, and its row says what to add instead", () => {
  for (const url of ["https://www.instagram.com/p/DQabc12345/", "https://instagram.com/reel/DQabc12345", "https://www.instagram.com/", "https://www.instagram.com/explore/tags/brot"]) assert.match(notAProfile(url) ?? "", /not a profile.*Add the profile itself, as @name\.$/, url);
  for (const url of ["https://www.instagram.com/telli/", "https://www.telli.com/p/abc", "not an address"]) assert.equal(notAProfile(url), undefined, url);
});

test("“our Instagram is @name”: the guide hears the profile in a typed or spoken sentence", () => {
  assert.equal(instagramInText("our Instagram is @northwind.labs"), "northwind.labs");
  assert.equal(instagramInText("Our instagram: @Telli."), "telli");
  assert.equal(instagramInText("please read instagram.com/telli too"), "telli");
  assert.equal(instagramInText("@telli"), "telli");
  // spoken, so without the "@": taken only when the word reads like the company's name
  assert.equal(instagramInText("our Instagram is telli", "telli"), "telli");
  assert.equal(instagramInText("our insta handle is zalando_official", "Zalando SE"), "zalando_official");
  assert.equal(instagramInText("our Instagram is great", "telli"), null);
  assert.equal(instagramInText("our Instagram is not public", "telli"), null);
  assert.equal(instagramInText("our Instagram is telli"), null); // no company known: not guessed
  // not a profile at all
  assert.equal(instagramInText("write to info@telli.com"), null);
  assert.equal(instagramInText("https://www.telli.com/brand"), null);
  assert.equal(instagramInText("I have no files"), null);
});

test("a profile name that reads like the company's name", () => {
  assert.ok(namedLike("telli", "telli"));
  assert.ok(namedLike("telli.hq", "telli"));
  assert.ok(namedLike("zalando_official", "Zalando SE"));
  assert.ok(namedLike("northwindlabs", "Northwind Labs GmbH"));
  assert.ok(!namedLike("great", "telli"));
  assert.ok(!namedLike("db", "Deutsche Bahn")); // two letters say nothing
  assert.ok(!namedLike("telli", undefined));
});

const company = (sources: { url: string; snippet: string }[] = []) => ({ name: "Northwind Labs", website: "https://northwind-labs.example", research: { website: "https://northwind-labs.example", sources } });

test("pages of the company's own site, and of hosts under it, are its own", () => {
  const c = company();
  assert.ok(onOwnSite("https://northwind-labs.example/about", c));
  assert.ok(onOwnSite("https://brand.northwind-labs.example/colours", c));
  assert.ok(onOwnSite("https://www.northwind-labs.example/", c));
  assert.ok(!onOwnSite("https://news.example/northwind-labs", c));
  assert.ok(!onOwnSite("https://northwind-labs.example.evil.example/", c));
  assert.ok(!onOwnSite("https://northwind-labs.example/", undefined));
});

test("profiles the app proposes: linked from the own site first, then named on it, then a search result named like the company", () => {
  const found = instagramCandidates(
    company([
      { url: "https://northwind-labs.example", snippet: "Follow us: https://www.instagram.com/northwind.field/ and on LinkedIn." },
      { url: "https://www.instagram.com/northwindlabs/", snippet: "Northwind Labs (@northwindlabs)" },
      { url: "https://www.instagram.com/somebody.else/", snippet: "A post that mentions Northwind Labs" },
      { url: "https://news.example/story", snippet: "See instagram.com/a.reporter for more" },
    ]),
    [{ network: "instagram", handle: "northwindlabs.specimen", from: "northwind-labs.example" }],
  );
  // at most two, the surest first; a stranger's profile and a link on someone else's page are never proposed
  assert.deepEqual(found, [
    { handle: "northwindlabs.specimen", url: "https://www.instagram.com/northwindlabs.specimen/", note: "linked from northwind-labs.example" },
    { handle: "northwind.field", url: "https://www.instagram.com/northwind.field/", note: "named on your website" },
  ]);
  const searchOnly = instagramCandidates(company([{ url: "https://www.instagram.com/northwindlabs/", snippet: "" }, { url: "https://www.instagram.com/somebody.else/", snippet: "" }]));
  assert.deepEqual(searchOnly.map((c) => [c.handle, c.note]), [["northwindlabs", "found by the web research: check that it is your account"]]);
  assert.deepEqual(instagramCandidates(undefined), []);
  assert.deepEqual(instagramCandidates(company()), []);
});

test("instagram.com/_u/<name> is a deep link to that profile; a share link and in-app navigation are no profile", () => {
  assert.equal(normalizeHandle("https://instagram.com/_u/telli"), "telli");
  assert.equal(handleOf("https://www.instagram.com/_u/Telli/?hl=de"), "telli");
  assert.equal(instagramUrl(handleOf("instagram.com/_u/telli")!), "https://www.instagram.com/telli/");
  for (const url of ["https://www.instagram.com/share/abc", "https://www.instagram.com/_n/mainfeed", "https://www.instagram.com/_u/", "https://www.instagram.com/_u/p/"]) {
    assert.equal(normalizeHandle(url), null, url);
    assert.match(notAProfile(url) ?? "", /not a profile.*Add the profile itself, as @name\.$/, url);
  }
  // a footer link in that form is proposed under the real name
  const company = { name: "telli", website: "https://www.telli.com", research: { website: "https://www.telli.com", sources: [] } };
  assert.deepEqual(instagramCandidates(company, [{ network: "instagram", handle: handleOf("https://instagram.com/_u/telli")!, from: "telli.com" }]).map((c) => c.handle), ["telli"]);
});

test("a bare word after “Instagram” is a profile only when it starts with the company's name: everyday words never are", () => {
  assert.equal(instagramInText("we post on instagram, the same pictures as on the site", "The Body Shop"), null);
  assert.equal(instagramInText("our instagram is there too", "The Body Shop"), null);
  assert.equal(instagramInText("I have no files but our insta account is new", "New Work SE"), null);
  assert.equal(instagramInText("no instagram, continue", "Continue GmbH"), null);
  assert.equal(instagramInText("our Instagram is great", "Great Lakes Brewing"), null);
  // a word that is merely contained in the company's name is not enough either
  assert.equal(instagramInText("our instagram is labs", "Northwind Labs"), null);
  // the whole name, or its first word when that is a name and not an everyday word, still counts
  assert.equal(instagramInText("our instagram is thebodyshop", "The Body Shop"), "thebodyshop");
  assert.equal(instagramInText("our instagram is northwind.labs", "Northwind Labs GmbH"), "northwind.labs");
  // "@name" and an address always count, whatever the company is called
  assert.equal(instagramInText("our instagram is @there", "The Body Shop"), "there");
});

test("namedLike takes the whole name, with a common affix or without its legal form, and nothing looser", () => {
  // the name itself, or with an affix
  assert.ok(namedLike("zeitfuerbrot", "Zeit für Brot"));
  assert.ok(namedLike("zeit_fuer_brot_official", "Zeit für Brot"));
  assert.ok(namedLike("telli_de", "telli"));
  assert.ok(namedLike("thetelli", "telli"));
  assert.ok(namedLike("telli.app", "telli"));
  assert.ok(namedLike("deutschebahn", "Deutsche Bahn"));
  assert.ok(namedLike("deutsche_bahn_official", "Deutsche Bahn"));
  assert.ok(namedLike("deutschebahn.ag", "Deutsche Bahn AG"));
  assert.ok(namedLike("zalando", "Zalando SE")); // without its legal form
  // a part of the name, or a handle that only contains it, is someone else
  assert.ok(!namedLike("zeit", "Zeit für Brot"));
  assert.ok(!namedLike("brot", "Zeit für Brot"));
  assert.ok(!namedLike("zeit_online", "Zeit für Brot"));
  assert.ok(!namedLike("bahn", "Deutsche Bahn"));
  assert.ok(!namedLike("deutsche", "Deutsche Bahn"));
  assert.ok(!namedLike("deutschebahnfans", "Deutsche Bahn"));
  assert.ok(!namedLike("tellishop", "telli"));
  assert.ok(!namedLike("telling_stories", "telli"));
  assert.ok(!namedLike("mytelli", "telli"));
});

test("umlauts: both the spelled-out and the plain-vowel handle match, in a proposal row and in speech", () => {
  for (const h of ["zeitfuerbrot", "zeitfurbrot", "zeit_fuer_brot"]) assert.ok(namedLike(h, "Zeit für Brot"), h);
  assert.ok(namedLike("mueller", "Müller") && namedLike("muller", "Müller"));
  assert.ok(namedLike("strasse", "Straße") && namedLike("strase", "Straße") === false);
  assert.equal(instagramInText("our Instagram is zeitfuerbrot", "Zeit für Brot"), "zeitfuerbrot");
  assert.equal(instagramInText("our Instagram is zeitfurbrot", "Zeit für Brot"), "zeitfurbrot");
  assert.equal(instagramInText("our Instagram is muellerbackerei", "Müller Bäckerei"), "muellerbackerei");
  assert.equal(instagramInText("our Instagram is great", "Zeit für Brot"), null);
});
