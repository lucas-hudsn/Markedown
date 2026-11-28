// What the owner can say about a rule read from a brand guide's own text, and what each answer does to the session.
//
//   candidate  nobody has decided yet
//   unsure     the owner looked at it and cannot say yet: kept, listed for review, never enforced or exported as a rule
//   confirmed  the owner said yes: it counts
//   (dropped)  the owner said no: the rule is removed
//
// Every state can be left again: an unsure rule can be confirmed or dropped later, and a confirmed or unsure rule
// can be reopened. No model, no I/O, and no server imports: the card on the page reads the same groups.

import type { Rule, Session } from "./types";

export type RuleAction = "confirm" | "unsure" | "drop" | "reopen";
export const RULE_ACTIONS: readonly RuleAction[] = ["confirm", "unsure", "drop", "reopen"];

export type VoiceFact = { kind: "tone"; words: string[] } | { kind: "audience" };
type VoiceTaken = NonNullable<Rule["voice_taken"]>;

/** A sentence copied from a guide's text (a rule, or a voice fact), as opposed to a rule made from an A/B answer. */
export const isGuideRule = (r: Rule) => r.check_spec.type === "guide_statement";

/** The tone words or the audience sentence a rule carries, if it is a voice fact and not a rule proper. */
export const voiceFact = (r: Rule): VoiceFact | null => (typeof r.check_spec.voice === "object" && r.check_spec.voice !== null ? (r.check_spec.voice as VoiceFact) : null);

/** The rules a guide states, by where the owner's decision stands. */
export function guideRulesByState(rules: Rule[]) {
  const all = rules.filter(isGuideRule);
  return {
    all,
    undecided: all.filter((r) => r.status === "candidate"),
    unsure: all.filter((r) => r.status === "unsure"),
    confirmed: all.filter((r) => r.status === "confirmed"),
  };
}

const lower = (w: string) => w.toLowerCase();

/** A confirmed voice fact becomes part of the brand's voice: its tone words, or its sentence as the audience. */
function takeVoice(session: Session, rule: Rule) {
  const fact = voiceFact(rule);
  if (!fact) return;
  const v = (session.voice ??= { tone_of_voice: [], target_audience: null, keywords: [], sources: [] });
  // Written down per rule, because the voice also holds words a guide states outright: taking a yes back
  // must remove what this rule added and nothing else.
  const taken: VoiceTaken = { tone: [], audience: false, source: false };
  if (fact.kind === "tone") {
    const before = new Set(v.tone_of_voice);
    v.tone_of_voice = [...new Set([...v.tone_of_voice, ...fact.words.map(lower)])].slice(0, 8);
    taken.tone = v.tone_of_voice.filter((w) => !before.has(w));
  } else if (v.target_audience == null) {
    v.target_audience = rule.statement;
    taken.audience = true;
  }
  v.confirmed = true;
  const source = String(rule.check_spec.source_name ?? "");
  if (source && !v.sources.includes(source)) {
    v.sources.push(source);
    taken.source = true;
  }
  rule.voice_taken = taken;
}

/**
 * What a confirmed voice fact added. A rule confirmed before this was recorded has no note: it is taken to have
 * brought the words it names that stand in the voice now, and the audience if the audience is its sentence.
 */
function takenBy(rule: Rule, session: Session): VoiceTaken {
  if (rule.voice_taken) return rule.voice_taken;
  const fact = voiceFact(rule);
  const v = session.voice;
  return (rule.voice_taken = {
    tone: fact?.kind === "tone" && v ? fact.words.map(lower).filter((w) => v.tone_of_voice.includes(w)) : [],
    audience: fact?.kind === "audience" && v?.target_audience === rule.statement,
    source: false,
  });
}

/**
 * The owner took a yes back (unsure, reopened or dropped): what the rule added leaves the voice again.
 * A word, the audience or a source that another rule still confirms stays, and that rule now answers for it.
 * Call it after the rule's status has changed.
 */
