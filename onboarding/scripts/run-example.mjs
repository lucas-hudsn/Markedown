// Runs the example end to end through the local server and writes data/examples/example-output.json.
//   1. start the app:  npm run dev
//   2. in a second terminal:  npm run example
// It needs the Spark (local models). Web research is used if Tavily answers.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const base = process.env.ONBOARDING_URL ?? "http://localhost:3100";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function call(route, body, method = "POST") {
  const res = await fetch(base + route, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${route}: ${data.error ?? res.status}`);
  for (const line of data.say ?? []) console.log("  guide:", line);
  return data;
}

console.log("1 start");
let { session } = await call("/api/session");
const sessionId = session.id;

console.log("2 company");
({ session } = await call("/api/company", {
  sessionId,
  name: "Mustermann Präzisionstechnik",
  description: "We make CNC turned and milled precision parts and assemblies for machine builders.",
}));
if (!session.company) throw new Error("the company was not classified; is the Spark reachable?");

console.log("3 document plan: the user says yes to what the guide asked about");
({ session } = await call("/api/agent", { sessionId, text: "Yes, both please.", via: "text" }));
if (session.step === "plan") ({ session } = await call("/api/agent", { sessionId, text: "No, that's everything.", via: "text" }));

console.log("4 upload the example document");
{
  // the specimen itself, whatever EXAMPLE_SET says
  const form = new FormData();
  form.set("sessionId", sessionId);
  form.set("file", new Blob([await fs.readFile(path.join(root, "data", "examples", "example-document.pdf"))], { type: "application/pdf" }), "example-document.pdf");
  const res = await fetch(base + "/api/upload", { method: "POST", body: form });
  const data = await res.json();
  if (!res.ok) throw new Error(`/api/upload: ${data.error ?? res.status}`);
  for (const line of data.say ?? []) console.log("  guide:", line);
  session = data.session;
}

console.log("5 decisions: the brand guide is right both times");
for (const q of session.questions.filter((x) => x.status === "open")) {
  console.log("  user: A  (", q.title, ")");
  ({ session } = await call("/api/answer", { sessionId, questionId: q.id, choice: "A" }));
}

const profile = await (await fetch(`${base}/api/profile?sessionId=${sessionId}`)).json();
const out = path.join(root, "data", "examples", "example-output.json");
await fs.writeFile(out, JSON.stringify(profile, null, 2) + "\n");
console.log(`\nwrote ${path.relative(root, out)}: ${profile.tokens.length} tokens, ${profile.rules.length} rules, ${profile.evidence.length} evidence rows`);

// The same result in the team's contract format (see the repo README).
const master = await (await fetch(`${base}/api/master-brand?sessionId=${sessionId}`)).text();
const masterOut = path.join(root, "data", "examples", "example-master_brand.json");
await fs.writeFile(masterOut, master);
console.log(`wrote ${path.relative(root, masterOut)}`);

// One design system per planned document: index.json plus a file each.
{
  const all = await (await fetch(`${base}/api/design-systems?sessionId=${sessionId}&all=1`)).json();
  const dsDir = path.join(path.join(root, "data", "examples"), "design-systems");
  await fs.rm(dsDir, { recursive: true, force: true });
  await fs.mkdir(dsDir, { recursive: true });
  await fs.writeFile(path.join(dsDir, "index.json"), JSON.stringify(all.index, null, 2) + "\n");
  for (const [id, doc] of Object.entries(all.documents)) await fs.writeFile(path.join(dsDir, `${id}.json`), JSON.stringify(doc, null, 2) + "\n");
  console.log(`wrote ${path.relative(root, dsDir)}/: index.json and ${all.index.count} design systems`);
}
