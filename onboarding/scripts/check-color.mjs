// Checks the CIEDE2000 implementation against reference pairs from Sharma, Wu and Dalal (2005).
// Run: node scripts/check-color.mjs
import { deltaE00, deltaE00Lab, isNeutral } from "../src/lib/color.ts";

const pairs = [
  [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
  [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
  [[50, 2.8361, -74.02], [50, 0, -82.7485], 3.4412],
  [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1.0],
  [[50, 0, 0], [50, -1, 2], 2.3669],
  [[50, 2.5, 0], [50, 0, -2.5], 4.3065],
  [[50, 2.5, 0], [73, 25, -18], 27.1492],
  [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
  [[63.0109, -31.0961, -5.8663], [62.8187, -29.7946, -4.0864], 1.263],
  [[90.8027, -2.0831, 1.441], [91.1528, -1.6435, 0.0447], 1.4441],
  [[2.0776, 0.0795, -1.135], [0.9033, -0.0636, -0.5514], 0.9082],
];
let bad = 0;
for (const [a, b, want] of pairs) {
  const got = deltaE00Lab(a, b);
  const ok = Math.abs(got - want) < 0.0001;
  if (!ok) bad++;
  console.log(ok ? "ok  " : "FAIL", got.toFixed(4), "expected", want.toFixed(4));
}
console.log("example pair #0050D8 vs #2F6BFF:", deltaE00("#0050D8", "#2F6BFF").toFixed(2), "ΔE00");
console.log("neutral check:", ["#1F2933", "#5B6672", "#8A94A0", "#D5DAE0", "#FFB000", "#0050D8"].map((h) => `${h}=${isNeutral(h)}`).join(" "));
if (bad) {
  console.error(`${bad} of ${pairs.length} pairs failed`);
  process.exit(1);
}
console.log(`all ${pairs.length} reference pairs match`);
