// Runs the example set named by EXAMPLE_SET in .env.local (e.g. telli) end to end through the running
// server and writes the results next to it, in local-examples/<name>/output/.
//   npm run dev            (terminal 1)
//   npm run example:local  (terminal 2)
// Answers: A (the declared value) everywhere, except "both" where two declared values compete.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const base = process.env.ONBOARDING_URL ?? "http://localhost:3100";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function call(route, body) {
  const res = await fetch(base + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json();
  if (!res.ok) throw new Error(`${route}: ${data.error ?? res.status}`);
  for (const line of data.say ?? []) console.log("  guide:", line);
  return data;
}

const health = await (await fetch(base + "/api/health")).json();
const ex = health.example;
if (!ex?.company || ex.name === "specimen") throw new Error("No local example set is configured. Set EXAMPLE_SET in .env.local, or use `npm run example`.");

console.log(`1 start, company: ${ex.company.name}`);
let { session } = await call("/api/session");
const sessionId = session.id;
({ session } = await call("/api/company", { sessionId, name: ex.company.name, website: ex.company.website }));
if (!session.company) throw new Error("the company was not classified; is the Spark reachable?");

console.log(`2 read the sources (${ex.web} web pages, ${ex.pdf} PDFs)`);
({ session } = await call("/api/upload", { sessionId, example: true }));

console.log("3 documents: accept the plan as proposed");
({ session } = await call("/api/plan", { sessionId, confirm: true }));

console.log("4 decisions");
for (const q of session.questions.filter((x) => x.status === "open")) {
  const choice = q.options.every((o) => o.declared) ? "both" : "A";
  console.log(`  user: ${choice}  ( ${q.title} )`);
  ({ session } = await call("/api/answer", { sessionId, questionId: q.id, choice }));
}

const out = path.join(root, "local-examples", ex.name, "output");
await fs.mkdir(out, { recursive: true });
await fs.writeFile(path.join(out, "master_brand.json"), await (await fetch(`${base}/api/master-brand?sessionId=${sessionId}`)).text());
await fs.writeFile(path.join(out, "brand-file.json"), await (await fetch(`${base}/api/profile?sessionId=${sessionId}`)).text());
// Every model call of the run with its answer: what makes a run checkable afterwards (npm run score reads it).
const calls = await (await fetch(`${base}/api/model-calls?sessionId=${sessionId}`)).json();
// What a model answered is kept; what it was shown is not: prompts quote the documents (the first lines of an
// invoice), and this folder goes into a public repository. The prompts stay on this machine, in .data/.
for (const c of calls.list) delete c.prompt;
await fs.writeFile(path.join(out, "model-calls.json"), JSON.stringify(calls, null, 2) + "\n");
console.log(`\nwrote ${path.relative(root, out)}/master_brand.json, brand-file.json and model-calls.json (${calls.calls} model calls, ${calls.failed} failed)`);

// One design system per planned document: index.json plus a file each.
{
  const all = await (await fetch(`${base}/api/design-systems?sessionId=${sessionId}&all=1`)).json();
  const dsDir = path.join(out, "design-systems");
  await fs.rm(dsDir, { recursive: true, force: true });
  await fs.mkdir(dsDir, { recursive: true });
  await fs.writeFile(path.join(dsDir, "index.json"), JSON.stringify(all.index, null, 2) + "\n");
  for (const [id, doc] of Object.entries(all.documents)) await fs.writeFile(path.join(dsDir, `${id}.json`), JSON.stringify(doc, null, 2) + "\n");
  console.log(`wrote ${path.relative(root, dsDir)}/: index.json and ${all.index.count} design systems`);

  // The same as DESIGN.md (google-labs-code/design.md): one for the brand, one per document.
  const mdDir = path.join(out, "design-md");
  await fs.rm(mdDir, { recursive: true, force: true });
  await fs.mkdir(mdDir, { recursive: true });
  await fs.writeFile(path.join(mdDir, "DESIGN.md"), await (await fetch(`${base}/api/design-md?sessionId=${sessionId}`)).text());
  for (const id of Object.keys(all.documents)) {
    await fs.mkdir(path.join(mdDir, id), { recursive: true });
    await fs.writeFile(path.join(mdDir, id, "DESIGN.md"), await (await fetch(`${base}/api/design-md?sessionId=${sessionId}&doc=${encodeURIComponent(id)}`)).text());
  }
  console.log(`wrote ${path.relative(root, mdDir)}/: DESIGN.md and ${Object.keys(all.documents).length} document DESIGN.md files`);
}
