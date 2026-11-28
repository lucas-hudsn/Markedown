// Shared types for the onboarding draft.
// Field names follow BUILD_PLAN §4 (Brand, Token, Rule, Exemplar, Evidence) where they exist.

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
  research: {
    provider: "tavily";
    mode: "key" | "keyless" | "unavailable";
    query?: string;
    answer?: string;
    sources: ResearchSource[];
    error?: string;
    website?: string; // the company's own site: the one the user typed, or the search result on a domain named like the company
    brand_pages?: ResearchSource[]; // pages on that site about the brand itself (brand kit, press kit, style guide)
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
  kind?: "pdf" | "web"; // a PDF file or a web page read with a headless browser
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
  extractor: "mupdf" | "computed" | "regex" | "pixels"; // PDF measurement, computed styles of a web page, a value found in the text, or colours counted in the pixels of a picture page
  declared: boolean;
  approx: boolean; // true for pixel counts: a picture gives the colour to within compression noise
  visible: boolean;
  authority: number; // from the page label: guideline 0.9, other documents 0.4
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
  context: "screen-light";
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
  options: [QuestionOption, QuestionOption];
  status: "open" | "answered" | "review";
  answer?: {
    choice: "A" | "B" | "both" | "neither";
    via: "voice" | "click" | "text";
    heard?: string;
    at: string;
  };
};

export type Rule = {
  id: string;
  statement: string;
  rationale: string;
  scope: { doc_types: string[]; medium: string[] };
  severity: "blocking" | "warning" | "advisory";
  check_kind: "exact" | "judge" | "human_first";
  check_spec: Record<string, unknown>;
  status: "candidate" | "confirmed" | "flexible";
  prior: number;
  posterior: number;
  source: "onboarding";
  version: number;
  confirmed_by?: string;
  confirmed_at?: string;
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

export type Session = {
  id: string;
  created_at: string;
  updated_at: string;
  step: Step;
  company?: Company;
  plan: PlanItem[];
  plan_confirmed: boolean;
  files: SourceFile[];
  evidence: Evidence[];
  tokens: Token[];
  questions: Question[];
  rules: Rule[];
  exemplars: Exemplar[];
  rule_set_version: number;
  transcript: Turn[];
  model_calls: ModelCall[];
};

/** What every state-changing API call returns. */
export type EngineResult = { session: Session; say: string[] };

export type Health = {
  spark: { url: string; reachable: boolean; version?: string; models: Record<string, { name: string; present: boolean }>; error?: string };
  gradium: { configured: boolean; voice_id: string; language: string };
  tavily: { mode: "key" | "keyless" };
  master_brand_path: string | null; // where master_brand.json is kept up to date, if MASTER_BRAND_PATH is set
  design_systems_path: string | null; // folder that gets one design system JSON per planned document, in <brand_id>/
  example: { name: string; company: { name: string; website?: string } | null; web: number; pdf: number }; // what "use the example" loads
};
