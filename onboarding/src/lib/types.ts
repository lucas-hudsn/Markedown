// Shared types for the onboarding draft.
// Field names follow BUILD_PLAN §4 (Brand, Token, Rule, Exemplar, Evidence) where they exist.

import type { BrandDraft } from "./brandImport/types";
import type { SocialLink, SocialSummary } from "./social/types";

export type Step = "company" | "plan" | "upload" | "decide" | "done";

export type ModelCall = {
  id: string;
  at: string;
  purpose: string; // e.g. "classify sector"
  model: string;
  host: string; // where the model ran
  ms: number;
  load_ms?: number;
  eval_tokens?: number;
  images: number;
  system?: string;
  prompt: string;
  output: string;
  ok: boolean;
  error?: string;
  logged?: boolean; // written to the session's model-calls.jsonl, which keeps every call (the session keeps the last 60)
};

export type ResearchSource = { title: string; url: string; snippet: string };

export type Company = {
  name: string;
  website?: string;
  described_by_user?: string;
  summary: string;
  sector: string;
  family: string;
  category: string;
  confidence: number;
  reason: string;
  // How big the company is, only where a page or the search answer says so (a head count in a sentence, found by text search).
  // Missing: unknown. `quote` is the sentence, `source` the address (or "the web search") it stands in.
  size?: { band: "micro" | "small" | "medium" | "large"; employees?: number; founded?: number; quote: string; source: string };
  research: {
    provider: "tavily";
    mode: "key" | "keyless" | "unavailable";
    query?: string;
    answer?: string;
    sources: ResearchSource[];
    error?: string;
    website?: string; // the company's own site: the one the user typed, or the search result on a domain named like the company
    brand_pages?: ResearchSource[]; // the company's pages about the brand itself: its design system first (often on a domain of its own), then brand kit, press kit, style guide
  };
};

export type PlanItem = {
  id: string;
  label: string;
  why: string;
  origin: "core" | "sector" | "sector-maybe" | "suggested" | "user";
  archetype?: string; // the format this document takes (letter, slides, one-pager ...), see data/document-archetypes.json
  selected: boolean;
  asked: boolean; // the guide has asked about it out loud
  covered_by: string[]; // file ids whose pages were labelled as this type
};

export type PageLabel = {
  page: number;
  doc_type: string; // a plan item id, or "brand-guideline", or "other"
  doc_type_label: string;
  confidence: number;
  note: string;
};

export type SourceFile = {
  id: string;
  name: string;
  // a PDF file, a web page read with a headless browser, a PowerPoint / Word file, or a social profile (Instagram, read through Apify)
  kind?: "pdf" | "web" | "office" | "social";
  url?: string;
  bytes: number;
  sha256: string;
  pages: number;
  uploaded_at: string;
  thumbs: string[]; // file names under the session's upload folder
  labels: PageLabel[];
  stats: { colors: number; fonts: number; declared: number };
  picture_only?: boolean; // every measured page is a picture without text: colours come from the pixels, typefaces cannot be read
  found_by_guide?: boolean; // a page of the company's own website that the guide read after the web research
  // The page's stylesheet names a whole token system (colour palettes, type scale, spacing, components): a published
  // design system. The numbers say how much; the tokens themselves are in `file`, under the session's upload folder.
  design_system?: import("./design-tokens").DesignSystemSummary;
  read_by?: "firecrawl"; // experiment (FEATURE_BRAND_IMPORT): not read by our own browser but by Firecrawl's brand scan; its roles are hints ("scan")
  scan?: BrandDraft; // what that scan took from the page, in our own terms: shown as a preview under the source, never used as a value
  // why this source's text was read for rules and voice (guide-reading.ts); missing: it was not read
  // "social": the bio and captions of a social profile, read for the voice only and never for rules
  guide_text?: "guide" | "guide-site" | "story" | "cues" | "social";
  // kind "social": what was taken from the profile (bio, numbers, posts, hashtags, what was read for the voice). Shown under the source.
  social?: SocialSummary;
  // web: the largest headline of the page and what kind of line a local model takes it for. Only a home page's
  // headline that reads as a tagline is used as one; a news headline never is.
  headline?: { text: string; home: boolean; kind: "tagline" | "news" | "offer" | "other" | "unknown" };
  // A front page or a cover page: its style and density as picked by a local vision model and the density code
  // measured. Used for the brand file only where the two densities agree. Not confirmed by a person.
  look?: import("./look").Look;
  // The mark code cropped from this source and a local vision model (or, failing that, code's own ranking)
  // took for the company's logo. Not confirmed by a person.
  logo?: {
    image: string; // file name under the session's upload folder (PNG crop)
    url?: string; // web: the address of the asset
    has_svg: boolean; // a vector copy is stored next to the crop
    how: string; // "image inside the home link in the header", "repeats top left on 9 of 12 pages"
    picked_by: "model" | "code";
    confidence: number;
    tone?: "dark" | "light" | "colour"; // of the mark itself: a light mark is for dark backgrounds
    background?: string;
    clear_space?: number;
    candidates: number;
    confirmed?: boolean; // the owner confirmed it with "looks right"
  };
  favicon?: string; // web: the icon the page names in its head
  // Where the source applies, as far as its address, name, text and metadata say (scope.ts). Missing axis: no signal.
  scope?: { unit?: string; audience?: string; channel?: string; locale?: string };
  scope_why?: Partial<Record<"unit" | "audience" | "channel" | "locale", string>>; // one plain sentence per tag
  source_date?: string; // "2023" or "2023-05", from the file name, the text or the file's metadata
  made_with?: string; // the program that made the file (PDF producer or creator)
};

