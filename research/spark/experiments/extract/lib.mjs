// Shared helpers for the extraction experiments. mupdf is loaded from the app's node_modules.
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const mupdfPath = path.resolve(here, "../../../../onboarding/node_modules/mupdf/dist/mupdf.js");
if (!fs.existsSync(mupdfPath)) throw new Error("mupdf not found: run `npm install` in onboarding/");
export const mupdf = await import(pathToFileURL(mupdfPath).href);

export function safeResolveFile(rawPath) {
  if (typeof rawPath !== "string" || !rawPath || rawPath.includes("\0")) {
    throw new Error("Invalid file path");
  }
  if (rawPath.split(/[\\/]/).includes("..")) {
    throw new Error(`Parent traversal not allowed: ${rawPath}`);
  }
  const abs = path.resolve(rawPath);
  const dir = path.dirname(abs);
  const name = path.basename(abs);
  const target = path.resolve(dir, name);
  const prefix = dir.endsWith(path.sep) ? dir : dir + path.sep;
  if (target !== dir && !target.startsWith(prefix)) {
    throw new Error(`Resolved path escapes directory: ${rawPath}`);
  }
  return target;
}

export function safeOutputPath(baseDir, rawName) {
  const root = safeResolveFile(baseDir);
  const name = path.basename(String(rawName));
  if (!name || name === "." || name === "..") {
    throw new Error(`Invalid output filename: ${rawName}`);
  }
  const target = path.resolve(root, name);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  if (!target.startsWith(prefix)) {
    throw new Error(`Output path escapes base directory: ${target}`);
  }
  return target;
}

export const hex = ([r, g, b]) => "#" + [r, g, b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
export const naiveRgb = (c) => (c.length === 1 ? [c[0], c[0], c[0]] : c.length === 3 ? c : c.length === 4 ? [(1 - c[0]) * (1 - c[3]), (1 - c[1]) * (1 - c[3]), (1 - c[2]) * (1 - c[3])] : [0, 0, 0]);
export const apply = (m, x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
export const openPdf = (file) => {
  const safeFile = safeResolveFile(file);
  const dir = path.dirname(safeFile);
  const target = path.resolve(dir, path.basename(safeFile));
  if (!target.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep)) {
    throw new Error("Invalid PDF path");
  }
  return mupdf.Document.openDocument(new Uint8Array(fs.readFileSync(target)), "application/pdf");
};
export const top = (map, n = 12, fmt = (k, v) => `${k}:${Math.round(v)}`) => [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => fmt(k, v)).join("  ");
export const bump = (map, k, v = 1) => map.set(k, (map.get(k) ?? 0) + v);

/** Bounding box of a path after the CTM, plus its segment list in page space. */
export function pathInfo(p, ctm) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const segs = [];
  const pt = (x, y) => {
    const [X, Y] = apply(ctm, x, y);
    if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
    return [X, Y];
  };
  p.walk({
    moveTo: (x, y) => segs.push(["M", ...pt(x, y)]),
    lineTo: (x, y) => segs.push(["L", ...pt(x, y)]),
    curveTo: (a, b, c, d, e, f) => segs.push(["C", ...pt(a, b), ...pt(c, d), ...pt(e, f)]),
    closePath: () => segs.push(["Z"]),
  });
  return { bbox: [x0, y0, x1, y1], segs };
}

/**
 * Any PDF colour (DeviceCMYK, ICCBased, Separation, DeviceN, Lab ...) to sRGB the way MuPDF renders it:
 * paint a 1x1 pixel through MuPDF's own draw device and read it back. Cached per colour space + components.
 */
const cache = new Map();
let px, unit;
export function toSrgb(cs, color) {
  const key = cs.getName() + "|" + color.map((v) => v.toFixed(4)).join(",");
  let out = cache.get(key);
  if (out) return out;
  if (!px) {
    px = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 1, 1], false);
    unit = new mupdf.Path();
    unit.rect(0, 0, 1, 1);
  }
  // mupdf.js only accepts 1, 3 or 4 components here, so DeviceN with 2 or 5+ inks cannot be converted this way.
  if (![1, 3, 4].includes(color.length)) return null;
  px.clear(255);
  const dev = new mupdf.DrawDevice(mupdf.Matrix.identity, px);
  dev.fillPath(unit, false, mupdf.Matrix.identity, cs, color, 1);
  dev.close();
  const p = px.getPixels();
  out = [p[0] / 255, p[1] / 255, p[2] / 255];
  cache.set(key, out);
  return out;
}

/** "Separation(DeviceCMYK,PANTONE 137 C)" -> { kind: "spot", names: ["PANTONE 137 C"], alternate: "DeviceCMYK" } */
export function describeSpace(cs) {
  const name = cs.getName();
  const type = cs.getType();
  let m = /^Separation\((.*),([^,]*)\)$/.exec(name);
  if (m) return { kind: "spot", type, names: [m[2].trim()], alternate: m[1] };
  m = /^DeviceN\((\d+),(.*)\)$/.exec(name);
  if (m) {
    const parts = m[2].split(",");
    const n = Number(m[1]);
    return { kind: "devicen", type, names: parts.slice(-n).map((s) => s.trim()), alternate: parts.slice(0, -n).join(",") };
  }
  m = /^ICCBased\((\w+),(.*)\)$/.exec(name);
  if (m) return { kind: "icc", type, names: [], profile: m[2] };
  return { kind: type.toLowerCase(), type, names: [] };
}
