// Runs the measuring code again over stored sessions. Use it after a rule in src/lib/analyze.ts changed, to
// see what the change does to sessions that already exist. No model is asked and nothing is fetched: it
// reads the stored measurements, works out colours, typefaces and questions afresh, and saves the session.
//   npm run reanalyze                  every stored session
//   npm run reanalyze -- <sessionId>   one
//   npm run reanalyze -- --dry         show what would change, save nothing
import fs from "node:fs/promises";
import path from "node:path";
import "./ts-hooks.mjs";

globalThis.fetch = async () => {
  throw new Error("reanalyze does not use the network");
};
const { reanalyze } = await import("../src/lib/engine.ts");
const { loadSession, saveSession } = await import("../src/lib/store.ts");
const { config } = await import("../src/lib/config.ts");

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const wanted = args.filter((a) => !a.startsWith("--"));
const dir = path.join(config.dataDir, "sessions");
const ids = wanted.length ? wanted : (await fs.readdir(dir).catch(() => [])).filter((f) => /^[a-z0-9]+\.json$/.test(f)).map((f) => f.replace(/\.json$/, ""));

for (const id of ids) {
  const session = await loadSession(id);
  if (!session?.files?.length) continue;
  const before = new Map(session.tokens.map((t) => [t.path, t.value]));
  await reanalyze(session);
  const after = new Map(session.tokens.map((t) => [t.path, t.value]));
  const changes = [...new Set([...before.keys(), ...after.keys()])].filter((p) => before.get(p) !== after.get(p)).map((p) => `${p}: ${before.get(p) ?? "none"} → ${after.get(p) ?? "none"}`);
  console.log(`${id}  ${session.company?.name ?? "no company yet"}  ${changes.length ? "" : "no change"}`);
  for (const c of changes) console.log(`    ${c}`);
  if (!dry && changes.length) await saveSession(session);
}