export type Evidence = {
  id: string;
  source_ref: string; // file id
  source_name: string;
  source_type?: string; // what the page was labelled as, e.g. "Brand guideline"
  source_doc_type?: string; // the label's id, e.g. "brand-guideline"
  source_pages?: number; // measured pages of the source; a source counts once however long it is
  noise?: number; // 0..1; 0.8 for a brand guide's own styling that it never names
  location: string; // "p.1", or "web page"
  page: number;
  kind: "color" | "font";
  role: string; // heading | body | fill | declared | ...
  salience: number; // 0..1 share of the page (area or characters)
  raw_value: string; // "#0050D8" or "Helvetica Neue"
  detail?: string; // e.g. "Bold 30 pt", label next to a declared value
  sample?: string; // text set in this value
  extractor: "mupdf" | "computed" | "regex" | "pixels" | "css" | "office" | "scan"; // PDF measurement, computed styles of a web page, a value found in the text, colours counted in the pixels of a picture page, a name in a stylesheet, or an Office file's XML
  hint?: string; // role "hint" only: the role a stylesheet name or a button points at (primary | secondary | accent). It names; it adds no weight
  declared: boolean;
  approx: boolean; // true for pixel counts: a picture gives the colour to within compression noise
  visible: boolean;
  authority: number; // from the page label: guideline 0.9, other documents 0.4
  scope?: { unit?: string; audience?: string; channel?: string; locale?: string }; // reserved: copied from the source in a later step
  source_date?: string; // reserved: copied from the source in a later step
};

export type Candidate = {
  value: string;
  share: number;
  score: number;
  declared: boolean;
  sources: string[]; // "file.pdf p.1"
  evidence: string[];
  variants: string[]; // near values merged in (ΔE00 < 5)
  sample?: string;
  detail?: string;
};

export type TokenStatus = "derived" | "question" | "conflict" | "confirmed" | "flexible" | "accident";

export type Token = {
  path: string; // DTCG-style, e.g. color.primary
  $type: "color" | "fontFamily";
  value: string;
  name?: string; // declared name, e.g. "Signal Blue"
  role: string;
  context: "screen-light" | "screen-dark"; // which page the value was read on: dark text on a light page, or the reverse
  status: TokenStatus;
  confidence: number;
  declared: boolean;
  score_breakdown: Candidate[];
  evidence: string[];
  confirmed_by?: string;
  confirmed_at?: string;
};

export type QuestionOption = {
  key: "A" | "B";
  value: string;
  title: string;
  detail: string;
  sample?: string;
  share: number;
  declared: boolean;
};

