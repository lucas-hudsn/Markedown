// The pictures of an Instagram profile: fetched once, checked, shrunk and counted. Server only.
//
// The links come from an outside answer, so they are treated as hostile: only https, only Instagram's own picture
// servers, no forwarding, a size cap, and the bytes must really be a JPEG or a PNG. Instagram signs these links
// and lets them expire within days, so a picture is copied at once and the link is never stored or shown.

import * as mupdf from "mupdf";
import { flatColorsOfPicture } from "../measure";

/** Instagram serves pictures from hosts under these two names (scontent-*.cdninstagram.com, instagram.*.fna.fbcdn.net). */
const CDN_SUFFIXES = [".cdninstagram.com", ".fbcdn.net"];
export const PICTURE_MAX_BYTES = 8 * 1024 * 1024;
const PICTURE_TIMEOUT_MS = 15_000;
/** Width of the copy kept with the source. Enough to recognise a post; a twelfth of the original's weight. */
const THUMB_WIDTH = 480;

/** The address as a URL when it is a picture on Instagram's own servers over https, else null. */
export function instagramPictureUrl(input: unknown): URL | null {
  if (typeof input !== "string" || input.length > 2000) return null;
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  // the dot is part of the suffix: "cdninstagram.com.evil.example" and "evilcdninstagram.com" do not pass
  return CDN_SUFFIXES.some((s) => host.endsWith(s) && host.length > s.length) ? u : null;
}

/** "jpeg" or "png" by the first bytes, whatever the server called it. */
export function pictureKind(data: Uint8Array): "jpeg" | "png" | null {
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "jpeg";
  if (data.length > 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return "png";
  return null;
}

/** Reads a body up to the cap and gives up beyond it: `content-length` is often missing and cannot be trusted. */
async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) (out.set(c, at), (at += c.byteLength));
  return out;
}

/**
 * One picture from Instagram's servers, or null. Never throws: a picture that cannot be had is left out, the
 * profile is still a source. Not followed anywhere else (`redirect: "error"`), and no cookie or key goes with it.
 */
export async function downloadPicture(input: unknown, doFetch: typeof fetch = fetch, max = PICTURE_MAX_BYTES): Promise<Uint8Array | null> {
  const url = instagramPictureUrl(input);
  if (!url) return null;
  try {
    const res = await doFetch(url, { redirect: "error", credentials: "omit", headers: { Accept: "image/jpeg,image/png" }, signal: AbortSignal.timeout(PICTURE_TIMEOUT_MS) });
    if (!res.ok) return null;
    if (Number(res.headers.get("content-length") ?? 0) > max) return null;
    if (!/^image\/(jpeg|png)\b/i.test(res.headers.get("content-type") ?? "")) return null;
    const data = await readCapped(res, max);
    return data && pictureKind(data) ? data : null;
  } catch {
    return null;
  }
}

/** A PNG copy at most `width` wide. The source list stores thumbnails as PNG, and a full-size post is not needed there. */
export function toThumb(data: Uint8Array, width = THUMB_WIDTH): Uint8Array | null {
  let image: mupdf.Image | null = null;
  let pix: mupdf.Pixmap | null = null;
  try {
    image = new mupdf.Image(data);
    const w = image.getWidth();
    const h = image.getHeight();
    if (!(w > 0 && h > 0) || w > 12_000 || h > 12_000) return null;
    const scale = Math.min(1, width / w);
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, tw, th], false);
    pix.clear(255);
    const device = new mupdf.DrawDevice(mupdf.Matrix.identity, pix);
    device.fillImage(image, [tw, 0, 0, th, 0, 0], 1);
    device.close();
    return pix.asPNG();
  } catch {
    return null; // a file MuPDF cannot decode is not a picture we can show
  } finally {
    pix?.destroy();
    image?.destroy();
  }
}

export type PictureColor = { color: string; share: number };

/**
 * The flat colours of one picture, strongest first: a graphic post gives its background and its colour blocks,
 * a photo gives nothing. Counted on the original, not on the thumbnail: shrinking blurs the edges of a block.
 */
export function colorsOfPicture(data: Uint8Array): PictureColor[] {
  try {
    return flatColorsOfPicture(data)
      .sort((a, b) => b.share - a.share)
      .slice(0, 6);
  } catch {
    return [];
  }
}
