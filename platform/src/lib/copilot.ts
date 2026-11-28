// Canned Copilot answers built from the brand file. Stands in for the Brand Advisor agent.

import { contrast, fileHealth, isHex, paletteName, type Pending } from "./brand";
import { ARTIFACTS, suggestionsFor } from "./demo";
import type { MasterBrand } from "./types";

export type CopilotAction = "missing" | "tone" | "audience";

export interface Message {
  from: "agent" | "user";
  text: string;
  refs?: string[];
  action?: CopilotAction;
}

export const ACTION_LABEL: Record<CopilotAction, string> = {
  missing: "Show missing fields",
  tone: "Open in editor",
  audience: "Open in editor",
};

export function greeting(b: MasterBrand): Message {
  const missing = fileHealth(b, {}).missing.length;
  const ob = b.onboarding;
  return {
    from: "agent",
    text:
      `I’ve read ${b.identity.name}’s brand file: ${ob.palette.length} colors, ${ob.type_scale.length} type styles, ${ob.sources.length} sources.` +
      (missing ? ` ${missing} fields have no evidence yet — I can draft them from your sources.` : " Every field has a value."),
    refs: ["master_brand.json"],
    action: missing ? "missing" : undefined,
  };
}

export function reply(q: string, b: MasterBrand, pending: Pending): Omit<Message, "from"> {
  const t = q.toLowerCase();
  const c = b.visuals.colors;
  const missing = fileHealth(b, pending).missing.map((m) => m.label.toLowerCase());
  const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] ?? "");

  if (/missing|complete|fill|evidence/.test(t)) {
    if (!missing.length) return { text: "Nothing is missing — every field in the brand file has a value.", refs: ["File health"] };
    return { text: `Missing: ${list(missing)}. Tone of voice has the biggest impact on generated copy — start there?`, refs: ["File health"], action: "tone" };
  }
  if (/tone|voice/.test(t)) {
    const s = suggestionsFor(b, "identity.tone_of_voice").slice(0, 3);
    return {
      text: s.length ? `From your sources I’d go with: ${s.join(", ")}. Short sentences, outcome-first, no hype.` : "I need more copy from your sources to suggest a tone of voice.",
      refs: b.onboarding.sources.filter((x) => x.kind === "web").slice(0, 2).map((x) => x.name),
      action: "tone",
    };
  }
  if (/audience|who/.test(t)) {
    const s = suggestionsFor(b, "identity.target_audience")[0];
    return { text: s ? `Your site speaks to ${s}.` : "Your sources don’t name an audience yet.", refs: b.source_url ? [b.source_url] : [], action: "audience" };
  }
  if (/contrast|color|colour|palette|accessib/.test(t) && isHex(c.primary) && isHex(c.background)) {
    const bgName = paletteName(b, c.background) ?? c.background;
    const parts = [`${paletteName(b, c.primary) ?? "Primary"} on ${bgName} is ${contrast(c.primary, c.background).toFixed(1)}:1.`];
    if (isHex(c.accent)) {
      const r = contrast(c.accent, c.background);
      parts.push(`${paletteName(b, c.accent) ?? "Accent"} ${c.accent} reaches ${r.toFixed(1)}:1${r < 4.5 ? ", so keep it for large type and highlights." : " — fine for body text."}`);
    }
    return { text: parts.join(" "), refs: ["Colors", "Contrast check"] };
  }
  if (/least|fix|improve|on-brand/.test(t)) {
    const worst = [...ARTIFACTS].sort((a, x) => a.score - x.score)[0];
    const issues = [
      b.onboarding.avoid.fonts[0] && `body text falls back to ${b.onboarding.avoid.fonts[0]} (on your avoid list)`,
      b.onboarding.avoid.colors[0] && c.text_primary && `headings use ${b.onboarding.avoid.colors[0]} instead of ${paletteName(b, c.text_primary) ?? "text"} ${c.text_primary}`,
    ].filter(Boolean) as string[];
    return { text: `${worst.name} scores ${worst.score}${issues.length ? `: ${list(issues)}` : ""}. I can fix ${issues.length > 1 ? "both" : "it"}.`, refs: [worst.name] };
  }
  if (/sync|source/.test(t)) {
    return { text: `I’ll re-read all ${b.onboarding.sources.length} sources and show a diff before anything is overwritten. Your drafts stay untouched.`, refs: ["Sources"] };
  }
  if (/generate|deck|proposal|letter|invoice|quote|one-pager|signature|order|draft/.test(t)) {
    const font = b.visuals.typography.body_font ?? "your body font";
    const rules = b.learned_preferences.presentation_rules.length;
    return {
      text: `I’ll build it on ${paletteName(b, c.primary) ?? "your primary color"}, ${paletteName(b, c.text_primary) ?? "your text color"} and ${font}${rules ? `, following ${rules === 2 ? "both" : `all ${rules}`} rules` : ""}.` +
        (missing.includes("tone of voice") ? " Filling in tone of voice first would make the copy noticeably sharper." : ""),
      refs: ["Document plan", "Rules"],
      action: missing.includes("tone of voice") ? "tone" : undefined,
    };
  }
  return {
    text: missing.length ? `The visual system is well documented. The gaps are: ${list(missing.slice(0, 3))}. Want to fill those first?` : "The brand file is complete. Ask me to generate something.",
    refs: ["File health"],
    action: missing.length ? "missing" : undefined,
  };
}