export type Question = {
  id: string;
  kind: "color" | "font";
  token_path: string;
  title: string;
  spoken: string; // what the guide says
  reason: string; // "asking because ..."
  // Why the two sides disagree, from the tags of the sources behind each side (context-question.ts). Wording only: no value changes.
  context?: {
    verdict: "context" | "age" | "either" | "none"; // the sides belong to different contexts, one is newer, both, or neither
    axis?: "unit" | "audience" | "channel" | "locale";
    says: string; // one plain sentence about the two sides, shown under the reason
    override?: "A" | "B"; // the side confined to a context
    scopes?: { unit?: string; audience?: string; channel?: string; locale?: string }[];
    exceptions: string[]; // sources named as the one exception to the pattern
  };
  options: [QuestionOption, QuestionOption];
  // parked: not asked, because the answer would change little or the budget of questions is used up
  status: "open" | "answered" | "review" | "parked";
  priority?: number; // 0..1: how much the answer changes what gets made (role × how undecided × how visible)
  answer?: {
    choice: "A" | "B" | "both" | "neither" | "each"; // each: both are right, each in its context (see Variant)
    via: "voice" | "click" | "text";
    heard?: string;
    at: string;
  };
};

export type Rule = {
  id: string;
  statement: string;
  rationale: string;
  // optional unit, audience, channel and locale narrow a rule to one context (a scoped rule lives in session.scoped_rules)
  scope: { doc_types: string[]; medium: string[]; unit?: string[]; audience?: string[]; channel?: string[]; locale?: string[] };
  severity: "blocking" | "warning" | "advisory";
  check_kind: "exact" | "judge" | "human_first";
  check_spec: Record<string, unknown>;
  // candidate: nobody has decided. unsure: the owner looked at it and cannot say yet; it is kept and listed for
  // review, and is neither enforced nor exported as a rule (src/lib/rule-decisions.ts).
  status: "candidate" | "unsure" | "confirmed" | "flexible";
  prior: number;
  posterior: number;
  source: "onboarding";
  version: number;
  confirmed_by?: string;
  confirmed_at?: string;
  unsure_by?: string; // who put it on the review list, and when
  unsure_at?: string;
  // a confirmed voice fact: what its yes added to the session's voice, so that taking the yes back removes exactly that
  voice_taken?: { tone: string[]; audience: boolean; source: boolean };
};

export type Exemplar = {
  polarity: "good" | "bad";
  rule_ids: string[];
  content: string;
  why: string;
  source: "onboarding_pair";
  answer_meta: { question_id: string; chosen: string };
};

export type Turn = { who: "guide" | "user"; text: string; at: string; via?: "voice" | "text" | "click" };

export type BrandStyleArchetype = "swiss-editorial-specimen" | "editorial-warm" | "minimal-technical" | "bold-modern";
export type BrandDensity = "airy" | "balanced" | "compact";
export type BrandEnrichmentProvenance = "ai_synthesized" | "confirmed" | "measured" | "derived";

export type BrandPersona = {
  persona_id: string;
  role_title: string;
  company_profile: string;
  pain_points: string[];
  evaluation_metrics: string[];
  objections: string[];
};

export type BrandMessagingPillar = {
  pillar_id: string;
  title: string;
  value_claim: string;
  proof_points: string[];
  example_metric?: string;
};

export type BrandCompetitorPositioning = {
  competitor_or_status_quo: string;
  their_weakness: string;
  our_advantage: string;
  comparison_dimension: string;
  avoid_visual_cues: string[];
};

export type BrandVoiceRewrite = {
  context: string;
  off_brand: string;
  on_brand: string;
  rationale: string;
};

export type BrandVoiceProfile = {
  formality: number;
  technicality: number;
  boldness: number;
  warmth: number;
  preferred_vocabulary: string[];
  banned_phrases: string[];
  grammar_and_mechanics: string[];
  sample_rewrites: BrandVoiceRewrite[];
};

export type BrandLocaleProfile = {
  locale_code: string;
  region_archetype: string;
  document_layout_standard: string;
  measurement_system: string;
  currency_symbol: string;
  salutation_register: string;
  persuasion_style: string;
  cultural_dont_phrases: string[];
};

export type BrandFlagshipOffering = {
  offering_id: string;
  name: string;
  drawing_or_sku?: string;
  materials?: string[];
  key_specs: string[];
  qa_standard?: string;
  typical_lead_time?: string;
  reference_unit_price?: string;
};

