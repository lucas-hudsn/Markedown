// Pure, testable filtering and inline-editing helpers for Platform Memory 4-scope governance rules.

export type RuleScopeKey =
  | "presentation_rules"
  | "visual_edit_rules"
  | "document_rules"
  | "copywriting_rules";

export const RULE_SCOPE_KEYS: readonly RuleScopeKey[] = [
  "presentation_rules",
  "visual_edit_rules",
  "document_rules",
  "copywriting_rules",
] as const;

export type RuleScopeLists = Partial<Record<RuleScopeKey, readonly string[]>>;

export interface IndexedRule {
  scope: RuleScopeKey;
  index: number;
  text: string;
}

export interface FilterRulesOptions {
  scopeFilter: "all" | RuleScopeKey;
  query: string;
}

export type FilteredRulesByScope = Record<RuleScopeKey, IndexedRule[]>;

export type UpdateRuleResult =
  | { ok: true; next: string[] }
  | { ok: false; error: string };

/**
 * Filters rules across the 4 governance scopes by active scope filter and
 * case-insensitive search query, returning matches grouped by scope while
 * preserving each rule's exact original index in `learned_preferences[scope]`.
 */
export function filterRulesByScopeAndQuery(
  scopeLists: RuleScopeLists,
  opts: FilterRulesOptions,
): FilteredRulesByScope {
  const scopeFilter = opts.scopeFilter;
  const normalizedQuery = (opts.query ?? "").trim().toLowerCase();

  const grouped: FilteredRulesByScope = {
    presentation_rules: [],
    visual_edit_rules: [],
    document_rules: [],
    copywriting_rules: [],
  };

  for (const scope of RULE_SCOPE_KEYS) {
    if (scopeFilter !== "all" && scopeFilter !== scope) continue;
    const list = scopeLists[scope] ?? [];
    for (let index = 0; index < list.length; index += 1) {
      const text = list[index];
      if (!normalizedQuery || text.toLowerCase().includes(normalizedQuery)) {
        grouped[scope].push({ scope, index, text });
      }
    }
  }

  return grouped;
}

/** Counts total matching rules across all 4 scopes in a grouped filter result. */
export function countFilteredRules(grouped: FilteredRulesByScope): number {
  let total = 0;
  for (const scope of RULE_SCOPE_KEYS) {
    total += grouped[scope].length;
  }
  return total;
}

/**
 * Replaces a single rule at `index` with trimmed `nextText` without mutating `list`.
 * Rejects out-of-bounds indices, blank text, and duplicate entries in the same scope
 * (case-insensitive after trimming, excluding the rule at `index` itself).
 */
export function updateRuleAtIndex(
  list: readonly string[],
  index: number,
  nextText: string,
): UpdateRuleResult {
  if (!Number.isInteger(index) || index < 0 || index >= list.length) {
    return { ok: false, error: "Rule index is out of range." };
  }

  const trimmed = typeof nextText === "string" ? nextText.trim() : "";
  if (!trimmed) {
    return { ok: false, error: "Rule statement cannot be empty." };
  }

  const normalized = trimmed.toLowerCase();
  for (let i = 0; i < list.length; i += 1) {
    if (i === index) continue;
    if (list[i].trim().toLowerCase() === normalized) {
      return { ok: false, error: "A matching rule already exists in this scope." };
    }
  }

  const next = [...list];
  next[index] = trimmed;
  return { ok: true, next };
}
