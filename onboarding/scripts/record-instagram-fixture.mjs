// Records one real answer of Apify's Instagram profile reader as a fixture, with its pictures.
//
//   npm run social:record -- <profile name or address> [--force]
//   npm run social:record -- @yourcompany
//
// Needs APIFY_API_KEY (or APIFY_TOKEN) in .env.local and costs one profile, about $0.003. Writes
// fixtures/instagram/<name>.json and the pictures next to it in fixtures/instagram/<name>/ (avatar.jpg,
// p01.jpg …): Instagram's links to them expire within days, so they are saved in the same run. With
// APIFY_MOCK=true, or without a key, that profile is then read from the recording at no cost.
// The key is sent to Apify only, in a header, and never printed.
//
// A recording holds a real account's public texts and pictures: decide for each one whether it belongs in
// the repository. Other accounts' data (related profiles, tagged users, comments) is cut out before saving.

import "./ts-hooks.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { fetchInstagramProfile } = await import("../src/lib/social/apify.ts");
const { apifyKey } = await import("../src/lib/social/config.ts");
const { normalizeHandle } = await import("../src/lib/social/handle.ts");
const { downloadPicture, instagramPictureUrl, pictureKind } = await import("../src/lib/social/images.ts");
const { MAX_POSTS } = await import("../src/lib/social/config.ts");
const { SOCIAL_ERROR_MESSAGES, SocialImportError } = await import("../src/lib/social/types.ts");

const args = process.argv.slice(2);
const force = args.includes("--force");
const handle = normalizeHandle(args.find((a) => !a.startsWith("--")) ?? "");
if (!handle) {
  console.error("Usage: npm run social:record -- <profile name or address> [--force]");
  process.exit(1);
}
if (!apifyKey()) {
  console.error("APIFY_API_KEY is empty. Put the key into .env.local first (see .env.example).");
  process.exit(1);
}

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "instagram");
const file = path.join(dir, `${handle}.json`);
if (!force && (await fs.stat(file).catch(() => null))) {
  console.error(`${path.relative(process.cwd(), file)} exists already. Add --force to record it again (one more paid run).`);
  process.exit(1);
}

let fetched;
const started = Date.now();
try {
  // an empty fixtures folder is handed in, so an existing recording is not taken for the answer
  fetched = await fetchInstagramProfile(handle, { mock: false, fixturesDir: path.join(dir, ".none") });
} catch (err) {
  const code = err instanceof SocialImportError ? err.code : "UNKNOWN";
  console.error(`Apify did not return the profile: ${code}${err?.status ? ` (HTTP ${err.status})` : ""}. ${SOCIAL_ERROR_MESSAGES[code]}`);
  process.exit(1);
}
const seconds = ((Date.now() - started) / 1000).toFixed(1);

// Cut out what the app never reads and what is not ours to keep: other accounts, comments, the scraper's own traces.
const DROP = new Set(["relatedProfiles", "latestIgtvVideos", "taggedUsers", "latestComments", "requestErrorMessages", "coauthorProducers", "childPosts"]);
const trim = (value) =>
  Array.isArray(value) ? value.map(trim) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([k]) => !DROP.has(k)).map(([k, v]) => [k, trim(v)])) : value;
const raw = trim(fetched.raw);

// The pictures, in the order the app reads the posts: avatar, then p01 … for the first twelve.
const pictures = path.join(dir, handle);
await fs.mkdir(pictures, { recursive: true });
const save = async (name, link) => {
  const data = await downloadPicture(link);
  if (!data) return false;
  await fs.writeFile(path.join(pictures, `${name}.${pictureKind(data) === "png" ? "png" : "jpg"}`), data);
  return true;
};
const posts = (Array.isArray(raw.latestPosts) ? raw.latestPosts : []).slice(0, MAX_POSTS);
let saved = 0;
if (await save("avatar", [raw.profilePicUrlHD, raw.profilePicUrl].find((p) => instagramPictureUrl(p)))) saved++;
for (const [i, post] of posts.entries()) {
  const link = [post?.displayUrl, ...(Array.isArray(post?.images) ? post.images : [])].find((p) => instagramPictureUrl(p));
  if (await save(`p${String(i + 1).padStart(2, "0")}`, link)) saved++;
}

const fixture = {
  _fixture: {
    handwritten: false,
    recorded_at: new Date().toISOString(),
    note: `A real answer of apify/instagram-profile-scraper for @${handle}, recorded with scripts/record-instagram-fixture.mjs. Other accounts' data was cut out. The picture links in it have expired; the pictures are in ${handle}/.`,
  },
  items: [raw],
};
await fs.writeFile(file, `${JSON.stringify(fixture, null, 2)}\n`);
console.log(`Recorded @${handle} in ${seconds} s: ${posts.length} posts, ${saved} pictures saved.`);
console.log(`  ${path.relative(process.cwd(), file)}`);
console.log(`  ${path.relative(process.cwd(), pictures)}/`);
console.log("It is now read from this recording whenever APIFY_MOCK=true or no key is set.");
