// The onboarding result: one JSON file other parts of Markedown (MCP server, checker, editor) can read.
// Object and field names follow BUILD_PLAN §4.

import { designChoicesExport } from "./design-overrides";
import { sourceTags } from "./scope";
import { slug, taxonomyMeta } from "./taxonomy";
import type { Session } from "./types";

export function buildProfile(session: Session) {
  const c = session.company;
  const used = new Map<string, { model: string; purpose: string; calls: number; ms: number }>();
  for (const call of session.model_calls) {
    const purpose = call.purpose.replace(/ of .*$/, "").replace(/ page \d+/, " page");
    const key = `${call.model}|${purpose}`;
    const u = used.get(key) ?? { model: call.model, purpose, calls: 0, ms: 0 };
    u.calls += 1;
    u.ms += call.ms;
    used.set(key, u);
  }
  return {
    schema: "markedown.onboarding/v0.1",
    generated_at: new Date().toISOString(),
    brand: {
      slug: slug(c?.name ?? "unnamed"),
      name: c?.name ?? null,
      default_locale: "en-GB",
      summary: c?.summary ?? null,
      sector: c
        ? {
            taxonomy: `ChatGPT Business Hub categories, extracted ${String(taxonomyMeta.extracted ?? "")}`,
            sector: c.sector,
            family: c.family,
            category: c.category,
            confidence: c.confidence,
            reason: c.reason,
          }
        : null,
      research: c ? { provider: c.research.provider, mode: c.research.mode, sources: c.research.sources.map((s) => ({ title: s.title, url: s.url })), error: c.research.error } : null,
      rule_set_version: session.rule_set_version,
    },
    document_plan: session.plan
      .filter((p) => p.selected || p.covered_by.length)
      .map((p) => ({ id: p.id, label: p.label, origin: p.origin, why: p.why, status: p.covered_by.length ? "example uploaded" : "no example yet", covered_by: p.covered_by })),
    // Values the owner picked by hand for the design of a document (card 6). `tokens` below are untouched by them.
    design_choices: designChoicesExport(session),
    sources: session.files.map((f) => ({
      id: f.id,
      name: f.name,
      sha256: f.sha256,
      pages: f.pages,
      uploaded_at: f.uploaded_at,
      labels: f.labels.map((l) => ({ page: l.page, doc_type: l.doc_type, confidence: l.confidence, note: l.note })),
      ...sourceTags(f),
    })),
    tokens: session.tokens,
    rules: session.rules,
    exemplars: session.exemplars,
    questions: session.questions.map((q) => ({
      id: q.id,
      token: q.token_path,
      title: q.title,
      reason: q.reason,
      options: q.options.map((o) => ({ key: o.key, value: o.value, share: o.share, declared: o.declared })),
      status: q.status,
      answer: q.answer ?? null,
    })),
    evidence: session.evidence,
    gaps: {
      documents_without_example: session.plan.filter((p) => p.selected && !p.covered_by.length).map((p) => p.id),
      open_questions: session.questions.filter((q) => q.status === "open").map((q) => q.id),
      needs_review: session.questions.filter((q) => q.status === "review").map((q) => q.id),
      // Guide rules and voice facts the owner marked unsure. They stay in `rules` above with status "unsure" so nothing
      // is lost, and they are not rules in force: a reader enforces only status "confirmed".
      rules_to_review: session.rules
        .filter((r) => r.status === "unsure")
        .map((r) => ({ id: r.id, statement: r.statement, about: r.check_spec.topic ?? null, source: r.check_spec.source_name ?? null, unsure_by: r.unsure_by ?? null, unsure_at: r.unsure_at ?? null })),
      unconfirmed_tokens: session.tokens.filter((t) => t.status === "derived" || t.status === "question" || t.status === "conflict").map((t) => t.path),
    },
    models: {
      note: "Local models (Ollama on the DGX Spark). They classify and label; they never write a colour or font value.",
      used: [...used.values()],
    },
  };
}