export type BrandCompanyProfile = {
  legal_name: string;
  founded_year?: number | null;
  headquarters: string;
  employee_band?: string;
  brand_archetype?: string;
  brand_values: string[];
  certifications: string[];
  flagship_offerings: BrandFlagshipOffering[];
  boilerplate_short?: string;
  boilerplate_long?: string;
};

export type BrandLegalMetadata = {
  street_address?: string;
  postal_code?: string;
  city?: string;
  country?: string;
  commercial_register?: string;
  managing_directors?: string[];
  vat_id?: string;
  phone?: string;
  email_sales?: string;
  website_url?: string;
  terms_url?: string;
  copyright_template?: string;
  social_links?: Record<string, string>;
};

export type BrandVisualGrammarNotes = {
  photography_lighting?: string;
  photography_do?: string[];
  photography_dont?: string[];
  iconography_stroke?: string;
  diagram_archetype?: string;
};

export type BrandSonicMotionNotes = {
  voice_persona?: string;
  speaking_wpm?: number;
  easing_curve_css?: string;
  banned_motion_tropes?: string[];
};

export type BrandEnrichment = {
  style_archetype?: BrandStyleArchetype;
  density?: BrandDensity;
  tagline?: string | null;
  mission?: string | null;
  target_audience?: string | null;
  tone_of_voice?: string[];
  keywords?: string[];
  personas?: BrandPersona[];
  messaging_pillars?: BrandMessagingPillar[];
  competitor_positioning?: BrandCompetitorPositioning[];
  voice_profile?: BrandVoiceProfile;
  locale_profile?: BrandLocaleProfile;
  company_profile?: BrandCompanyProfile;
  legal?: BrandLegalMetadata;
  visual_grammar_notes?: BrandVisualGrammarNotes;
  sonic_motion_notes?: BrandSonicMotionNotes;
  document_rules?: string[];
  copywriting_rules?: string[];
  visual_edit_rules?: string[];
  provenance?: Record<string, BrandEnrichmentProvenance>;
  synthesized_at?: string;
};

export type CompletenessPillarId =
  | "core_identity"
  | "target_market_icp"
  | "visual_accessibility"
  | "typography_hierarchy"
  | "voice_messaging_proofs"
  | "guardrails_constraints";

export type CompletenessPillar = {
  pillar_id: CompletenessPillarId;
  label: string;
  score: number;
  weight: number;
  status: "strong" | "needs_refinement" | "critical_gap";
  missing_signals: string[];
  recommended_questions: string[];
};

export type BrandCompletenessReport = {
  overall_score: number;
  market_ready: boolean;
  arrival_scenario: "A_ugly_or_thin_web" | "B_unstructured_pdfs" | "C_zero_assets" | "D_complete_brand";
  pillars: CompletenessPillar[];
  blocking_gaps: string[];
  auto_enriched_fields: string[];
};

/** A part of a document's design the owner can set by hand in card 6 (src/lib/design-overrides.ts). */
export type DesignSlot =
  | "color.text" | "color.background" | "color.surface" | "color.primary" | "color.secondary" | "color.accent"
  | "font.heading" | "font.body"
  | "logo.on_light" | "logo.on_dark";

/** One pick the owner made in the picture of a document. It replaces a measured value there; it is not a measurement. */
export type DesignChoice = {
  value: string; // "#ED1C24", "DB Neo Sans", or for a logo the id of the source file whose crop is used
  chosen_by: string; // "onboarding user"
  chosen_at: string;
  replaced?: { value: string; status: string }; // what stood there when the pick was made
};

/**
 * A value the owner confirmed for one context ("each" answer): the master keeps its value, this one applies where
 * `scope` says. Never part of session.tokens. See docs/plans/brand-variants.md.
 */
export type Variant = {
  id: string;
  scope: { unit?: string; audience?: string; channel?: string; locale?: string };
  kind: "token";
  path: string; // token path when it was made, e.g. "color.text"
  field: string; // contract path, e.g. "visuals.colors.text_primary"
  value: string;
  replaces: string; // the master value it stands in for
  status: "observed" | "confirmed" | "declared";
  sources: string[];
  question_id?: string;
  confirmed_by?: string;
  confirmed_at?: string;
  needs_review?: boolean; // after a new analysis no token knows `replaces` any more: kept, listed, never applied silently
};

