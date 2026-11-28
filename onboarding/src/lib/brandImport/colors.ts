// Any CSS colour a scraper may hand over, as an uppercase six-digit hex. Invalid values become null.
// Pure code (no Node imports): the review screen uses it too.

const NAMED: Record<string, string> = Object.fromEntries(
  (
    "aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,black:000000," +
    "blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00," +
    "chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,darkblue:00008b," +
    "darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b," +
    "darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000,darksalmon:e9967a," +
    "darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,darkslategrey:2f4f4f,darkturquoise:00ced1," +
    "darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222," +
    "floralwhite:fffaf0,forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,goldenrod:daa520," +
    "gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082," +
    "ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6," +
    "lightcoral:f08080,lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3," +
    "lightpink:ffb6c1,lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:778899," +
    "lightslategrey:778899,lightsteelblue:b0c4de,lightyellow:ffffe0,lime:00ff00,limegreen:32cd32,linen:faf0e6," +
    "magenta:ff00ff,maroon:800000,mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db," +
    "mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,mediumvioletred:c71585," +
    "midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080,oldlace:fdf5e6," +
    "olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98," +
    "paleturquoise:afeeee,palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd," +
    "powderblue:b0e0e6,purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,royalblue:4169e1,saddlebrown:8b4513," +
    "salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,silver:c0c0c0,skyblue:87ceeb," +
    "slateblue:6a5acd,slategray:708090,slategrey:708090,snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c," +
    "teal:008080,thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5," +
    "yellow:ffff00,yellowgreen:9acd32"
  )
    .split(",")
    .map((pair) => pair.split(":") as [string, string]),
);

type RGBA = [number, number, number, number]; // 0..255, alpha 0..1

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function parseAlpha(part: string | undefined): number | null {
  if (part === undefined) return 1;
  const m = /^([+-]?\d*\.?\d+)(%?)$/.exec(part);
  if (!m) return null;
  return clamp(Number(m[1]) / (m[2] ? 100 : 1), 0, 1);
}

/** "255, 0, 0", "255 0 0 / 50%", "100% 0% 0%" → the parts of a functional colour. */
function parts(body: string): string[] {
  return body
    .replace(/\//g, " ")
    .split(/[\s,]+/)
    .filter(Boolean);
}

function parseHex(text: string): RGBA | null {
  const m = /^#([0-9a-f]{3,8})$/.exec(text);
  if (!m) return null;
  let h = m[1];
  if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
  if (h.length !== 6 && h.length !== 8) return null;
  const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
  return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
}

function parseRgb(body: string): RGBA | null {
  const p = parts(body);
  if (p.length !== 3 && p.length !== 4) return null;
  const channel = (s: string): number | null => {
    const m = /^([+-]?\d*\.?\d+)(%?)$/.exec(s);
    if (!m) return null;
    return clamp(m[2] ? (Number(m[1]) / 100) * 255 : Number(m[1]), 0, 255);
  };
  const [r, g, b] = [channel(p[0]), channel(p[1]), channel(p[2])];
  const a = parseAlpha(p[3]);
  if (r === null || g === null || b === null || a === null) return null;
  return [r, g, b, a];
}

function parseHsl(body: string): RGBA | null {
  const p = parts(body);
  if (p.length !== 3 && p.length !== 4) return null;
  const hm = /^([+-]?\d*\.?\d+)(deg|turn|rad|grad)?$/.exec(p[0]);
  const sm = /^(\d*\.?\d+)%$/.exec(p[1]);
  const lm = /^(\d*\.?\d+)%$/.exec(p[2]);
  const a = parseAlpha(p[3]);
  if (!hm || !sm || !lm || a === null) return null;
  const unit = hm[2] ?? "deg";
  let h = Number(hm[1]) * (unit === "turn" ? 360 : unit === "rad" ? 180 / Math.PI : unit === "grad" ? 0.9 : 1);
  h = ((h % 360) + 360) % 360;
  const s = clamp(Number(sm[1]) / 100, 0, 1);
  const l = clamp(Number(lm[1]) / 100, 0, 1);
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255, a];
}

function parse(input: unknown): RGBA | null {
  if (typeof input !== "string") return null;
  const text = input.trim().toLowerCase();
  if (!text || text.length > 80) return null;
  if (text.startsWith("#")) return parseHex(text);
  const fn = /^(rgba?|hsla?)\(\s*([^()]*?)\s*\)$/.exec(text);
  if (fn) return fn[1].startsWith("rgb") ? parseRgb(fn[2]) : parseHsl(fn[2]);
  const named = NAMED[text];
  return named ? parseHex(`#${named}`) : null; // transparent, inherit, currentcolor, var(--x), oklch(…): not a fixed colour we can read
}

const hex2 = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0");

/**
 * Hex, rgb(), rgba(), hsl(), hsla() and CSS colour names → "#RRGGBB". Anything else → null.
 * A fully transparent colour is no colour (null). A partly transparent one is laid over `backdrop`
 * (the page background when known), because that is the colour a visitor sees.
 */
export function toHex(input: unknown, backdrop: string | null = "#FFFFFF"): string | null {
  const c = parse(input);
  if (!c) return null;
  const [r, g, b, a] = c;
  if (a <= 0) return null;
  if (a >= 0.999) return `#${hex2(r)}${hex2(g)}${hex2(b)}`.toUpperCase();
  const under = parse(backdrop ?? "#FFFFFF") ?? [255, 255, 255, 1];
  const mix = (top: number, bottom: number) => top * a + bottom * (1 - a);
  return `#${hex2(mix(r, under[0]))}${hex2(mix(g, under[1]))}${hex2(mix(b, under[2]))}`.toUpperCase();
}

export const isHex = (value: unknown): value is string => typeof value === "string" && /^#[0-9A-F]{6}$/.test(value);
