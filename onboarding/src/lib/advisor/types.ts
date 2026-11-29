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

export type AdvisorState = {
  state: "offered" | "asking" | "proposed" | "accepted" | "declined";
  /** why it was offered, as measured then */
  thin: ThinReport;
};
