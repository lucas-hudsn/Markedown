// Draws the pictures of the invented Instagram profile in fixtures/instagram/northwindlabs.specimen/.
//
//   node scripts/make-instagram-specimen.mjs
//
// "Northwind Labs" is the made-up company the Firecrawl fixtures use too (fixtures/branding/complete.json):
// orange #FF6B35, blue #004E89, cream #FFFDF9. Nothing here comes from a real account. The pictures are drawn
// with MuPDF, which the app already depends on, so the specimen can be rebuilt without any other tool:
//   p01, p02, p03   graphic posts in flat brand colours: these are what the pixel count can read
//   p04             a stand-in for a photo: thousands of small patches, no flat colour, so the count finds nothing
//   avatar          the profile picture: a simple mark, the logo candidate

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as mupdf from "mupdf";

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "instagram", "northwindlabs.specimen");
fs.mkdirSync(out, { recursive: true });

const ORANGE = "#FF6B35";
const BLUE = "#004E89";
const CREAM = "#FFFDF9";
const INK = "#1A1A1A";
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

function picture(width, height, draw) {
  const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, width, height], false);
  pix.clear(255);
  const dev = new mupdf.DrawDevice(mupdf.Matrix.identity, pix);
  const bold = new mupdf.Font("Helvetica-Bold");
  const regular = new mupdf.Font("Helvetica");
  draw({
    rect(x, y, w, h, hex) {
      const p = new mupdf.Path();
      p.rect(x, y, x + w, y + h);
      dev.fillPath(p, false, mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, rgb(hex), 1);
    },
    text(lines, x, y, size, hex, font = "bold") {
      const t = new mupdf.Text();
      lines.forEach((line, i) => t.showString(font === "bold" ? bold : regular, [size, 0, 0, -size, x, y + i * size * 1.18], line));
      dev.fillText(t, mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, rgb(hex), 1);
    },
  });
  dev.close();
  const png = pix.asPNG();
  pix.destroy();
  return png;
}

const W = 1080;
const H = 1350;
const save = (name, png) => {
  fs.writeFileSync(path.join(out, name), png);
  console.log(`${name}  ${(png.length / 1024).toFixed(0)} kB`);
};

// p01: the pinned post. Orange ground, the mark top left, the line in cream and ink.
save(
  "p01.png",
  picture(W, H, (d) => {
    d.rect(0, 0, W, H, ORANGE);
    d.rect(80, 80, 96, 96, BLUE);
    d.text(["Twelve jobs.", "Four vans."], 80, 640, 118, CREAM);
    d.text(["One plan."], 80, 640 + 2 * 118 * 1.18, 118, INK);
    d.text(["northwind labs"], 80, H - 90, 34, CREAM, "regular");
  }),
);

// p02: the first picture of a carousel. Blue ground, a cream card.
save(
  "p02.png",
  picture(W, W, (d) => {
    d.rect(0, 0, W, W, BLUE);
    d.rect(80, 300, W - 160, 480, CREAM);
    d.text(["Three things", "technicians", "told us."], 130, 440, 92, INK);
    d.rect(80, 860, 220, 14, ORANGE);
    d.text(["Swipe"], 80, 960, 40, CREAM, "regular");
  }),
);

// p03: the cover of a short film. Cream ground, an orange band.
save(
  "p03.png",
  picture(W, 1920, (d) => {
    d.rect(0, 0, W, 1920, CREAM);
    d.rect(0, 1240, W, 420, ORANGE);
    d.text(["Close the job", "before you close", "the van door."], 80, 700, 104, INK);
    d.text(["40 seconds. No voiceover."], 80, 1470, 54, CREAM);
  }),
);

// p04: stands in for a photo. No two patches share a colour, so no colour is "flat" and nothing is counted.
save(
  "p04.png",
  picture(W, W, (d) => {
    const step = 18;
    for (let y = 0; y < W; y += step)
      for (let x = 0; x < W; x += step) {
        // a made-up sky over a made-up field, with a ripple so neighbouring patches differ
        const t = y / W;
        const ripple = Math.sin(x * 0.021 + y * 0.013) * 14 + Math.sin(x * 0.007 - y * 0.031) * 9;
        const r = Math.round(Math.min(255, Math.max(0, 120 + 90 * t + ripple + (x % 7))));
        const g = Math.round(Math.min(255, Math.max(0, 160 - 40 * t + ripple * 0.6 + (y % 5))));
        const b = Math.round(Math.min(255, Math.max(0, 200 - 120 * t - ripple + ((x + y) % 9))));
        d.rect(x, y, step, step, `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`);
      }
  }),
);

// The profile picture: a blue square on orange, with the initial.
save(
  "avatar.png",
  picture(320, 320, (d) => {
    d.rect(0, 0, 320, 320, ORANGE);
    d.rect(70, 70, 180, 180, BLUE);
    d.text(["N"], 112, 212, 150, CREAM);
  }),
);
