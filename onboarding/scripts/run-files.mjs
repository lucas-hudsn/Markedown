// Rehearses a demo from the terminal: a company name, then your own PDFs, through the running server.
//   npm run dev                                        (terminal 1)
//   npm run try -- "telli" booklet.pdf deck.pdf        (terminal 2)
//   npm run try -- "telli" --website https://www.telli.com booklet.pdf
//   npm run try -- "telli" booklet.pdf terms.pdf --answers A,B     (your answers, in the order asked)
// The company step is the one that uses Tavily: it looks the company up, finds its own site and
// brand pages, and the guide reads them before your files.
// Answers without --answers: A everywhere, except "both" where two declared values compete. A is the declared
// value if there is one; if neither is declared, A is only the value with more weight, not the right one.
import fs from "node:fs/promises";
import path from "node:path";

const base = process.env.ONBOARDING_URL ?? "http://localhost:3100";
const args = process.argv.slice(2);
const at = args.indexOf("--website");
const website = at >= 0 ? args.splice(at, 2)[1] : undefined;
const ans = args.indexOf("--answers");
const answers = ans >= 0 ? args.splice(ans, 2)[1].split(",").map((x) => x.trim()) : [];
const [name, ...files] = args;
if (!name) {
  console.error('usage: npm run try -- "<company name>" [--website <url>] [--answers A,B,both] <file.pdf> [<file.pdf> ...]');
  process.exit(1);
}

const started = Date.now();
const lap = () => `${((Date.now() - started) / 1000).toFixed(0)}s`;
const say = (data) => {
  for (const line of data.say ?? []) console.log(`  guide (${lap()}):`, line);
};
async function call(route, body) {
  const res = await fetch(base + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json();
  if (!res.ok) throw new Error(`${route}: ${data.error ?? res.status}`);
  say(data);
  return data;
}

let { session } = await call("/api/session");
const sessionId = session.id;

console.log(`1 company: ${name}${website ? ` (${website})` : ""}`);
({ session } = await call("/api/company", { sessionId, name, website }));
if (!session.company) throw new Error("the company was not classified; is the Spark reachable?");
const r = session.company.research;
console.log(`  web research: ${r.mode}, ${r.sources.length} sources, own site ${r.website ?? "not found"}, design system and brand pages: ${(r.brand_pages ?? []).map((p) => p.url).join(", ") || "none"}`);

console.log(`2 files (${files.length})`);
for (const file of files) {
  const form = new FormData();
  form.set("sessionId", sessionId);
  form.set("file", new File([await fs.readFile(file)], path.basename(file), { type: "application/pdf" }));
  const res = await fetch(base + "/api/upload", { method: "POST", body: form });
  const data = await res.json();
  if (!res.ok) throw new Error(`${path.basename(file)}: ${data.error ?? res.status}`);
  say(data);
  session = data.session;
}

console.log("3 documents: accept the plan as proposed");
({ session } = await call("/api/plan", { sessionId, confirm: true }));

console.log("4 decisions");
let asked = 0;
for (const q of session.questions.filter((x) => x.status === "open")) {
  const given = answers[asked++];
  const choice = ["A", "B", "both", "neither"].find((c) => c.toLowerCase() === given?.toLowerCase()) ?? (q.options.every((o) => o.declared) ? "both" : "A");
  console.log(`  user: ${choice}${given ? "" : " (default)"}  ( ${q.title} )`);
  ({ session } = await call("/api/answer", { sessionId, questionId: q.id, choice }));
}
if (!session.questions.length) console.log("  (nothing to decide)");

console.log("\nsources");
for (const f of session.files) {
  const label = f.labels[0] ? `${f.labels[0].doc_type_label} ${Math.round(f.labels[0].confidence * 100)} %` : "not labelled";
  const how = f.picture_only ? "pictures only, colours from pixels" : f.found_by_guide ? "found by the web research" : f.kind === "web" ? "web page" : "PDF";
  console.log(`  ${f.name.padEnd(34)} ${label.padEnd(26)} ${how}`);
}
console.log("\nvalues");
for (const t of session.tokens.filter((x) => x.status !== "accident"))
  console.log(`  ${t.path.padEnd(22)} ${t.value.padEnd(14)} ${t.status.padEnd(10)} ${t.declared ? "stated in writing" : "measured"}${t.name ? `, "${t.name}"` : ""}`);
console.log(`\nsession ${sessionId}, ${lap()} in total. Open http://localhost:3100 and it is not shown there: the page keeps its own session.`);
