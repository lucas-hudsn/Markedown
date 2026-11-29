// Palette builder for the advisor: code measures, models only name.
// Every colour is derived from the lead's measured hue and checked with the real contrast and deltaE maths.

import { contrast, deltaE00, hexToOklch, hexToRgb, rgbToHex } from "../color";

type RGB3 = [number, number, number];

const gamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

/** OKLCH to linear sRGB (Ottosson matrices), not yet clamped. */
function oklchToLinear(L: number, C: number, hDeg: number): RGB3 {
  const hr = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(hr);
  const b = C * Math.sin(hr);
  const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
  const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
  const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const EPS = 1e-6;
const inGamut = ([r, g, b]: RGB3) => [r, g, b].every((v) => v >= -EPS && v <= 1 + EPS);

/** OKLCH to #RRGGBB. Out of gamut: chroma is reduced by bisection, lightness and hue stay. Clamped last. */
export function oklchToHex({ L, C, h }: { L: number; C: number; h: number }): string {
  const l = Math.min(1, Math.max(0, L));
  let c = Math.max(0, C);
  if (!inGamut(oklchToLinear(l, c, h))) {
    let lo = 0;
    let hi = c;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinear(l, mid, h))) lo = mid;
      else hi = mid;
    }
    c = lo;
  }
  const lin = oklchToLinear(l, c, h);
  return rgbToHex(lin.map((v) => gamma(Math.min(1, Math.max(0, v)))) as RGB3);
}

export type Palette = {
  paper: string;
  ink: string;
  textSecond: string;
  surface: string;
  hairline: string;
  accent: string;
};

export type PaletteResult = {
  palette: Palette;
  tint: "warm" | "cool";
  tintHue: number;
  /** Measured figures, never invented. */
  contrast: { inkOnPaper: number; textSecondOnPaper: number; accentOnPaper: number };
  accentDeltaE: number | null; // accent vs lead; null without a lead
  repaired: boolean; // false: the accent loop did not converge, the caller decides
};

const WARM_HUE = 80;
const COOL_HUE = 250;

function leadHue(lead: string | null): { h: number; C: number; L: number } | null {
  if (!lead) return null;
  try {
    hexToRgb(lead);
    return hexToOklch(lead);
  } catch {
    return null;
  }
}

export function buildPalette(lead: string | null, opts: { warm?: boolean } = {}): PaletteResult {
  const lo = leadHue(lead);
  const chromatic = !!lo && lo.C >= 0.035;
  // Default tint from the measured hue: reds, oranges and yellows are warm, the rest cool. Neutrals go warm.
  const warm = opts.warm ?? (!chromatic || lo!.h < 140 || lo!.h >= 330);
  const tintHue = warm ? WARM_HUE : COOL_HUE;

  const paper = oklchToHex({ L: 0.985, C: warm ? 0.01 : 0.007, h: tintHue });
  const tinted = (L: number, C = 0.012) => oklchToHex({ L, C, h: tintHue });

  // Repair loop: step L by 0.01 until the real contrast holds.
  const darken = (start: number, min: number) => {
    let L = start;
    let hex = tinted(L);
    for (let i = 0; i < 100 && contrast(hex, paper) < min && L > 0; i++) {
      L = Math.max(0, L - 0.01);
      hex = tinted(L);
    }
    return hex;
  };
  const ink = darken(0.3, 7);
  const textSecond = darken(0.55, 4.5);

  const pl = hexToOklch(paper).L;
  const surface = oklchToHex({ L: pl - 0.02, C: warm ? 0.01 : 0.007, h: tintHue });
  const hairline = oklchToHex({ L: pl - 0.08, C: warm ? 0.011 : 0.008, h: tintHue });

  // Accent keeps the lead's hue (tint hue for a neutral or missing lead).
  const h = chromatic ? lo!.h : tintHue;
  const baseC = chromatic ? lo!.C : 0.12;
  const baseL = lo ? lo.L : 0.5;
  const accentOk = (hex: string) =>
    contrast(hex, paper) >= 3 && (!lead || !lo || deltaE00(hex, lead) >= 10);

  let accent = oklchToHex({ L: baseL, C: baseC, h });
  let repaired = accentOk(accent);
  // L first (both directions, nearest first), then C in small steps. At most about 100 L steps per chroma.
  if (!repaired) {
    const chromas = [baseC, baseC * 0.8, baseC * 1.2, baseC * 0.6];
    outer: for (const C of chromas) {
      for (let i = 0; i <= 50; i++) {
        for (const dir of [-1, 1]) {
          if (i === 0 && dir === 1) continue;
          const L = baseL + dir * 0.01 * i;
          if (L < 0.05 || L > 0.95) continue;
          const hex = oklchToHex({ L, C, h });
          if (accentOk(hex)) {
            accent = hex;
            repaired = true;
            break outer;
          }
        }
      }
    }
  }

  return {
    palette: { paper, ink, textSecond, surface, hairline, accent },
    tint: warm ? "warm" : "cool",
    tintHue,
    contrast: {
      inkOnPaper: contrast(ink, paper),
      textSecondOnPaper: contrast(textSecond, paper),
      accentOnPaper: contrast(accent, paper),
    },
    accentDeltaE: lead && lo ? deltaE00(accent, lead) : null,
    repaired,
  };
}
