// Types of the brand advisor (docs/plans/brand-advisor.md, section 4). Step 1a holds only what detection needs;
// the rest of AdvisorState (constraints, pairs, proposal) comes with the later steps, as optional fields.

export type ThinSignId = "T1" | "T2" | "T3" | "T4" | "T5" | "T6" | "T7" | "T8" | "T9";

export type ThinReport = {
  /** empty: nothing to measure. thin: the advisor is offered. partial: some gaps, no offer. enough: the normal path has what it needs. */
  level: "empty" | "thin" | "partial" | "enough";
  /** one entry per sign; `thin` says whether it holds, `says` is one plain sentence for the owner */
  signs: { id: ThinSignId; thin: boolean; says: string }[];
  /** what was found, in words for the owner: "your front page", "a logo", "colour #B4532A" */
  found: string[];
  /** what was not found, in words for the owner: "no brand guide", "nothing about how you write" */
  missing: string[];
  /** independent sources: all pages of one website count once */
  sources: number;
  /** text read in web pages (characters); text of files only when the caller passed it in */
  text_chars: number;
};

/** One pick among the three directions. Recorded only: in step 1b it changes no field and no document. */
export type AdvisorAnswer = {
  pair: "direction";
  /** the direction ids shown, in the order A, B, C */
  shown: string[];
  /** the direction id picked */
  choice: string;
  key: "A" | "B" | "C";
  via: "click" | "voice" | "text";
  /** what the owner said, when it was said */
  heard?: string;
  at: string;
};

export type AdvisorState = {
  /** picked: the owner chose a direction; it is recorded and changes no brand field */
  state: "offered" | "asking" | "picked" | "proposed" | "accepted" | "declined";
  /** why it was offered, as measured then */
  thin: ThinReport;
  /** the direction ids shown first, in the order A, B, C */
  shown?: string[];
  /** what the company's own material fixed when the directions were shown */
  kept?: Constraint[];
  answers?: AdvisorAnswer[];
};

// Step 1b: what the company's own material fixes, and the three directions shown first.
export type Constraint = {
  /** token path, e.g. color.primary */
  field: string;
  value: string;
  /** one plain sentence for the owner: where it comes from */
  from: string;
  status: string;
  /** what this value settles on the axes, so the advisor does not ask about it */
  settles?: { temperature?: "cool" | "warm"; volume?: "quiet" | "loud" };
};

export type Direction = {
  id: string;
  name: string;
  line: string;
  axes: Record<string, string>;
  fonts: { heading: string; body: string };
  /** "A", "B" or "C": the order shown */
  key: "A" | "B" | "C";
};
