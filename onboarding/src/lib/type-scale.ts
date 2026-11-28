// Reading a type scale that a brand guide states in writing.

/**
 * A type scale written the way typographers write it, under a role name:
 *   Heading 1
 *   Tiempos 400 · 52/55 · -0.03em
 */
export function readTypeScale(text: string, unit: string): { unit: string; rows: { role: string; font: string; weight: number; size: number; line: number }[] } {
  const rows: { role: string; font: string; weight: number; size: number; line: number }[] = [];
  const lines = text.split("\n").map((l) => l.trim());
  for (let i = 1; i < lines.length; i++) {
    const m = /^([A-Za-z][A-Za-z ]{1,30}?)\s+([1-9]00)\s*[·•|,]\s*(\d{1,3}(?:\.\d+)?)\s*\/\s*(\d{1,3}(?:\.\d+)?)\b/.exec(lines[i]);
    if (!m) continue;
    let role = "";
    for (let j = i - 1; j >= Math.max(0, i - 2) && !role; j--) if (/^[A-Za-z][A-Za-z0-9 ]{1,24}$/.test(lines[j])) role = lines[j];
    if (role && !rows.some((r) => r.role === role)) rows.push({ role, font: m[1].trim(), weight: Number(m[2]), size: Number(m[3]), line: Number(m[4]) });
  }
  return { unit, rows };
}