function giveBackVoice(session: Session, rule: Rule) {
  const fact = voiceFact(rule);
  const v = session.voice;
  if (!fact || !v) return;
  const others = session.rules.filter((r) => r !== rule && r.status === "confirmed" && voiceFact(r));
  const taken = takenBy(rule, session);
  for (const word of taken.tone) {
    const heir = others.find((r) => {
      const f = voiceFact(r)!;
      return f.kind === "tone" && f.words.some((w) => lower(w) === word);
    });
    if (!heir) v.tone_of_voice = v.tone_of_voice.filter((w) => w !== word);
    else if (!takenBy(heir, session).tone.includes(word)) takenBy(heir, session).tone.push(word);
  }
  if (taken.audience) {
    const heir = others.find((r) => voiceFact(r)!.kind === "audience");
    v.target_audience = heir ? heir.statement : null;
    if (heir) takenBy(heir, session).audience = true;
  }
  if (taken.source) {
    const source = String(rule.check_spec.source_name ?? "");
    const heir = others.find((r) => String(r.check_spec.source_name ?? "") === source);
    if (heir) takenBy(heir, session).source = true;
    else v.sources = v.sources.filter((s) => s !== source);
  }
  // "confirmed" says the owner said yes to at least one voice fact: true only while one is left
  if (others.length) v.confirmed = true;
  else delete v.confirmed;
  delete rule.voice_taken;
}

/** The status each action leaves a rule in; a dropped rule is removed instead. */
const LEAVES: Record<Exclude<RuleAction, "drop">, Rule["status"]> = { confirm: "confirmed", unsure: "unsure", reopen: "candidate" };

/**
 * Applies the owner's decision to guide rules and returns the rules it changed.
 *
 * `ids`: rule ids, or "all" for every rule nobody has decided yet. "all" leaves unsure rules alone: the owner
 * set those aside one by one, and a sweep must not decide them.
 * The rule set gets a new version whenever the set of confirmed rules changes, in either direction.
 */
export function applyRuleDecision(session: Session, ids: string[] | "all", action: RuleAction, by = "onboarding user", at = new Date().toISOString()): Rule[] {
  const picked = session.rules.filter(
    (r) =>
      isGuideRule(r) &&
      (r.status === "candidate" || r.status === "unsure" || r.status === "confirmed") &&
      (ids === "all" ? r.status === "candidate" : ids.includes(r.id)) &&
      (action === "drop" || r.status !== LEAVES[action]), // already there: nothing to do, and no new version
  );
  if (!picked.length) return [];
  if (action === "confirm" || picked.some((r) => r.status === "confirmed")) session.rule_set_version += 1;
  for (const r of picked) {
    const wasConfirmed = r.status === "confirmed";
    delete r.confirmed_by;
    delete r.confirmed_at;
    delete r.unsure_by;
    delete r.unsure_at;
    if (action === "confirm") {
      Object.assign(r, { status: "confirmed", posterior: 0.8, version: session.rule_set_version, confirmed_by: by, confirmed_at: at });
      takeVoice(session, r);
      continue;
    }
    // every other answer leaves the rule without a yes: back to what was believed before anyone answered
    r.posterior = r.prior;
    if (action === "unsure") Object.assign(r, { status: "unsure", unsure_by: by, unsure_at: at });
    else r.status = "candidate"; // reopened; a dropped rule is removed below, and must not count as confirmed while its voice is given back
    if (wasConfirmed) giveBackVoice(session, r);
  }
  if (action === "drop") session.rules = session.rules.filter((r) => !picked.includes(r));
  return picked;
}

/**
 * One sentence for the guide to say after a decision, with what is still left. It does not say where the
 * sentences come from: card 5 also lists sentences from story pages and Instagram captions, which are no guide's text.
 */
export function decisionSentence(action: RuleAction, changed: number, left: { undecided: number; unsure: number }): string {
  const what = changed === 1 ? "one rule" : `${changed} rules`;
  const head =
    action === "confirm"
      ? `Confirmed ${what}.`
      : action === "drop"
        ? `Dropped ${what}.`
        : action === "unsure"
          ? `Marked ${what} as unsure. ${changed === 1 ? "It is" : "They are"} kept for review and not used as ${changed === 1 ? "a rule" : "rules"}.`
          : `Reopened ${what}. ${changed === 1 ? "It is" : "They are"} undecided again.`;
  const tail = [left.undecided ? `${left.undecided} still to decide` : "", left.unsure ? `${left.unsure} to review` : ""].filter(Boolean).join(", ");
  return head + (tail ? ` ${tail}.` : "");
}
