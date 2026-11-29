// The pictures of a profile come from links in an outside answer. This file checks the guard around them:
// which addresses are fetched at all, and what is done with an answer that is too big, of the wrong kind, or
// not a picture. No network: every answer comes from a fake fetch.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import * as mupdf from "mupdf";
import { colorsOfPicture, downloadPicture, instagramPictureUrl, pictureKind, toThumb } from "@/lib/social/images";

const specimen = (name: string) => fs.readFile(path.join(process.cwd(), "fixtures", "instagram", "northwindlabs.specimen", name)).then((b) => new Uint8Array(b));
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3]);
const GOOD = "https://scontent-fra3-1.cdninstagram.com/v/t51.2885-15/x_n.jpg?stp=dst-jpg&oh=00_abc&oe=692F0000";

type Call = { url: string; init: RequestInit };
function fakeFetch(answer: (url: string) => Response | Error) {
  const calls: Call[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = answer(String(url));
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { impl, calls };
}
const picture = (data: Uint8Array<ArrayBuffer>, headers: Record<string, string> = { "Content-Type": "image/jpeg" }, status = 200) => new Response(data.length ? data : null, { status, headers });

test("only https addresses on Instagram's own picture servers pass", () => {
  for (const ok of [
    GOOD,
    "https://scontent.cdninstagram.com/a.jpg",
    "https://instagram.ffra1-1.fna.fbcdn.net/v/t51.2885-15/a.jpg",
    "https://SCONTENT-FRA5-2.CDNINSTAGRAM.COM/a.jpg",
  ])
    assert.ok(instagramPictureUrl(ok), ok);
  for (const bad of [
    "http://scontent.cdninstagram.com/a.jpg", // not https
    "https://cdninstagram.com.evil.example/a.jpg", // the right name in the wrong place
    "https://evilcdninstagram.com/a.jpg", // no dot before the name
    "https://cdninstagram.com/a.jpg", // the bare name is not a picture server
    "https://scontent.cdninstagram.com.evil.example/a.jpg",
    "https://scontent.cdninstagram.com:8443/a.jpg", // another port
    "https://user:pw@scontent.cdninstagram.com/a.jpg", // credentials in the address
    "https://scontent.cdninstagram.com@evil.example/a.jpg", // …or a host hidden behind an @
    "https://www.instagram.com/p/DQabc/", // the site itself is not a picture
    "https://169.254.169.254/latest/meta-data/", // a cloud's metadata address
    "https://localhost/a.jpg",
    "https://10.0.0.5/a.jpg",
    "file:///etc/passwd",
    "data:image/png;base64,AAAA",
    "//scontent.cdninstagram.com/a.jpg",
    "not a url",
    "",
    null,
    42,
    `https://scontent.cdninstagram.com/${"a".repeat(2100)}`,
  ])
    assert.equal(instagramPictureUrl(bad), null, String(bad).slice(0, 60));
});

test("a picture is fetched without following a redirect, and comes back as its bytes", async () => {
  const f = fakeFetch(() => picture(JPEG));
  const got = await downloadPicture(GOOD, f.impl);
  assert.deepEqual(got, JPEG);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, GOOD);
  assert.equal(f.calls[0].init.redirect, "error"); // a forward to anywhere else ends the request
  assert.ok(f.calls[0].init.signal instanceof AbortSignal);
  assert.equal(JSON.stringify(f.calls[0].init.headers).toLowerCase().includes("authorization"), false); // no key goes to a picture server
});

test("an address that is not on the list is never fetched", async () => {
  const f = fakeFetch(() => picture(JPEG));
  for (const bad of ["https://evil.example/a.jpg", "http://scontent.cdninstagram.com/a.jpg", "https://169.254.169.254/x", null, undefined]) assert.equal(await downloadPicture(bad, f.impl), null);
  assert.equal(f.calls.length, 0);
});

test("left out, never fatal: a wrong type, too many bytes, bytes that are no picture, an error, a redirect", async () => {
  const get = (answer: () => Response | Error, max?: number) => downloadPicture(GOOD, fakeFetch(answer).impl, max);
  assert.equal(await get(() => picture(JPEG, { "Content-Type": "text/html" })), null); // a login page, say
  assert.equal(await get(() => picture(JPEG, { "Content-Type": "image/svg+xml" })), null); // SVG can carry script
  assert.equal(await get(() => picture(JPEG, {})), null); // no type given
  assert.equal(await get(() => picture(JPEG, { "Content-Type": "image/jpeg", "Content-Length": "999999999" })), null); // says it is too big
  assert.equal(await get(() => picture(new Uint8Array(5000).fill(0xff), { "Content-Type": "image/jpeg" }), 1000), null); // is too big, whatever it says
  assert.equal(await get(() => picture(new TextEncoder().encode("<html>not a picture</html>"), { "Content-Type": "image/jpeg" })), null); // named a JPEG, is not one
  assert.equal(await get(() => picture(JPEG, { "Content-Type": "image/jpeg" }, 403)), null); // the signed link has expired
  assert.equal(await get(() => picture(new Uint8Array(0), { "Content-Type": "image/jpeg" })), null);
  assert.equal(await get(() => new TypeError("fetch failed: unexpected redirect")), null);
  assert.equal(await get(() => Object.assign(new Error("timeout"), { name: "TimeoutError" })), null);
  // and a PNG is as good as a JPEG
  const png = await specimen("avatar.png");
  assert.deepEqual(await get(() => picture(png, { "Content-Type": "image/png" })), png);
});

test("JPEG and PNG are told by their first bytes", async () => {
  assert.equal(pictureKind(JPEG), "jpeg");
  assert.equal(pictureKind(await specimen("p01.png")), "png");
  assert.equal(pictureKind(new TextEncoder().encode("GIF89a........")), null);
  assert.equal(pictureKind(new Uint8Array(0)), null);
});

test("the copy kept with the source is a PNG no wider than 480 px; a file that is no picture gives none", async () => {
  const original = await specimen("p01.png"); // 1080 × 1350
  const thumb = toThumb(original)!;
  assert.equal(pictureKind(thumb), "png");
  const image = new mupdf.Image(thumb);
  assert.deepEqual([image.getWidth(), image.getHeight()], [480, 600]);
  image.destroy();
  assert.ok(thumb.length < original.length);
  const small = new mupdf.Image(toThumb(await specimen("avatar.png"), 480)!); // 320 px: never blown up
  assert.equal(small.getWidth(), 320);
  small.destroy();
  assert.equal(toThumb(new TextEncoder().encode("not a picture at all")), null);
});

test("a graphic post gives its flat colours, strongest first; a photo gives none", async () => {
  const graphic = colorsOfPicture(await specimen("p01.png"));
  assert.equal(graphic[0].color, "#FF6B35");
  assert.ok(graphic[0].share > 0.9);
  assert.deepEqual(colorsOfPicture(await specimen("p02.png")).map((c) => c.color), ["#004E89", "#FFFDF9"]);
  assert.deepEqual(colorsOfPicture(await specimen("p04.png")), []); // the stand-in for a photo: no two patches share a colour
  assert.deepEqual(colorsOfPicture(new TextEncoder().encode("not a picture")), []);
});