export type Session = {
  id: string;
  created_at: string;
  updated_at: string;
  step: Step;
  company?: Company;
  plan: PlanItem[];
  plan_confirmed: boolean;
  // the owner said "that is all I have" on card 2, also with no file at all: the flow goes on to the document
  // plan, and a new company lookup does not send the session back to the upload step
  sources_done?: boolean;
  // Instagram profiles a page of the company's own site links to. Proposed as rows in card 2; read only when the owner says so.
  social_links?: SocialLink[];
  /** Instagram names the app already tried to read on its own: one try per name, so a failure is not paid for twice */
  social_tried?: string[];
  /** Instagram profiles read live (paid) in this session. Recordings and stored copies do not count. Capped, see SOCIAL_LIVE_READS_MAX. */
  social_live_reads?: number;
  files: SourceFile[];
  evidence: Evidence[];
  tokens: Token[];
  questions: Question[];
  rules: Rule[];
  exemplars: Exemplar[];
  rule_set_version: number;
  /** Values confirmed for one context only. Left unset until an "each" answer. */
  variants?: Variant[];
  /** Rules that hold in one context only. session.rules stays the master's. */
  scoped_rules?: Rule[];
  // what a brand guide says about the brand's voice, in the guide's own words (code copied them; a model only pointed)
  // `confirmed`: the owner said yes to at least one of these (voice found by quote is asked before it counts)
  voice?: { tone_of_voice: string[]; target_audience: string | null; keywords: string[]; sources: string[]; confirmed?: boolean };
  enrichment?: BrandEnrichment;
  /** Card 6: values picked by hand. Key: a plan item id, or "*" for every document. A document's own pick wins over "*". Tokens and answers stay as measured. */
  design_overrides?: Record<string, Partial<Record<DesignSlot, DesignChoice>>>;
  /** The brand advisor for a company with little brand material (docs/plans/brand-advisor.md). Set by wrapUp when the brand is thin. */
  advisor?: import("./advisor/types").AdvisorState;
  transcript: Turn[];
  model_calls: ModelCall[];
};

/** What every state-changing API call returns. */
export type EngineResult = {
  session: Session;
  say: string[];
  // only on a "read these web pages" request: what became of each address, so the list on the page can show it
  pages?: import("./source-input").PageOutcome[];
};

export type Health = {
  provider: "spark" | "gemini";
  spark: { url: string; reachable: boolean; version?: string; models: Record<string, { name: string; present: boolean }>; error?: string };
  gemini: { configured: boolean; reachable: boolean; models: Record<string, { name: string; present: boolean }>; error?: string };
  gradium: { configured: boolean; voice_id: string; language: string };
  tavily: { mode: "key" | "keyless" };
  master_brand_path: string | null; // where master_brand.json is kept up to date, if MASTER_BRAND_PATH is set
  design_systems_path: string | null; // folder that gets one design system JSON per planned document, in <brand_id>/
  // experiment (FEATURE_BRAND_IMPORT): Firecrawl's brand scan as one more source. "mock": recorded answers only; key: FIRECRAWL_API_KEY is set
  brand_import: { enabled: boolean; mode: "mock" | "live"; key: boolean };
  // Social profiles (Instagram) through Apify. key: an Apify key is set; "mock": recordings only (APIFY_MOCK=true, or no key);
  // recorded: the profile names that have a recording in fixtures/instagram and can be read without a key
  social: { key: boolean; mode: "mock" | "live"; recorded: string[] };
  example: { name: string; company: { name: string; website?: string } | null; web: number; pdf: number }; // what "use the example" loads
  examples: ExampleInfo[]; // every set in local-examples/, for the one-click buttons
  clickhouse?: { url: string; reachable: boolean; database: string };
};

/** An example set as the page sees it: what its manifest lists and which of its files are on this laptop. */
export type ExampleInfo = {
  id: string; // folder name in local-examples/
  name: string; // the company's name
  company: { name: string; website?: string } | null;
  urls: string[]; // web pages, read live
  // path as in example.json; get_it_from: where the manifest says the file comes from, shown when it is not on this laptop
  files: { path: string; name: string; present: boolean; bytes: number; get_it_from?: string }[];
};
