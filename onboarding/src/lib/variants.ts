// The answer "each": both values are right, each in its own context (docs/plans/brand-variants.md, section 2).
// The master keeps one value; the other becomes a Variant that applies only where its scope says. Nothing goes on
// the avoid list. Pure code on the session; the engine calls it, `reconcileVariants` keeps it right after a new analysis.

import { deltaE00 } from "./color";
import { sameName } from "./analyze";
import { contextPhrase, offersEach } from "./context-question";
export { offersEach, eachPromise } from "./context-question";
import { DEFAULT_FALLS_BACK, DEFAULT_PRECEDENCE, FIELD_OF, VARIANTS_SCHEMA, type Overlay, type VariantsKey } from "./resolve";
import type { ScopeAxis } from "./scope";
import type { Question, Rule, Session, Token, Variant } from "./types";

const AXES: ScopeAxis[] = ["unit", "audience", "channel", "locale"];
const kindOf = (path: string): Token["$type"] => (path.startsWith("font.") ? "fontFamily" : "color");
/** Two values of one kind are the same: under 2 ΔE00 for colours (the merge limit of the analysis), the same name for typefaces. */
export const sameVariantValue = (path: string, a: string, b: string) =>
  kindOf(path) === "color" ? (/^#[0-9a-f]{6}$/i.test(a) && /^#[0-9a-f]{6}$/i.test(b) ? deltaE00(a, b) < 2 : a.toLowerCase() === b.toLowerCase()) : sameName(a) === sameName(b);

const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * Applies "each" to the session. Returns the sentence to say, or null when the question does not offer it
 * (the caller then changes nothing). Earlier variants of the same question are replaced.
 */
export function applyEach(session: Session, q: Question, token: Token | undefined, what: string, now: () => string): string | null {
  if (!offersEach(q) || !token) return null;
  const c = q.context!;
  const axis = c.axis!;
  const over = q.options[c.override === "A" ? 0 : 1];
  const master = q.options[c.override === "A" ? 1 : 0];
  const values = c.scopes!.map((s) => s[axis]!).filter(Boolean);
  const phrase = contextPhrase(axis, values);
  const field = FIELD_OF[q.token_path] ?? q.token_path;
  const at = now();

  clearVariants(session, q.id);
  q.status = "answered";
  session.rule_set_version += 1;
  Object.assign(token, { value: master.value, status: "confirmed", confidence: 0.8, confirmed_by: "onboarding user", confirmed_at: at });

  const sources = [
    ...new Set(
      (token.score_breakdown.find((x) => x.value === over.value || x.variants.includes(over.value))?.evidence ?? []).flatMap((id) => {
        const e = session.evidence.find((x) => x.id === id);
        return e ? [e.source_name] : [];
      }),
    ),
  ];
  session.variants = [
    ...(session.variants ?? []),
    ...values.map((v): Variant => ({
      id: `${q.token_path}@${axis}=${v}`,
      scope: { [axis]: v },
      kind: "token",
      path: q.token_path,
      field,
      value: over.value,
      replaces: master.value,
      status: "confirmed",
      sources,
      question_id: q.id,
      confirmed_by: "onboarding user",
      confirmed_at: at,
    })),
  ];

  const ruleId = `${q.token_path.replace(/\./g, "-")}-value`;
  const masterStatement = q.kind === "color" ? `Use ${master.value} for ${what}.` : `Set ${what} in ${master.value}.`;
  const scopedStatement = q.kind === "color" ? `Use ${over.value} for ${what} in ${phrase}.` : `Set ${what} in ${over.value} in ${phrase}.`;
  const spec = (value: string, extra: Record<string, unknown>) =>
    q.kind === "color"
      ? { type: "color_equals", token: q.token_path, expected: value, banned: [], tolerance_de00: 2, question_id: q.id, ...extra }
      : { type: "font_family", token: q.token_path, expected: value, banned: [], question_id: q.id, ...extra };
  const base = { rationale: `The owner said both are right, each in its own place. ${q.reason}`, severity: "blocking" as const, check_kind: "exact" as const, status: "confirmed" as const, prior: 0.5, posterior: 0.8, source: "onboarding" as const, version: session.rule_set_version, confirmed_by: "onboarding user", confirmed_at: at };
  session.rules = session.rules.filter((r) => r.id !== ruleId);
  session.rules.push({ ...base, id: ruleId, statement: masterStatement, scope: { doc_types: ["*"], medium: ["*"] }, check_spec: spec(master.value, {}) });
  const scopedRule: Rule = { ...base, id: `${ruleId}-${slugOf(`${axis}-${values.join("-")}`)}`, statement: scopedStatement, scope: { doc_types: ["*"], medium: ["*"], [axis]: values }, check_spec: spec(over.value, { replaces_statement: masterStatement }) };
  session.scoped_rules = [...(session.scoped_rules ?? []).filter((r) => r.id !== scopedRule.id), scopedRule];

  session.exemplars = session.exemplars.filter((e) => e.answer_meta.question_id !== q.id);
  session.exemplars.push(
    { polarity: "good", rule_ids: [ruleId], content: `${master.value}, everywhere else`, why: "Both values are right; the owner chose this one for everything else.", source: "onboarding_pair", answer_meta: { question_id: q.id, chosen: "each" } },
    { polarity: "good", rule_ids: [scopedRule.id], content: `${over.value} in ${phrase}`, why: "Both values are right; the owner chose this one for this context only.", source: "onboarding_pair", answer_meta: { question_id: q.id, chosen: "each" } },
  );
  return `Noted: ${over.value} in ${phrase}, ${master.value} everywhere else. I won't flag either one.`;
}

/** Forgets what an earlier "each" answer to one question stored (a new answer to it, or a first one). */
export function clearVariants(session: Session, questionId: string) {
  if (session.variants) session.variants = session.variants.filter((v) => v.question_id !== questionId);
  if (session.scoped_rules) session.scoped_rules = session.scoped_rules.filter((r) => r.check_spec.question_id !== questionId);
  if (!session.variants?.length) delete session.variants;
  if (!session.scoped_rules?.length) delete session.scoped_rules;
}

const knows = (t: Token, value: string) => sameVariantValue(t.path, t.value, value) || t.score_breakdown.some((c) => sameVariantValue(t.path, c.value, value) || c.variants.some((x) => sameVariantValue(t.path, x, value)));

/**
 * Runs after every new analysis. Each variant stays tied to the master value it stands in for: by its token path
 * while a token there still knows that value, else by value, because a colour's path can move with a new source.
 * A variant that now equals the master is removed. One that finds no token is kept, marked for review, and
 * never applied: nothing is deleted silently.
 */
export function reconcileVariants(session: Session) {
  if (!session.variants?.length) return;
  const keep: Variant[] = [];
  for (const v of session.variants) {
    const type = kindOf(v.path);
    const here = session.tokens.find((t) => t.path === v.path && t.$type === type && t.status !== "accident" && knows(t, v.replaces));
    const token = here ?? session.tokens.find((t) => t.$type === type && t.status !== "accident" && sameVariantValue(t.path, t.value, v.replaces));
    if (!token) {
      keep.push({ ...v, needs_review: true });
      continue;
    }
    if (sameVariantValue(token.path, v.value, token.value)) continue; // the master caught up with it
    const { needs_review: _gone, ...rest } = v;
    keep.push({ ...rest, path: token.path, field: FIELD_OF[token.path] ?? v.field });
  }
  if (keep.length) session.variants = keep;
  else delete session.variants;
  // a scoped rule lives as long as a variant of its question does
  if (session.scoped_rules) {
    const live = new Set((session.variants ?? []).map((v) => v.question_id));
    session.scoped_rules = session.scoped_rules.filter((r) => live.has(r.check_spec.question_id as string));
    if (!session.scoped_rules.length) delete session.scoped_rules;
  }
}

/** The `variants` key of master_brand.json; undefined (no key at all) when the owner never said "each". */
export function variantsExport(session: Session): VariantsKey | undefined {
  const vs = session.variants ?? [];
  const rules = session.scoped_rules ?? [];
  if (!vs.length && !rules.length) return undefined;
  const groups = new Map<string, Overlay>();
  const observed: VariantsKey["observed"] = [];
  for (const v of vs) {
    if (v.needs_review || v.status === "observed") {
      observed.push({ scope: v.scope, field: v.field, value: v.value, sources: v.sources, note: v.needs_review ? "No value of the brand matches the one this stands in for any more. Not applied: please look at it." : "Seen in this context only. Not applied." });
      continue;
    }
    const key = `${v.status}|${AXES.map((a) => v.scope[a] ?? "").join("|")}`;
    const o = groups.get(key) ?? { scope: v.scope, set: {}, replaces: {}, status: v.status, confirmed_by: v.confirmed_by, confirmed_at: v.confirmed_at, sources: [] };
    o.set[v.field] = v.value;
    o.replaces![v.field] = v.replaces;
    o.sources = [...new Set([...(o.sources ?? []), ...v.sources])];
    groups.set(key, o);
  }
  const seen = (axis: ScopeAxis) => [...new Set([...vs.map((v) => v.scope[axis]), ...rules.flatMap((r) => r.scope[axis] ?? [])].filter((x): x is string => !!x))].sort();
  const channels = [...new Set([...seen("channel"), ...seen("channel").flatMap((c) => DEFAULT_FALLS_BACK.channel[c as "office" | "system"] ?? [])])].sort();
  return {
    schema: VARIANTS_SCHEMA,
    audiences: seen("audience"),
    channels,
    locales: seen("locale"),
    falls_back: { channel: Object.fromEntries(Object.entries(DEFAULT_FALLS_BACK.channel).filter(([c]) => channels.includes(c))) },
    precedence: DEFAULT_PRECEDENCE,
    overlays: [...groups.values()],
    observed,
    rules: rules.map((r) => ({
      statement: r.statement,
      scope: Object.fromEntries(AXES.flatMap((a) => (r.scope[a]?.length ? [[a, r.scope[a]!]] : []))),
      token: String(r.check_spec.token ?? ""),
      replaces: String(r.check_spec.replaces_statement ?? "") || undefined,
    })),
  };
}
