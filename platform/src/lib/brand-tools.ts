// Server-only: single source of truth for Gemini tool declarations and their executors.
// Every edit tool validates, recomputes 6-pillar readiness, saves via saveBrand(...),
// and emits `brand_published` so the dashboard UI refreshes immediately.

import {
  computeSixPillarReadiness,
  contrast,
  fieldType,
  fileHealth,
  fmt,
  get,
  isHex,
  LABEL,
  paletteName,
  publishPending,
  type Pending,
} from "./brand";
import {
  isAwaitingApprovalStatus,
  normalizeEnginePreviewUrl,
  type ChatImageAttachment,
  type ClientAction,
  type PageName,
  type WorkflowRunCard,
} from "./copilot";
import { dbGetArtifact, dbListArtifacts, dbUpsertArtifact } from "./db";
import type { ArtifactCategory, ArtifactStatus } from "./demo";
import { generateBrandAssetImage, MAX_REFERENCE_IMAGES, type AssetKind, type ReferenceImage } from "./image-gen";
import type { GeminiFunctionDeclaration } from "./llm";
import { loadBrandEvidenceFile, loadDesignSystemFile, saveBrand } from "./load-brand";
import { normalizeBrand } from "./seed";
import type {
  BrandCompleteness,
  BuyerPersona,
  ColorRole,
  CompanyProfile,
  CompetitorPositioning,
  CompletenessPillarId,
  FlagshipOffering,
  LegalImprint,
  LocaleProfile,
  LogoGuidelines,
  MasterBrand,
  MessagingPillar,
  SampleRewrite,
  SonicMotion,
  VisualGrammar,
  VoiceProfile,
} from "./types";

export interface ToolContext {
  /** Active brand (updated in-place whenever a write tool runs). */
  brand: MasterBrand;
  /** Client-side UI/state actions accumulated during the turn. */
  actions: ClientAction[];
  /** Reference tags to display under the agent reply. */
  refs: Set<string>;
  /** Images generated during this turn (rendered directly inside the chat bubble). */
  images: ChatImageAttachment[];
  /** Interactive Agentic Engine workflow run cards emitted during this turn. */
  workflowRuns?: WorkflowRunCard[];
  /** Reference images attached to the latest user message in this turn. */
  turnReferenceImages?: ReferenceImage[];
  /** Most recent user-attached reference images from earlier in the chat. */
  recentReferenceImages?: ReferenceImage[];
  /** Brand-scoped resolver for stored or in-flight chat image URLs. */
  resolveImage?: (url: string) => Promise<ReferenceImage | null>;
}

const VALID_PAGES: PageName[] = [
  "Brands",
  "Overview",
  "Brand kit",
  "Design systems",
  "Artifacts",
  "Assets",
  "Memory",
  "Brand graph",
  "Integrations",
];

const DEFAULT_ENGINE_URL = "http://127.0.0.1:8000";
const ENGINE_SYNC_TIMEOUT_MS = 3_500;
const ADVISOR_TIMEOUT_MS = 8_000;
const PIPELINE_TIMEOUT_MS = 120_000;

const VALID_PILLAR_IDS: CompletenessPillarId[] = [
  "core_identity",
  "target_market_icp",
  "visual_accessibility",
  "typography_hierarchy",
  "voice_messaging_proofs",
  "guardrails_constraints",
];

type RuleScope = "presentation_rules" | "visual_edit_rules" | "document_rules" | "copywriting_rules";
const VALID_RULE_SCOPES: RuleScope[] = [
  "presentation_rules",
  "visual_edit_rules",
  "document_rules",
  "copywriting_rules",
];

type AdvisorLens =
  | "audience_fit"
  | "color_consistency"
  | "typography_hierarchy"
  | "voice_differentiation"
  | "cross_source_drift"
  | "strategic_completeness";

const ALL_ADVISOR_LENSES: AdvisorLens[] = [
  "audience_fit",
  "color_consistency",
  "typography_hierarchy",
  "voice_differentiation",
  "cross_source_drift",
  "strategic_completeness",
];

const USER_PIPELINE_TYPES = [
  "presentation",
  "business_document",
  "sales_collateral",
  "landing_page",
  "merch_studio",
  "svg_studio",
  "visual_edit",
  "motion_reel",
] as const;

type UserPipelineType = (typeof USER_PIPELINE_TYPES)[number];

const PIPELINE_TO_ENGINE_TYPE: Record<string, string> = {
  presentation: "presentation",
  business_document: "business_document",
  sales_collateral: "sales_collateral",
  landing_page: "landing_page",
  merch_studio: "merch_pack",
  merch_pack: "merch_pack",
  svg_studio: "brand_svg",
  brand_svg: "brand_svg",
  visual_edit: "visual_asset",
  visual_asset: "visual_asset",
  motion_reel: "motion_reel",
};

const PIPELINE_META: Record<
  UserPipelineType,
  { label: string; artifactType: string; category: ArtifactCategory; designSystemId?: string }
> = {
  presentation: {
    label: "Presentation deck",
    artifactType: "Pitch deck · Agentic Engine",
    category: "Decks",
    designSystemId: "pitch-deck",
  },
  business_document: {
    label: "Business document",
    artifactType: "Document · Agentic Engine",
    category: "Documents",
    designSystemId: "offer",
  },
  sales_collateral: {
    label: "Sales collateral",
    artifactType: "Collateral · Agentic Engine",
    category: "Documents",
    designSystemId: "one-pager",
  },
  landing_page: {
    label: "Landing page",
    artifactType: "Landing page · Agentic Engine",
    category: "Documents",
  },
  merch_studio: {
    label: "Merch studio pack",
    artifactType: "Generated · Merch pack",
    category: "Visuals",
  },
  svg_studio: {
    label: "Brand SVG graphic",
    artifactType: "Generated · Brand SVG",
    category: "Visuals",
  },
  visual_edit: {
    label: "Visual asset",
    artifactType: "Generated · Visual asset",
    category: "Visuals",
  },
  motion_reel: {
    label: "Motion reel",
    artifactType: "Generated · Motion reel",
    category: "Visuals",
  },
};

const HYPE_CLICHES = [
  "world-class",
  "cutting-edge",
  "synergy",
  "game-changer",
  "revolutionary",
  "disruptive",
  "best-in-class",
  "seamless",
  "10x",
  "supercharge",
] as const;

const STRIPPED_PIPELINE_PARAM_KEYS = new Set(["output_dir", "brand_path", "_resolved_brand_path"]);

export const BRAND_TOOL_DECLARATIONS: GeminiFunctionDeclaration[] = [
  {
    name: "get_brand_details",
    description:
      "Read a specific section of the active master_brand.json, including file health, 6-pillar v2 readiness, personas, messaging pillars, voice profile, company/legal imprint, extended color system, and visual grammar.",
    parameters: {
      type: "OBJECT",
      properties: {
        section: {
          type: "STRING",
          enum: [
            "all",
            "identity",
            "colors",
            "palette",
            "typography",
            "assets",
            "layout",
            "rules",
            "health",
            "sources",
            "v2_readiness",
            "personas",
            "messaging",
            "voice_profile",
            "company_legal",
            "color_system",
            "grammar",
          ],
          description: "Which section of master_brand.json to inspect.",
        },
      },
      required: ["section"],
    },
  },
  {
    name: "enrich_brand_pillar",
    description:
      "Populate missing v2 signals inside one of the 6 brand readiness pillars, recompute the 6-pillar readiness scorecard, and save immediately to master_brand.json.",
    parameters: {
      type: "OBJECT",
      properties: {
        pillar_id: {
          type: "STRING",
          enum: VALID_PILLAR_IDS,
          description: "Target readiness pillar to enrich.",
        },
        tagline: { type: "STRING", description: "core_identity: one-line brand promise." },
        mission: { type: "STRING", description: "core_identity: brand mission statement." },
        vision: { type: "STRING", description: "core_identity: brand vision statement." },
        summary: { type: "STRING", description: "core_identity: executive brand summary." },
        legal_name: { type: "STRING", description: "core_identity: legal company name." },
        headquarters: { type: "STRING", description: "core_identity: headquarters city/country." },
        brand_archetype: { type: "STRING", description: "core_identity: brand archetype label." },
        brand_values: { type: "ARRAY", items: { type: "STRING" }, description: "core_identity: core brand values." },
        certifications: { type: "ARRAY", items: { type: "STRING" }, description: "core_identity: certifications/standards." },
        boilerplate_short: { type: "STRING", description: "core_identity: short company boilerplate." },
        street_address: { type: "STRING", description: "core_identity: legal street address." },
        city: { type: "STRING", description: "core_identity: legal city." },
        country: { type: "STRING", description: "core_identity: legal country." },
        commercial_register: { type: "STRING", description: "core_identity: commercial register entry." },
        vat_id: { type: "STRING", description: "core_identity: VAT / tax ID." },
        email_sales: { type: "STRING", description: "core_identity: official sales email." },
        target_audience: { type: "STRING", description: "target_market_icp: primary target audience / ICP." },
        locale_code: { type: "STRING", description: "target_market_icp: BCP-47 locale like de-DE or en-US." },
        region_archetype: { type: "STRING", description: "target_market_icp: region archetype (e.g. DACH B2B, US Enterprise)." },
        document_layout_standard: { type: "STRING", description: "target_market_icp: e.g. DIN 5008 / A4 or US Letter." },
        currency_symbol: { type: "STRING", description: "target_market_icp: currency symbol like € or $." },
        salutation_register: { type: "STRING", description: "target_market_icp: formal / professional / friendly." },
        personas: {
          type: "ARRAY",
          description: "target_market_icp: buyer personas to upsert.",
          items: {
            type: "OBJECT",
            properties: {
              persona_id: { type: "STRING" },
              role_title: { type: "STRING" },
              company_profile: { type: "STRING" },
              pain_points: { type: "ARRAY", items: { type: "STRING" } },
              evaluation_metrics: { type: "ARRAY", items: { type: "STRING" } },
              objections: { type: "ARRAY", items: { type: "STRING" } },
            },
            required: ["role_title"],
          },
        },
        competitor_positioning: {
          type: "ARRAY",
          description: "target_market_icp: competitive positioning comparisons to upsert.",
          items: {
            type: "OBJECT",
            properties: {
              competitor_or_status_quo: { type: "STRING" },
              their_weakness: { type: "STRING" },
              our_advantage: { type: "STRING" },
              comparison_dimension: { type: "STRING" },
              avoid_visual_cues: { type: "ARRAY", items: { type: "STRING" } },
            },
            required: ["competitor_or_status_quo", "their_weakness", "our_advantage"],
          },
        },
        colors: {
          type: "OBJECT",
          description: "visual_accessibility: semantic hex color updates.",
          properties: {
            primary: { type: "STRING" },
            secondary: { type: "STRING" },
            accent: { type: "STRING" },
            background: { type: "STRING" },
            surface: { type: "STRING" },
            text_primary: { type: "STRING" },
            text_secondary: { type: "STRING" },
          },
        },
        photography_lighting: { type: "STRING", description: "visual_accessibility: photography lighting style." },
        photography_do: { type: "ARRAY", items: { type: "STRING" }, description: "visual_accessibility: approved photography subjects." },
        photography_dont: { type: "ARRAY", items: { type: "STRING" }, description: "visual_accessibility: forbidden photography subjects." },
        logo_clearspace_rule: { type: "STRING", description: "visual_accessibility: logo clearspace guideline." },
        heading_font: { type: "STRING", description: "typography_hierarchy: heading font family." },
        body_font: { type: "STRING", description: "typography_hierarchy: body font family." },
        editorial_font: { type: "STRING", description: "typography_hierarchy: editorial/serif display font." },
        mono_font: { type: "STRING", description: "typography_hierarchy: monospace font for data/specs." },
        border_radius: { type: "STRING", description: "typography_hierarchy: corner radius token (0px|6px|8px|12px|16px)." },
        style_archetype: { type: "STRING", description: "typography_hierarchy: minimal-technical|bold-editorial|corporate-modern|warm-human." },
        density: { type: "STRING", description: "typography_hierarchy: compact|balanced|spacious." },
        type_scale: {
          type: "OBJECT",
          description: "typography_hierarchy: core font sizes.",
          properties: {
            h1: { type: "STRING" },
            h2: { type: "STRING" },
            h3: { type: "STRING" },
            body: { type: "STRING" },
            caption: { type: "STRING" },
          },
        },
        typographic_rules: { type: "ARRAY", items: { type: "STRING" }, description: "typography_hierarchy: typography rules." },
        tone_of_voice: { type: "ARRAY", items: { type: "STRING" }, description: "voice_messaging_proofs: tone adjectives." },
        keywords: { type: "ARRAY", items: { type: "STRING" }, description: "voice_messaging_proofs: signature domain keywords." },
        messaging_pillars: {
          type: "ARRAY",
          description: "voice_messaging_proofs: proof-backed messaging pillars to upsert.",
          items: {
            type: "OBJECT",
            properties: {
              pillar_id: { type: "STRING" },
              title: { type: "STRING" },
              value_claim: { type: "STRING" },
              proof_points: { type: "ARRAY", items: { type: "STRING" } },
              example_metric: { type: "STRING" },
            },
            required: ["title", "value_claim"],
          },
        },
        formality: { type: "INTEGER", description: "voice_messaging_proofs: 1-5 formality slider." },
        technicality: { type: "INTEGER", description: "voice_messaging_proofs: 1-5 technicality slider." },
        boldness: { type: "INTEGER", description: "voice_messaging_proofs: 1-5 boldness slider." },
        warmth: { type: "INTEGER", description: "voice_messaging_proofs: 1-5 warmth slider." },
        preferred_vocabulary: { type: "ARRAY", items: { type: "STRING" }, description: "voice_messaging_proofs: preferred terms." },
        banned_phrases: { type: "ARRAY", items: { type: "STRING" }, description: "voice_messaging_proofs: forbidden words/clichés." },
        sample_rewrite: {
          type: "OBJECT",
          description: "voice_messaging_proofs: on-brand vs off-brand copy exemplar.",
          properties: {
            context: { type: "STRING" },
            off_brand: { type: "STRING" },
            on_brand: { type: "STRING" },
            rationale: { type: "STRING" },
          },
          required: ["context", "off_brand", "on_brand"],
        },
        avoid_colors: { type: "ARRAY", items: { type: "STRING" }, description: "guardrails_constraints: forbidden 6-digit hex colors." },
        avoid_fonts: { type: "ARRAY", items: { type: "STRING" }, description: "guardrails_constraints: forbidden font names." },
        presentation_rules: { type: "ARRAY", items: { type: "STRING" }, description: "guardrails_constraints: presentation rules to add." },
        visual_edit_rules: { type: "ARRAY", items: { type: "STRING" }, description: "guardrails_constraints: visual edit rules to add." },
        document_rules: { type: "ARRAY", items: { type: "STRING" }, description: "guardrails_constraints: document rules to add." },
        copywriting_rules: { type: "ARRAY", items: { type: "STRING" }, description: "guardrails_constraints: copywriting rules to add." },
      },
      required: ["pillar_id"],
    },
  },
  {
    name: "upsert_persona",
    description:
      "Create or update a structured BuyerPersona in identity.personas by persona_id (auto-generated from role_title if omitted) and save immediately.",
    parameters: {
      type: "OBJECT",
      properties: {
        persona_id: { type: "STRING", description: "Optional slug id (e.g. 'vp-operations'). Derived from role_title if omitted." },
        role_title: { type: "STRING", description: "Buyer role or title, e.g. 'VP of Operations'." },
        company_profile: { type: "STRING", description: "Company size, industry, and context." },
        pain_points: { type: "ARRAY", items: { type: "STRING" }, description: "Core buyer frustrations or bottlenecks." },
        evaluation_metrics: { type: "ARRAY", items: { type: "STRING" }, description: "KPIs the persona uses to evaluate vendors." },
        objections: { type: "ARRAY", items: { type: "STRING" }, description: "Typical skepticism or procurement objections." },
      },
      required: ["role_title"],
    },
  },
  {
    name: "upsert_messaging_pillar",
    description:
      "Create or update a proof-backed MessagingPillar in identity.messaging_pillars by pillar_id (derived from title if omitted) and save immediately.",
    parameters: {
      type: "OBJECT",
      properties: {
        pillar_id: { type: "STRING", description: "Optional slug id (e.g. 'zero-wait-resolution')." },
        title: { type: "STRING", description: "Short pillar headline." },
        value_claim: { type: "STRING", description: "Core value proposition claim." },
        proof_points: { type: "ARRAY", items: { type: "STRING" }, description: "Verifiable proof points, specs, or customer facts." },
        example_metric: { type: "STRING", description: "Concrete headline metric (e.g. '98% call resolution' or '±2 µm tolerance')." },
      },
      required: ["title", "value_claim"],
    },
  },
  {
    name: "upsert_competitor",
    description:
      "Create or update a CompetitorPositioning entry in identity.competitor_positioning (matched by competitor_or_status_quo) and save immediately.",
    parameters: {
      type: "OBJECT",
      properties: {
        competitor_or_status_quo: { type: "STRING", description: "Competitor name or legacy status quo (e.g. 'Legacy BPO call centers')." },
        their_weakness: { type: "STRING", description: "Where the competitor or status quo falls short." },
        our_advantage: { type: "STRING", description: "Our concrete, verifiable advantage." },
        comparison_dimension: { type: "STRING", description: "Primary comparison axis (e.g. 'Speed & unit economics', 'Precision')." },
        avoid_visual_cues: { type: "ARRAY", items: { type: "STRING" }, description: "Competitor visual tropes or styles to avoid." },
      },
      required: ["competitor_or_status_quo", "their_weakness", "our_advantage"],
    },
  },
  {
    name: "update_voice_profile",
    description:
      "Update identity.voice_profile (4-axis 1..5 sliders, preferred_vocabulary, banned_phrases, grammar_and_mechanics, or append a sample_rewrite) and optionally identity.locale_profile, then save immediately.",
    parameters: {
      type: "OBJECT",
      properties: {
        formality: { type: "INTEGER", description: "1 (casual) to 5 (highly formal)." },
        technicality: { type: "INTEGER", description: "1 (accessible) to 5 (deeply technical)." },
        boldness: { type: "INTEGER", description: "1 (understated) to 5 (provocative/bold)." },
        warmth: { type: "INTEGER", description: "1 (clinical) to 5 (warm/human)." },
        preferred_vocabulary: { type: "ARRAY", items: { type: "STRING" }, description: "Approved brand words and terminology." },
        banned_phrases: { type: "ARRAY", items: { type: "STRING" }, description: "Forbidden clichés or off-brand phrases." },
        grammar_and_mechanics: { type: "ARRAY", items: { type: "STRING" }, description: "Writing mechanics rules (e.g. active voice, Oxford comma)." },
        replace_lists: { type: "BOOLEAN", description: "When true, replaces vocabulary/banned/grammar arrays instead of merging." },
        sample_rewrite: {
          type: "OBJECT",
          description: "Optional before/after copy exemplar to append to sample_rewrites.",
          properties: {
            context: { type: "STRING", description: "Channel or context (e.g. 'Hero headline', 'Executive email')." },
            off_brand: { type: "STRING", description: "Generic or off-brand phrasing." },
            on_brand: { type: "STRING", description: "Rewritten on-brand copy." },
            rationale: { type: "STRING", description: "Why the rewrite fits the brand voice." },
          },
          required: ["context", "off_brand", "on_brand"],
        },
        locale_code: { type: "STRING", description: "Optional BCP-47 locale (e.g. 'en-US', 'de-DE')." },
        region_archetype: { type: "STRING", description: "Optional region style (e.g. 'DACH Precision B2B', 'US SaaS')." },
        document_layout_standard: { type: "STRING", description: "Optional paper/layout standard (e.g. 'DIN 5008 / A4', 'US Letter')." },
        measurement_system: { type: "STRING", description: "Optional measurement system ('metric' or 'imperial')." },
        currency_symbol: { type: "STRING", description: "Optional default currency symbol (e.g. '€', '$', '£')." },
        salutation_register: { type: "STRING", description: "Optional salutation register (e.g. 'formal Sie', 'direct professional')." },
        persuasion_style: { type: "STRING", description: "Optional persuasion style (e.g. 'evidence-led', 'roi-first')." },
        cultural_dont_phrases: { type: "ARRAY", items: { type: "STRING" }, description: "Optional culturally off-brand phrases to avoid." },
      },
    },
  },
  {
    name: "update_company_legal",
    description:
      "Update identity.company_profile (legal name, heritage, values, certifications, boilerplate, or upsert a flagship_offering) and/or identity.legal (imprint address, commercial register, managing directors, VAT ID, contact, terms, copyright) and save immediately.",
    parameters: {
      type: "OBJECT",
      properties: {
        legal_name: { type: "STRING", description: "Official registered legal entity name." },
        founded_year: { type: "INTEGER", description: "Year founded (e.g. 2019)." },
        headquarters: { type: "STRING", description: "Headquarters location (e.g. 'Berlin, Germany')." },
        employee_band: { type: "STRING", description: "Headcount band (e.g. '50–150')." },
        brand_archetype: { type: "STRING", description: "Brand archetype (e.g. 'The Precision Engineer')." },
        brand_values: { type: "ARRAY", items: { type: "STRING" }, description: "Core company values." },
        certifications: { type: "ARRAY", items: { type: "STRING" }, description: "Certifications (e.g. 'ISO 9001', 'SOC 2 Type II')." },
        boilerplate_short: { type: "STRING", description: "Short 1-2 sentence company boilerplate." },
        boilerplate_long: { type: "STRING", description: "Full paragraph company boilerplate." },
        flagship_offering: {
          type: "OBJECT",
          description: "Optional flagship product or service offering to create/update.",
          properties: {
            offering_id: { type: "STRING", description: "Optional slug id." },
            name: { type: "STRING", description: "Offering name." },
            drawing_or_sku: { type: "STRING", description: "Optional SKU or spec code." },
            materials: { type: "ARRAY", items: { type: "STRING" }, description: "Optional materials/stack list." },
            key_specs: { type: "ARRAY", items: { type: "STRING" }, description: "Key specifications or capabilities." },
            qa_standard: { type: "STRING", description: "Optional QA/SLA standard." },
            typical_lead_time: { type: "STRING", description: "Optional lead time or deployment window." },
            reference_unit_price: { type: "STRING", description: "Optional reference pricing." },
          },
          required: ["name"],
        },
        street_address: { type: "STRING", description: "Legal street address." },
        postal_code: { type: "STRING", description: "Postal / ZIP code." },
        city: { type: "STRING", description: "City." },
        country: { type: "STRING", description: "Country." },
        commercial_register: { type: "STRING", description: "Commercial register entry (e.g. 'HRB 123456 B')." },
        managing_directors: { type: "ARRAY", items: { type: "STRING" }, description: "Managing directors / executives." },
        vat_id: { type: "STRING", description: "VAT / USt-IdNr." },
        phone: { type: "STRING", description: "Official phone number." },
        email_sales: { type: "STRING", description: "Sales contact email." },
        email_engineering: { type: "STRING", description: "Technical/engineering contact email." },
        website_url: { type: "STRING", description: "Official website URL." },
        terms_url: { type: "STRING", description: "Terms & legal imprint URL." },
        trademark_notice: { type: "STRING", description: "Trademark attribution notice." },
        copyright_template: { type: "STRING", description: "Footer copyright template (e.g. '© {{year}} Company GmbH')." },
      },
    },
  },
  {
    name: "update_visual_grammar",
    description:
      "Update visuals.grammar (photography, iconography, diagram guidelines), visuals.assets.logo_guidelines, and/or visuals.sonic_motion, then save immediately.",
    parameters: {
      type: "OBJECT",
      properties: {
        photography: {
          type: "OBJECT",
          description: "Photography art-direction rules.",
          properties: {
            lighting_style: { type: "STRING" },
            color_temperature: { type: "STRING" },
            subject_framing: { type: "STRING" },
            background_treatment: { type: "STRING" },
            surface_materials: { type: "ARRAY", items: { type: "STRING" } },
            do_subjects: { type: "ARRAY", items: { type: "STRING" } },
            dont_subjects: { type: "ARRAY", items: { type: "STRING" } },
          },
        },
        iconography: {
          type: "OBJECT",
          description: "Iconography geometry rules.",
          properties: {
            stroke_weight_px: { type: "STRING" },
            corner_join: { type: "STRING" },
            line_cap: { type: "STRING" },
            fill_mode: { type: "STRING" },
            grid_size_px: { type: "INTEGER" },
          },
        },
        diagram: {
          type: "OBJECT",
          description: "Technical diagram and chart visual rules.",
          properties: {
            archetype: { type: "STRING" },
            connector_style: { type: "STRING" },
            annotation_format: { type: "STRING" },
            show_grid_backdrop: { type: "BOOLEAN" },
          },
        },
        logo_guidelines: {
          type: "OBJECT",
          description: "Logo clearspace, allowed backgrounds, and misuse rules.",
          properties: {
            mark_description: { type: "STRING" },
            clearspace_rule: { type: "STRING" },
            allowed_backgrounds_light_logo: { type: "ARRAY", items: { type: "STRING" } },
            allowed_backgrounds_dark_logo: { type: "ARRAY", items: { type: "STRING" } },
            misuse_rules: { type: "ARRAY", items: { type: "STRING" } },
          },
        },
        sonic_motion: {
          type: "OBJECT",
          description: "Optional voice prosody and motion physics parameters.",
          properties: {
            sonic: {
              type: "OBJECT",
              properties: {
                voice_persona: { type: "STRING" },
                speaking_wpm: { type: "INTEGER" },
                acoustic_environment: { type: "STRING" },
                prosody_directive: { type: "STRING" },
              },
            },
            motion: {
              type: "OBJECT",
              properties: {
                easing_curve_css: { type: "STRING" },
                micro_transition_ms: { type: "INTEGER" },
                slide_reveal_ms: { type: "INTEGER" },
                camera_movement_archetype: { type: "STRING" },
                allow_overshoot_spring: { type: "BOOLEAN" },
                banned_motion_tropes: { type: "ARRAY", items: { type: "STRING" } },
              },
            },
          },
        },
      },
    },
  },
  {
    name: "add_scoped_rule",
    description:
      "Append a governance rule (with automatic deduplication) into one of the 4 learned_preferences scopes: presentation_rules, visual_edit_rules, document_rules, or copywriting_rules, and save immediately.",
    parameters: {
      type: "OBJECT",
      properties: {
        scope: {
          type: "STRING",
          enum: VALID_RULE_SCOPES,
          description: "Target rule scope inside learned_preferences.",
        },
        rule: {
          type: "STRING",
          description: "Concise, actionable rule statement to enforce.",
        },
        rules: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Optional batch of multiple rule statements to append into this scope.",
        },
      },
      required: ["scope", "rule"],
    },
  },
  {
    name: "get_brand_advice",
    description:
      "Run the 6-lens BrandAdvisor diagnostic against the active brand (calls Agentic Engine POST /api/advisor/advise with automatic local deterministic fallback if :8000 is offline). Returns lens alignment scores, executive summary, prioritized diagnoses, and proposed patch previews.",
    parameters: {
      type: "OBJECT",
      properties: {
        focus_lenses: {
          type: "ARRAY",
          items: {
            type: "STRING",
            enum: ALL_ADVISOR_LENSES,
          },
          description: "Optional subset of diagnostic lenses to inspect. Omit to run all 6 lenses.",
        },
        context_stage: {
          type: "STRING",
          enum: ["onboarding", "platform", "pre_generation"],
          description: "Lifecycle context stage (defaults to 'platform').",
        },
        use_llm: {
          type: "BOOLEAN",
          description: "Whether to include Gemini strategic synthesis when :8000 is online (defaults to true).",
        },
      },
    },
  },
  {
    name: "run_generation_pipeline",
    description:
      "Trigger any of Markedown's 8 Agentic Engine generation pipelines on :8000 (presentation, business_document, sales_collateral, landing_page, merch_studio, svg_studio, visual_edit, motion_reel), persist the output artifact to ClickHouse, refresh the Artifacts page, and return critic score, preview URL, and summary.",
    parameters: {
      type: "OBJECT",
      properties: {
        pipeline_type: {
          type: "STRING",
          enum: [...USER_PIPELINE_TYPES],
          description: "Which of the 8 generation pipelines to execute.",
        },
        prompt: {
          type: "STRING",
          description: "Clear brief describing the deliverable to generate.",
        },
        review_mode: {
          type: "STRING",
          enum: ["autonomous", "final_approval", "staged_checkpoints"],
          description:
            "Workflow review mode: use 'final_approval' when the user asks to review/approve before publishing, 'staged_checkpoints' for plan + final checkpoints, or 'autonomous' otherwise.",
        },
        open_artifacts: {
          type: "BOOLEAN",
          description: "When true, navigates the dashboard to the Artifacts page after saving.",
        },
        params: {
          type: "OBJECT",
          description: "Optional pipeline-specific parameters.",
          properties: {
            slide_count: { type: "INTEGER", description: "presentation: desired slide count (3-13)." },
            doc_type: { type: "STRING", description: "business_document: e.g. invoice, quote, offer, business_letter, proposal." },
            collateral_type: { type: "STRING", description: "sales_collateral: e.g. one_pager, case_study, battlecard, executive_brief." },
            recipient_or_competitor: { type: "STRING", description: "sales_collateral: target recipient or competitor name." },
            campaign_goal: { type: "STRING", description: "landing_page: primary conversion goal." },
            item_types: { type: "ARRAY", items: { type: "STRING" }, description: "merch_studio: item types (e.g. hoodie, mug, tote_bag, notebook)." },
            category: { type: "STRING", description: "svg_studio: graphic category (e.g. hero_illustration, diagram, icon_set, badge)." },
            surface_theme: { type: "STRING", description: "svg_studio / visual_edit: 'light' or 'dark'." },
            aspect_ratio: { type: "STRING", description: "Aspect ratio like '16:9', '16:10', '9:16', or '1:1'." },
            motion_mode: { type: "STRING", description: "motion_reel: title_slide_loop | merch_product_reel | genie_4_world_stage." },
            duration_seconds: { type: "INTEGER", description: "motion_reel: clip duration in seconds (3-8)." },
            enable_nano_banana: { type: "BOOLEAN", description: "Enable Gemini image generation inside decks/merch." },
            use_pro: { type: "BOOLEAN", description: "Use higher-tier Pro image model." },
          },
        },
      },
      required: ["pipeline_type", "prompt"],
    },
  },
  {
    name: "get_artifact_details",
    description:
      "Inspect generated artifacts (slide decks, documents, templates, visuals), their Brand Critic scores, exact brand violation findings, used tokens, and linked design-system rules. Omit query to list all artifacts, or pass an artifact name/id like 'Insurance sales deck' or 'SaaS agreement restyle'.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: {
          type: "STRING",
          description: "Optional artifact name or id to inspect in detail. Omit to list all artifacts.",
        },
      },
    },
  },
  {
    name: "save_artifact",
    description:
      "Create or update a brand artifact (presentation deck, HTML document, template, or critic update) and persist it in ClickHouse so it appears on the Artifacts page.",
    parameters: {
      type: "OBJECT",
      properties: {
        id: { type: "STRING", description: "Optional slug id (e.g. 'q4-sales-proposal'). Generated from name if omitted." },
        name: { type: "STRING", description: "Human-readable artifact title." },
        type: { type: "STRING", description: "Artifact type label, e.g. 'Pitch deck · 8 slides', 'Document · 2 pages', 'Template'." },
        design_system_id: { type: "STRING", description: "Optional linked design system doc id (e.g. 'pitch-deck', 'invoice')." },
        summary: { type: "STRING", description: "Short summary of the artifact." },
        score: { type: "INTEGER", description: "Brand Critic score from 0 to 100." },
        status: { type: "STRING", enum: ["Approved", "In review", "Draft", "Needs fixes"], description: "Review status." },
        critic_findings: { type: "ARRAY", items: { type: "STRING" }, description: "List of Brand Critic findings." },
        html: { type: "STRING", description: "Optional complete self-contained HTML document for live preview." },
        slides: { type: "ARRAY", items: { type: "STRING" }, description: "Optional array of HTML slide documents for presentation previews." },
      },
      required: ["name"],
    },
  },
  {
    name: "get_design_system",
    description:
      "Read the extracted design-systems JSON files. Omit doc_id to list all planned documents (index.json), or pass a doc_id like 'presentation', 'pitch-deck', 'sales-proposal', 'one-pager', 'invoice', 'offer', 'business-letter', 'email-signature', 'order-form', or 'saas-agreement'.",
    parameters: {
      type: "OBJECT",
      properties: {
        doc_id: {
          type: "STRING",
          description: "Optional document id (e.g. 'presentation'). Omit to read index.json.",
        },
      },
    },
  },
  {
    name: "get_brand_evidence",
    description:
      "Read raw onboarding evidence from brand-file.json (measured tokens, rules, exemplars, open questions) to explain why a color/font was chosen or suggest values.",
    parameters: {
      type: "OBJECT",
      properties: {
        kind: {
          type: "STRING",
          enum: ["summary", "tokens", "rules", "exemplars", "questions", "evidence"],
          description: "Which part of brand-file.json to inspect.",
        },
        query: {
          type: "STRING",
          description: "Optional keyword filter to narrow results.",
        },
      },
      required: ["kind"],
    },
  },
  {
    name: "check_color_contrast",
    description:
      "Calculate WCAG 2.1 contrast ratios for a foreground hex color against a specific background hex or against the brand's background, surface, and primary colors.",
    parameters: {
      type: "OBJECT",
      properties: {
        foreground_hex: {
          type: "STRING",
          description: "6-digit hex color like #FF480B.",
        },
        background_hex: {
          type: "STRING",
          description: "Optional 6-digit background hex. If omitted, checks against the brand's background, surface, and primary.",
        },
      },
      required: ["foreground_hex"],
    },
  },
  {
    name: "update_brand_field",
    description:
      "Update and immediately save any field in master_brand.json by dot-path (e.g. 'identity.tagline', 'identity.mission', 'identity.target_audience', 'identity.tone_of_voice', 'identity.keywords', 'onboarding.vision', 'visuals.colors.primary', 'visuals.typography.mono_font', 'visuals.layout_preferences.border_radius' [0px|6px|8px|12px|16px], 'visuals.layout_preferences.style_archetype' [minimal-technical|bold-editorial|corporate-modern|warm-human], 'visuals.layout_preferences.density' [compact|balanced|spacious], 'onboarding.palette.0.value').",
    parameters: {
      type: "OBJECT",
      properties: {
        path: {
          type: "STRING",
          description: "Dot-path on master_brand.json.",
        },
        value: {
          type: "STRING",
          description: "New string value (for text, hex color, or font fields). Use values_list instead for array fields like tone_of_voice or keywords.",
        },
        values_list: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "New string array value (for list fields like identity.tone_of_voice or identity.keywords).",
        },
        label: {
          type: "STRING",
          description: "Optional human-readable label.",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "manage_brand_rule",
    description:
      "Add, edit, or remove a rule in learned_preferences (presentation_rules, visual_edit_rules, document_rules, copywriting_rules) or onboarding.avoid (avoid_colors, avoid_fonts) and immediately save to master_brand.json.",
    parameters: {
      type: "OBJECT",
      properties: {
        action: {
          type: "STRING",
          enum: ["add", "edit", "remove"],
          description: "Operation to perform.",
        },
        target: {
          type: "STRING",
          enum: [
            "presentation_rules",
            "visual_edit_rules",
            "document_rules",
            "copywriting_rules",
            "avoid_colors",
            "avoid_fonts",
          ],
          description: "Which list to modify.",
        },
        value: {
          type: "STRING",
          description: "Rule text, hex color, or font name (required for add/edit; optional for remove if index is given).",
        },
        index: {
          type: "INTEGER",
          description: "0-based index for edit or remove.",
        },
      },
      required: ["action", "target"],
    },
  },
  {
    name: "open_field_editor",
    description:
      "Open the dashboard's right-hand FieldEditor panel for a specific field path, optionally pre-filled with a suggested value so the user can tweak it manually.",
    parameters: {
      type: "OBJECT",
      properties: {
        path: {
          type: "STRING",
          description: "Dot-path on master_brand.json.",
        },
        preset: {
          type: "STRING",
          description: "Optional pre-filled string value.",
        },
        preset_list: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Optional pre-filled list value for array fields.",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "navigate_page",
    description: "Switch the active dashboard page.",
    parameters: {
      type: "OBJECT",
      properties: {
        page: {
          type: "STRING",
          enum: VALID_PAGES,
          description: "Target dashboard page.",
        },
      },
      required: ["page"],
    },
  },
  {
    name: "generate_brand_image",
    description:
      "Generate an on-brand logo (logo_light, logo_dark, favicon), hero banner (hero_image -> saved to visuals.assets.hero_images), or marketing visual (visual -> saved to visuals.assets.generated_assets) using Google's Gemini image models and immediately save it to the brand's assets. Supports optional reference images attached in chat or existing brand asset URLs to guide logo/visual style and geometry.",
    parameters: {
      type: "OBJECT",
      properties: {
        kind: {
          type: "STRING",
          enum: ["visual", "hero_image", "logo_light", "logo_dark", "favicon"],
          description: "Type of asset to generate.",
        },
        prompt: {
          type: "STRING",
          description: "Visual description or logo style direction (including how to adapt any reference image).",
        },
        reference_image_urls: {
          type: "ARRAY",
          items: { type: "STRING" },
          description:
            "Optional list of reference image URLs from the chat (e.g. '/generated/...') or brand assets to pass directly to the image model as visual references.",
        },
        use_reference_images: {
          type: "BOOLEAN",
          description:
            "Whether to pass attached chat reference image(s) to the image model. Defaults to true when the user attached image(s) in this turn; set true on follow-up turns to reuse the most recent reference image.",
        },
      },
      required: ["kind"],
    },
  },
];

// --------------------------------------------------------------------------- Helpers

function slugify(raw: string, fallback: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || fallback;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return typeof val === "object" && val !== null && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}

function cleanString(val: unknown): string | undefined {
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function toStringList(val: unknown): string[] | undefined {
  if (!Array.isArray(val)) return undefined;
  return val.map((x) => String(x ?? "").trim()).filter(Boolean);
}

function mergeUniqueStrings(existing: string[] | undefined, incoming: string[], replace = false): string[] {
  const out = replace ? [] : [...(existing ?? [])];
  const seen = new Set(out.map((s) => s.toLowerCase()));
  for (const item of incoming) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out;
}

function clampSlider(val: unknown): number | undefined {
  const num = typeof val === "number" ? val : typeof val === "string" && val.trim() ? Number(val) : NaN;
  if (!Number.isFinite(num)) return undefined;
  return Math.max(1, Math.min(5, Math.round(num)));
}

function clampInt(val: unknown, min: number, max: number): number | undefined {
  const num = typeof val === "number" ? val : typeof val === "string" && val.trim() ? Number(val) : NaN;
  if (!Number.isFinite(num)) return undefined;
  return Math.max(min, Math.min(max, Math.round(num)));
}

/** Forces a live recomputation of the 6-pillar readiness scorecard instead of returning stale cached data. */
function recomputeReadiness(brand: MasterBrand): BrandCompleteness {
  return computeSixPillarReadiness({
    ...brand,
    onboarding: {
      ...brand.onboarding,
      completeness: null,
    },
  });
}

function resolveEngineBaseUrl(): string {
  const raw = process.env.AGENT_ENGINE_URL?.trim() || DEFAULT_ENGINE_URL;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "localhost" ||
        parsed.hostname === "presentation" ||
        parsed.hostname === "host.docker.internal") &&
      parsed.port &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed.origin;
    }
  } catch {
    // Fall back to default localhost engine
  }
  return DEFAULT_ENGINE_URL;
}

/** Non-blocking sync to Agentic Engine (:8000) after Copilot mutates the brand. */
function triggerEngineBrandSync(brand: MasterBrand): void {
  const baseUrl = resolveEngineBaseUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ENGINE_SYNC_TIMEOUT_MS);
  void fetch(`${baseUrl}/api/brand/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(brand),
    signal: controller.signal,
  })
    .catch(() => {
      // Agentic Engine (:8000) is offline or timed out — ignore gracefully.
    })
    .finally(() => clearTimeout(timer));
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null; offline?: boolean; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, cache: "no-store", signal: controller.signal });
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return {
      ok: res.ok,
      status: res.status,
      data,
      ...(!res.ok
        ? {
            error:
              (typeof data?.detail === "string" && data.detail) ||
              (typeof data?.error === "string" && data.error) ||
              `HTTP ${res.status} ${res.statusText}`,
          }
        : {}),
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      status: 0,
      data: null,
      offline: !isAbort,
      error: isAbort
        ? `Request to Agentic Engine timed out after ${Math.round(timeoutMs / 1000)}s.`
        : err instanceof Error
          ? err.message
          : "Network error reaching Agentic Engine.",
    };
  } finally {
    clearTimeout(timer);
  }
}

function ensureVoiceProfile(draft: MasterBrand): VoiceProfile {
  if (!draft.identity.voice_profile) {
    draft.identity.voice_profile = {
      formality: 3,
      technicality: 3,
      boldness: 3,
      warmth: 3,
      preferred_vocabulary: [],
      banned_phrases: [],
      grammar_and_mechanics: [],
      sample_rewrites: [],
    };
  }
  const vp = draft.identity.voice_profile;
  vp.preferred_vocabulary = Array.isArray(vp.preferred_vocabulary) ? vp.preferred_vocabulary : [];
  vp.banned_phrases = Array.isArray(vp.banned_phrases) ? vp.banned_phrases : [];
  vp.grammar_and_mechanics = Array.isArray(vp.grammar_and_mechanics) ? vp.grammar_and_mechanics : [];
  vp.sample_rewrites = Array.isArray(vp.sample_rewrites) ? vp.sample_rewrites : [];
  return vp;
}

function ensureLocaleProfile(draft: MasterBrand): LocaleProfile {
  if (!draft.identity.locale_profile) {
    draft.identity.locale_profile = {
      locale_code: "en-US",
      region_archetype: "Global B2B",
      document_layout_standard: "A4",
      measurement_system: "metric",
      currency_symbol: "€",
      salutation_register: "professional",
      persuasion_style: "evidence-led",
      cultural_dont_phrases: [],
    };
  }
  if (!Array.isArray(draft.identity.locale_profile.cultural_dont_phrases)) {
    draft.identity.locale_profile.cultural_dont_phrases = [];
  }
  return draft.identity.locale_profile;
}

function ensureCompanyProfile(draft: MasterBrand): CompanyProfile {
  if (!draft.identity.company_profile) {
    draft.identity.company_profile = {
      legal_name: draft.identity.name,
      headquarters: "",
      brand_values: [],
      certifications: [],
      flagship_offerings: [],
    };
  }
  const cp = draft.identity.company_profile;
  cp.brand_values = Array.isArray(cp.brand_values) ? cp.brand_values : [];
  cp.certifications = Array.isArray(cp.certifications) ? cp.certifications : [];
  cp.flagship_offerings = Array.isArray(cp.flagship_offerings) ? cp.flagship_offerings : [];
  return cp;
}

function ensureLegalImprint(draft: MasterBrand): LegalImprint {
  if (!draft.identity.legal) {
    draft.identity.legal = {};
  }
  return draft.identity.legal;
}

function upsertPersonaIntoDraft(draft: MasterBrand, raw: Record<string, unknown>): { action: "created" | "updated"; persona: BuyerPersona } | null {
  const roleTitle = cleanString(raw.role_title);
  if (!roleTitle) return null;
  const list = [...(draft.identity.personas ?? [])];
  const explicitId = cleanString(raw.persona_id);
  const personaId = explicitId ? slugify(explicitId, slugify(roleTitle, "persona")) : slugify(roleTitle, `persona-${list.length + 1}`);
  const idx = list.findIndex(
    (p) =>
      p.persona_id.toLowerCase() === personaId.toLowerCase() ||
      (!explicitId && p.role_title.toLowerCase() === roleTitle.toLowerCase()),
  );
  const existing = idx >= 0 ? list[idx] : undefined;
  const persona: BuyerPersona = {
    persona_id: existing?.persona_id ?? personaId,
    role_title: roleTitle,
    company_profile: cleanString(raw.company_profile) ?? existing?.company_profile ?? "",
    pain_points: toStringList(raw.pain_points) ?? existing?.pain_points ?? [],
    evaluation_metrics: toStringList(raw.evaluation_metrics) ?? existing?.evaluation_metrics ?? [],
    objections: toStringList(raw.objections) ?? existing?.objections ?? [],
  };
  if (idx >= 0) list[idx] = persona;
  else list.push(persona);
  draft.identity.personas = list;
  return { action: idx >= 0 ? "updated" : "created", persona };
}

function upsertMessagingPillarIntoDraft(
  draft: MasterBrand,
  raw: Record<string, unknown>,
): { action: "created" | "updated"; pillar: MessagingPillar } | null {
  const title = cleanString(raw.title);
  const valueClaim = cleanString(raw.value_claim);
  if (!title || !valueClaim) return null;
  const list = [...(draft.identity.messaging_pillars ?? [])];
  const explicitId = cleanString(raw.pillar_id);
  const pillarId = explicitId ? slugify(explicitId, slugify(title, "pillar")) : slugify(title, `pillar-${list.length + 1}`);
  const idx = list.findIndex(
    (p) =>
      p.pillar_id.toLowerCase() === pillarId.toLowerCase() ||
      (!explicitId && p.title.toLowerCase() === title.toLowerCase()),
  );
  const existing = idx >= 0 ? list[idx] : undefined;
  const pillar: MessagingPillar = {
    pillar_id: existing?.pillar_id ?? pillarId,
    title,
    value_claim: valueClaim,
    proof_points: toStringList(raw.proof_points) ?? existing?.proof_points ?? [],
    example_metric: cleanString(raw.example_metric) ?? existing?.example_metric ?? "",
  };
  if (idx >= 0) list[idx] = pillar;
  else list.push(pillar);
  draft.identity.messaging_pillars = list;
  return { action: idx >= 0 ? "updated" : "created", pillar };
}

function upsertCompetitorIntoDraft(
  draft: MasterBrand,
  raw: Record<string, unknown>,
): { action: "created" | "updated"; competitor: CompetitorPositioning } | null {
  const name = cleanString(raw.competitor_or_status_quo);
  const weakness = cleanString(raw.their_weakness);
  const advantage = cleanString(raw.our_advantage);
  if (!name || !weakness || !advantage) return null;
  const list = [...(draft.identity.competitor_positioning ?? [])];
  const idx = list.findIndex((c) => c.competitor_or_status_quo.toLowerCase() === name.toLowerCase());
  const existing = idx >= 0 ? list[idx] : undefined;
  const competitor: CompetitorPositioning = {
    competitor_or_status_quo: name,
    their_weakness: weakness,
    our_advantage: advantage,
    comparison_dimension: cleanString(raw.comparison_dimension) ?? existing?.comparison_dimension ?? "Differentiation",
    avoid_visual_cues: toStringList(raw.avoid_visual_cues) ?? existing?.avoid_visual_cues ?? [],
  };
  if (idx >= 0) list[idx] = competitor;
  else list.push(competitor);
  draft.identity.competitor_positioning = list;
  return { action: idx >= 0 ? "updated" : "created", competitor };
}

function appendSampleRewrite(vp: VoiceProfile, raw: Record<string, unknown>): SampleRewrite | null {
  const context = cleanString(raw.context);
  const offBrand = cleanString(raw.off_brand);
  const onBrand = cleanString(raw.on_brand);
  if (!context || !offBrand || !onBrand) return null;
  const rewrite: SampleRewrite = {
    context,
    off_brand: offBrand,
    on_brand: onBrand,
    rationale: cleanString(raw.rationale) ?? "Aligns copy with brand tone, vocabulary, and proof standards.",
  };
  const dup = vp.sample_rewrites.some(
    (r) => r.context.toLowerCase() === context.toLowerCase() && r.on_brand.toLowerCase() === onBrand.toLowerCase(),
  );
  if (!dup) vp.sample_rewrites.push(rewrite);
  return rewrite;
}

async function commitField(ctx: ToolContext, path: string, value: unknown, customLabel?: string) {
  const orig = get(ctx.brand, path);
  const label = customLabel || LABEL[path] || path;
  const from = fmt(orig);
  if (JSON.stringify(orig ?? null) === JSON.stringify(value)) {
    return { status: "unchanged", path, label };
  }
  const patch: Pending = { [path]: { label, from, to: value } };
  const next = publishPending(ctx.brand, patch);
  next.onboarding.completeness = recomputeReadiness(next);
  const saved = await saveBrand(next, {
    actor: "Copilot",
    summary: `updated ${label.toLowerCase()} (v${next.onboarding.rule_set_version}).`,
    patch,
  });
  ctx.brand = saved.brand;
  ctx.actions.push({ type: "brand_published", brand: saved.brand, count: 1, summary: `updated ${label.toLowerCase()}` });
  ctx.refs.add(`v${saved.brand.onboarding.rule_set_version}`);
  triggerEngineBrandSync(saved.brand);
  return { status: "saved", path, label, from, to: value, rule_set_version: saved.brand.onboarding.rule_set_version };
}

async function commitBrandMutation(
  ctx: ToolContext,
  mutate: (draft: MasterBrand) => void,
  opts: {
    summary: string;
    touchedFields?: string[];
    count?: number;
    patch?: unknown;
    refs?: string[];
  },
): Promise<{ brand: MasterBrand; readiness: BrandCompleteness }> {
  const draft = structuredClone(ctx.brand);
  mutate(draft);
  const next = normalizeBrand(draft);
  for (const field of opts.touchedFields ?? []) {
    if (field.startsWith("identity.") || field.startsWith("visuals.") || field.startsWith("onboarding.")) {
      next.onboarding.field_status[field] = "confirmed";
    }
  }
  next.updated_at = new Date().toISOString();
  next.onboarding.rule_set_version += 1;
  const readiness = recomputeReadiness(next);
  next.onboarding.completeness = readiness;

  const saved = await saveBrand(next, {
    actor: "Copilot",
    summary: `${opts.summary} (v${next.onboarding.rule_set_version}).`,
    patch: opts.patch,
  });
  ctx.brand = saved.brand;
  ctx.actions.push({
    type: "brand_published",
    brand: saved.brand,
    count: opts.count ?? 1,
    summary: opts.summary,
  });
  ctx.refs.add(`v${saved.brand.onboarding.rule_set_version}`);
  for (const ref of opts.refs ?? []) ctx.refs.add(ref);
  triggerEngineBrandSync(saved.brand);
  return { brand: saved.brand, readiness };
}

function pillarScore(readiness: BrandCompleteness, id: CompletenessPillarId): number {
  return readiness.pillars.find((p) => p.pillar_id === id)?.score ?? 0;
}

// --------------------------------------------------------------------------- Local BrandAdvisor Fallback

interface LocalRecommendation {
  id: string;
  severity: "critical" | "opportunity" | "strength";
  lens: AdvisorLens;
  title: string;
  diagnosis: string;
  audience_impact: string;
  source: "deterministic";
  patch_preview: string | null;
}

function lensStatus(score: number): "strong" | "needs_attention" | "critical" {
  if (score >= 80) return "strong";
  if (score >= 55) return "needs_attention";
  return "critical";
}

function runLocalBrandAdvisorFallback(
  brand: MasterBrand,
  focusLenses?: AdvisorLens[],
): Record<string, unknown> {
  const activeLenses = focusLenses && focusLenses.length > 0 ? focusLenses : ALL_ADVISOR_LENSES;
  const readiness = recomputeReadiness(brand);
  const health = fileHealth(brand, {});
  const c = brand.visuals.colors;
  const t = brand.visuals.typography;
  const avoidColors = new Set(brand.onboarding.avoid.colors.map((x) => x.toUpperCase()));
  const avoidFonts = brand.onboarding.avoid.fonts.map((x) => x.toLowerCase());
  const recommendations: LocalRecommendation[] = [];

  // 1. Color accessibility & avoid conflicts
  let colorScore = 100;
  if (isHex(c.text_primary) && isHex(c.background)) {
    const ratio = contrast(c.text_primary, c.background);
    if (ratio < 4.5) {
      colorScore -= 35;
      recommendations.push({
        id: "local-wcag-text-bg",
        severity: "critical",
        lens: "color_consistency",
        title: "Body text fails WCAG 2.2 AA contrast",
        diagnosis: `text_primary (${c.text_primary}) on background (${c.background}) measures ${ratio.toFixed(2)}:1 (requires >= 4.5:1 for normal text).`,
        audience_impact: "Reduces legibility in slides, proposals, and web surfaces.",
        source: "deterministic",
        patch_preview: "Darken visuals.colors.text_primary or lighten visuals.colors.background to reach >= 4.5:1.",
      });
    }
  } else {
    colorScore -= 25;
    recommendations.push({
      id: "local-missing-core-colors",
      severity: "critical",
      lens: "color_consistency",
      title: "Core semantic colors incomplete",
      diagnosis: "One or more of primary, background, or text_primary is missing a valid 6-digit hex.",
      audience_impact: "Prevents deterministic WCAG enforcement across artifacts.",
      source: "deterministic",
      patch_preview: "Set visuals.colors.primary, background, and text_primary via update_brand_field or enrich_brand_pillar.",
    });
  }

  if (isHex(c.text_secondary) && isHex(c.background)) {
    const ratio = contrast(c.text_secondary, c.background);
    if (ratio < 4.5) {
      colorScore -= 12;
      recommendations.push({
        id: "local-wcag-muted-bg",
        severity: "opportunity",
        lens: "color_consistency",
        title: "Secondary muted text below WCAG AA normal text",
        diagnosis: `text_secondary (${c.text_secondary}) on background (${c.background}) measures ${ratio.toFixed(2)}:1 (< 4.5:1).`,
        audience_impact: "Footnotes, captions, and KPI labels may appear washed out on projectors.",
        source: "deterministic",
        patch_preview: "Increase contrast of visuals.colors.text_secondary against background.",
      });
    }
  }

  if (isHex(c.accent) && isHex(c.background)) {
    const ratio = contrast(c.accent, c.background);
    if (ratio < 3.0) {
      colorScore -= 15;
      recommendations.push({
        id: "local-wcag-accent-bg",
        severity: "opportunity",
        lens: "color_consistency",
        title: "Accent color fails WCAG 3:1 UI/large-text contrast",
        diagnosis: `accent (${c.accent}) on background (${c.background}) measures ${ratio.toFixed(2)}:1 (< 3.0:1).`,
        audience_impact: "CTAs, badges, and chart callouts lose visual prominence.",
        source: "deterministic",
        patch_preview: "Adjust visuals.colors.accent or restrict accent usage to dark/high-contrast surfaces.",
      });
    }
  }

  for (const [role, hex] of Object.entries(c)) {
    if (isHex(hex) && avoidColors.has(hex.toUpperCase())) {
      colorScore -= 25;
      recommendations.push({
        id: `local-avoid-color-${role}`,
        severity: "critical",
        lens: "color_consistency",
        title: `Active ${role} color conflicts with avoid list`,
        diagnosis: `visuals.colors.${role} is set to ${hex.toUpperCase()}, which is listed in onboarding.avoid.colors.`,
        audience_impact: "Contradictory color guardrails cause critic failures during artifact generation.",
        source: "deterministic",
        patch_preview: `Replace visuals.colors.${role} with an approved palette token or remove ${hex.toUpperCase()} from avoid colors.`,
      });
    }
  }
  colorScore = Math.max(0, Math.min(100, colorScore));

  // 2. Typography hierarchy & avoid-font conflicts
  let typoScore = pillarScore(readiness, "typography_hierarchy");
  for (const [role, font] of [
    ["heading_font", t.heading_font],
    ["body_font", t.body_font],
    ["mono_font", t.mono_font],
  ] as const) {
    if (font && avoidFonts.some((af) => font.toLowerCase().includes(af))) {
      typoScore = Math.max(0, typoScore - 30);
      recommendations.push({
        id: `local-avoid-font-${role}`,
        severity: "critical",
        lens: "typography_hierarchy",
        title: `Active ${role} conflicts with avoid font list`,
        diagnosis: `visuals.typography.${role} ("${font}") matches a forbidden font in onboarding.avoid.fonts.`,
        audience_impact: "Causes typography drift across generated HTML decks and documents.",
        source: "deterministic",
        patch_preview: `Update visuals.typography.${role} to an approved brand typeface.`,
      });
    }
  }
  if (!t.mono_font) {
    recommendations.push({
      id: "local-missing-mono",
      severity: "opportunity",
      lens: "typography_hierarchy",
      title: "Configure a monospace font for metrics and specs",
      diagnosis: "visuals.typography.mono_font is not set.",
      audience_impact: "KPI tables, pricing quotes, and engineering specs look sharper with tabular monospace typography.",
      source: "deterministic",
      patch_preview: "Set visuals.typography.mono_font (e.g. 'JetBrains Mono' or 'IBM Plex Mono').",
    });
  }

  // 3. Voice differentiation & cliché scan
  const copyCorpus = [
    brand.identity.tagline ?? "",
    brand.identity.mission ?? "",
    brand.onboarding.vision ?? "",
    brand.identity.company_profile?.boilerplate_short ?? "",
    ...(brand.identity.keywords ?? []),
    ...(brand.identity.messaging_pillars ?? []).flatMap((p) => [p.title, p.value_claim]),
  ]
    .join(" ")
    .toLowerCase();

  const matchedCliches = HYPE_CLICHES.filter((word) => copyCorpus.includes(word));
  let voiceScore = pillarScore(readiness, "voice_messaging_proofs");
  if (matchedCliches.length > 0) {
    voiceScore = Math.max(0, voiceScore - Math.min(25, matchedCliches.length * 8));
    recommendations.push({
      id: "local-hype-cliches",
      severity: "opportunity",
      lens: "voice_differentiation",
      title: `Hype clichés detected (${matchedCliches.join(", ")})`,
      diagnosis: `Brand copy contains generic marketing clichés: ${matchedCliches.join(", ")}.`,
      audience_impact: "Generic buzzwords erode credibility with skeptical B2B and executive buyers.",
      source: "deterministic",
      patch_preview: `Replace clichés with concrete proof metrics and add [${matchedCliches.join(", ")}] to identity.voice_profile.banned_phrases.`,
    });
  }
  if (!brand.identity.voice_profile || (brand.identity.voice_profile.sample_rewrites?.length ?? 0) === 0) {
    recommendations.push({
      id: "local-missing-voice-calibration",
      severity: "opportunity",
      lens: "voice_differentiation",
      title: "Calibrate voice sliders and rewrite exemplars",
      diagnosis: "identity.voice_profile lacks 4-axis calibration or before/after sample rewrites.",
      audience_impact: "Agents produce more consistent copy when anchored by explicit off-brand vs. on-brand rewrites.",
      source: "deterministic",
      patch_preview: "Call update_voice_profile to set formality/technicality/boldness/warmth and add a sample_rewrite.",
    });
  }

  // 4. Audience fit (ICP, personas, competitive positioning)
  const audienceScore = pillarScore(readiness, "target_market_icp");
  if ((brand.identity.personas?.length ?? 0) < 2) {
    recommendations.push({
      id: "local-missing-personas",
      severity: (brand.identity.personas?.length ?? 0) === 0 ? "critical" : "opportunity",
      lens: "audience_fit",
      title: "Define structured buyer personas",
      diagnosis: `Only ${brand.identity.personas?.length ?? 0} buyer persona(s) defined in identity.personas (recommended: 2–3).`,
      audience_impact: "Decks and sales collateral resonate much better when tailored to real buyer pain points and objections.",
      source: "deterministic",
      patch_preview: "Use upsert_persona to define 2–3 core buyer roles with pain points, KPIs, and objections.",
    });
  }
  if ((brand.identity.competitor_positioning?.length ?? 0) === 0) {
    recommendations.push({
      id: "local-missing-competitors",
      severity: "opportunity",
      lens: "audience_fit",
      title: "Document competitive positioning & status-quo whitespace",
      diagnosis: "identity.competitor_positioning is empty.",
      audience_impact: "Without explicit differentiation, battlecards and pitch slides fall back to generic claims.",
      source: "deterministic",
      patch_preview: "Use upsert_competitor to capture competitor weaknesses, our advantage, and visual cues to avoid.",
    });
  }

  // 5. Cross-source drift & governance
  const guardScore = pillarScore(readiness, "guardrails_constraints");
  const driftScore = Math.max(0, Math.min(100, Math.round(guardScore * 0.55 + health.pct * 0.45)));
  if (health.missing.length > 0) {
    recommendations.push({
      id: "local-missing-evidence-fields",
      severity: health.missing.length >= 4 ? "critical" : "opportunity",
      lens: "cross_source_drift",
      title: `${health.missing.length} brand field(s) have no source evidence`,
      diagnosis: `Missing fields: ${health.missing.map((m) => m.label).join(", ")}.`,
      audience_impact: "Unfilled tokens cause fallback styling or inconsistent copy across documents.",
      source: "deterministic",
      patch_preview: "Fill missing fields using enrich_brand_pillar or update_brand_field.",
    });
  }

  // 6. Strategic v2 completeness
  const completenessScore = readiness.overall_score;
  for (const pillar of readiness.pillars) {
    if (pillar.score < 70 && pillar.missing_signals.length > 0) {
      recommendations.push({
        id: `local-pillar-gap-${pillar.pillar_id}`,
        severity: pillar.score < 50 ? "critical" : "opportunity",
        lens: "strategic_completeness",
        title: `${pillar.label} is at ${pillar.score}%`,
        diagnosis: pillar.missing_signals.slice(0, 2).join("; "),
        audience_impact: "Strengthening this pillar raises overall brand readiness for autonomous generation.",
        source: "deterministic",
        patch_preview: `Run enrich_brand_pillar with pillar_id="${pillar.pillar_id}" to close missing signals.`,
      });
    }
  }

  const allLensScores = [
    {
      lens: "audience_fit" as const,
      label: "Target Audience & Persona Alignment",
      score: audienceScore,
      status: lensStatus(audienceScore),
      summary: `${brand.identity.personas?.length ?? 0} persona(s), ${brand.identity.competitor_positioning?.length ?? 0} competitor comparison(s).`,
    },
    {
      lens: "color_consistency" as const,
      label: "Color Harmony, Drift & WCAG 2.2 Accessibility",
      score: colorScore,
      status: lensStatus(colorScore),
      summary: isHex(c.text_primary) && isHex(c.background)
        ? `Body text contrast ${contrast(c.text_primary, c.background).toFixed(2)}:1; ${brand.onboarding.avoid.colors.length} avoid color(s).`
        : "Core semantic hex colors incomplete.",
    },
    {
      lens: "typography_hierarchy" as const,
      label: "Typography & Scale Coherence",
      score: typoScore,
      status: lensStatus(typoScore),
      summary: `Heading: ${t.heading_font ?? "unset"}, Body: ${t.body_font ?? "unset"}, Mono: ${t.mono_font ?? "unset"}.`,
    },
    {
      lens: "voice_differentiation" as const,
      label: "Voice, Messaging & Cliché Detection",
      score: voiceScore,
      status: lensStatus(voiceScore),
      summary: `${brand.identity.messaging_pillars?.length ?? 0} messaging pillar(s); ${matchedCliches.length} cliché(s) detected.`,
    },
    {
      lens: "cross_source_drift" as const,
      label: "Cross-Source & Cross-Artifact Drift",
      score: driftScore,
      status: lensStatus(driftScore),
      summary: `File health ${health.pct}% (${health.found}/${health.total}); ${brand.learned_preferences.presentation_rules.length} presentation rule(s).`,
    },
    {
      lens: "strategic_completeness" as const,
      label: "Strategic v2 Signal Completeness",
      score: completenessScore,
      status: lensStatus(completenessScore),
      summary: `6-pillar readiness ${readiness.overall_score}/100 (market_ready=${readiness.market_ready}).`,
    },
  ];

  const filteredLenses = allLensScores.filter((l) => activeLenses.includes(l.lens));
  const lensWeights: Record<AdvisorLens, number> = {
    audience_fit: 0.2,
    color_consistency: 0.22,
    typography_hierarchy: 0.16,
    voice_differentiation: 0.16,
    cross_source_drift: 0.14,
    strategic_completeness: 0.12,
  };
  const weightSum = filteredLenses.reduce((acc, l) => acc + lensWeights[l.lens], 0) || 1;
  const overall = Math.round(filteredLenses.reduce((acc, l) => acc + l.score * lensWeights[l.lens], 0) / weightSum);

  const severityOrder = { critical: 0, opportunity: 1, strength: 2 } as const;
  const filteredRecs = recommendations
    .filter((r) => activeLenses.includes(r.lens))
    .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity])
    .slice(0, 10);

  const criticalCount = filteredRecs.filter((r) => r.severity === "critical").length;

  return {
    mode: "local_deterministic_fallback",
    engine_note: "Agentic Engine (:8000) was offline or unreachable; ran deterministic local 6-lens BrandAdvisor fallback.",
    brand_id: brand.brand_id,
    brand_name: brand.identity.name,
    overall_alignment_score: overall,
    design_md_score: Math.round((colorScore + typoScore) / 2),
    executive_summary:
      criticalCount > 0
        ? `${brand.identity.name} scores ${overall}/100 overall with ${criticalCount} critical issue(s) to resolve first.`
        : `${brand.identity.name} scores ${overall}/100 overall with no critical blockers; ${filteredRecs.length} optimization opportunity(s) identified.`,
    model_used: "local-deterministic-fallback",
    lens_scores: filteredLenses,
    recommendations: filteredRecs,
  };
}

function toProxiedEngineUrl(rawUrl: string | null | undefined): string | null {
  return normalizeEnginePreviewUrl(rawUrl);
}

function extractCriticFindings(run: Record<string, unknown>): string[] {
  const findings: string[] = [];
  const validation = asRecord(run.validation);
  const decision = asRecord(run.decision);

  const pushIssues = (arr: unknown) => {
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (typeof item === "string" && item.trim()) {
        findings.push(item.trim());
      } else {
        const obj = asRecord(item);
        const msg =
          cleanString(obj?.message) ||
          cleanString(obj?.issue) ||
          cleanString(obj?.description) ||
          cleanString(obj?.detail);
        if (msg) findings.push(msg);
      }
    }
  };

  pushIssues(validation?.deterministic_issues);
  pushIssues(validation?.vision_issues);
  pushIssues(decision?.directives);

  return [...new Set(findings)].slice(0, 8);
}

// --------------------------------------------------------------------------- Main Executor

export async function executeBrandTool(
  name: string,
  rawArgs: Record<string, unknown> | undefined,
  ctx: ToolContext,
): Promise<Record<string, unknown>> {
  const args = rawArgs ?? {};
  const view = ctx.brand;

  switch (name) {
    case "get_brand_details": {
      const section = String(args.section || "all");
      ctx.refs.add("master_brand.json");
      if (section === "identity") {
        return {
          identity: view.identity,
          summary: view.onboarding.summary,
          vision: view.onboarding.vision,
          sector: view.onboarding.sector,
        };
      }
      if (section === "colors") return { colors: view.visuals.colors, avoid_colors: view.onboarding.avoid.colors };
      if (section === "palette") return { palette: view.onboarding.palette };
      if (section === "typography") {
        return {
          typography: view.visuals.typography,
          type_scale: view.onboarding.type_scale,
          avoid_fonts: view.onboarding.avoid.fonts,
        };
      }
      if (section === "assets") return { assets: view.visuals.assets };
      if (section === "layout") return { layout_preferences: view.visuals.layout_preferences };
      if (section === "rules") {
        return {
          learned_preferences: view.learned_preferences,
          avoid: view.onboarding.avoid,
          rule_set_version: view.onboarding.rule_set_version,
        };
      }
      if (section === "health") {
        ctx.refs.add("File health");
        ctx.refs.add("6-Pillar Readiness");
        return { health: fileHealth(view, {}), v2_readiness: recomputeReadiness(view) };
      }
      if (section === "v2_readiness") {
        ctx.refs.add("6-Pillar Readiness");
        return {
          v2_readiness: recomputeReadiness(view),
          health: fileHealth(view, {}),
          meta: view.meta ?? null,
        };
      }
      if (section === "personas") {
        ctx.refs.add("Personas & ICP");
        return {
          target_audience: view.identity.target_audience,
          personas: view.identity.personas ?? [],
          competitor_positioning: view.identity.competitor_positioning ?? [],
          locale_profile: view.identity.locale_profile ?? null,
        };
      }
      if (section === "messaging") {
        ctx.refs.add("Messaging");
        return {
          tagline: view.identity.tagline,
          mission: view.identity.mission,
          tone_of_voice: view.identity.tone_of_voice,
          keywords: view.identity.keywords,
          messaging_pillars: view.identity.messaging_pillars ?? [],
          competitor_positioning: view.identity.competitor_positioning ?? [],
        };
      }
      if (section === "voice_profile") {
        ctx.refs.add("Voice Profile");
        return {
          tone_of_voice: view.identity.tone_of_voice,
          keywords: view.identity.keywords,
          voice_profile: view.identity.voice_profile ?? null,
          locale_profile: view.identity.locale_profile ?? null,
          copywriting_rules: view.learned_preferences.copywriting_rules ?? [],
        };
      }
      if (section === "company_legal") {
        ctx.refs.add("Company & Legal");
        return {
          name: view.identity.name,
          sector: view.onboarding.sector,
          company_profile: view.identity.company_profile ?? null,
          legal: view.identity.legal ?? null,
        };
      }
      if (section === "color_system") {
        ctx.refs.add("Color System");
        return {
          colors: view.visuals.colors,
          color_system: view.visuals.color_system ?? null,
          palette: view.onboarding.palette,
          avoid_colors: view.onboarding.avoid.colors,
        };
      }
      if (section === "grammar") {
        ctx.refs.add("Visual Grammar");
        return {
          grammar: view.visuals.grammar ?? null,
          logo_guidelines: view.visuals.assets.logo_guidelines ?? null,
          sonic_motion: view.visuals.sonic_motion ?? null,
          spatial_and_surface: view.visuals.spatial_and_surface ?? null,
        };
      }
      if (section === "sources") {
        ctx.refs.add("Sources");
        return { sources: view.onboarding.sources, document_plan: view.onboarding.document_plan };
      }
      return { brand: view, health: fileHealth(view, {}), v2_readiness: recomputeReadiness(view) };
    }

    case "enrich_brand_pillar": {
      const pillarId = String(args.pillar_id || "") as CompletenessPillarId;
      if (!VALID_PILLAR_IDS.includes(pillarId)) {
        return { error: `Invalid pillar_id "${pillarId}". Expected one of: ${VALID_PILLAR_IDS.join(", ")}.` };
      }

      const beforeReadiness = recomputeReadiness(view);
      const beforeScore = pillarScore(beforeReadiness, pillarId);
      const payload = { ...args, ...(asRecord(args.fields) ?? {}) };
      const touched: string[] = [];
      const warnings: string[] = [];

      const { brand: saved, readiness } = await commitBrandMutation(
        ctx,
        (draft) => {
          // Core identity signals
          const tagline = cleanString(payload.tagline);
          if (tagline) {
            draft.identity.tagline = tagline;
            touched.push("identity.tagline");
          }
          const mission = cleanString(payload.mission);
          if (mission) {
            draft.identity.mission = mission;
            touched.push("identity.mission");
          }
          const vision = cleanString(payload.vision);
          if (vision) {
            draft.onboarding.vision = vision;
            touched.push("onboarding.vision");
          }
          const summary = cleanString(payload.summary);
          if (summary) {
            draft.onboarding.summary = summary;
            touched.push("onboarding.summary");
          }

          if (
            cleanString(payload.legal_name) ||
            cleanString(payload.headquarters) ||
            cleanString(payload.brand_archetype) ||
            Array.isArray(payload.brand_values) ||
            Array.isArray(payload.certifications) ||
            cleanString(payload.boilerplate_short)
          ) {
            const cp = ensureCompanyProfile(draft);
            if (cleanString(payload.legal_name)) cp.legal_name = cleanString(payload.legal_name)!;
            if (cleanString(payload.headquarters)) cp.headquarters = cleanString(payload.headquarters)!;
            if (cleanString(payload.brand_archetype)) cp.brand_archetype = cleanString(payload.brand_archetype);
            if (Array.isArray(payload.brand_values)) {
              cp.brand_values = mergeUniqueStrings(cp.brand_values, toStringList(payload.brand_values) ?? []);
            }
            if (Array.isArray(payload.certifications)) {
              cp.certifications = mergeUniqueStrings(cp.certifications, toStringList(payload.certifications) ?? []);
            }
            if (cleanString(payload.boilerplate_short)) cp.boilerplate_short = cleanString(payload.boilerplate_short);
            touched.push("identity.company_profile");
          }

          if (
            cleanString(payload.street_address) ||
            cleanString(payload.city) ||
            cleanString(payload.country) ||
            cleanString(payload.commercial_register) ||
            cleanString(payload.vat_id) ||
            cleanString(payload.email_sales)
          ) {
            const legal = ensureLegalImprint(draft);
            if (cleanString(payload.street_address)) legal.street_address = cleanString(payload.street_address);
            if (cleanString(payload.city)) legal.city = cleanString(payload.city);
            if (cleanString(payload.country)) legal.country = cleanString(payload.country);
            if (cleanString(payload.commercial_register)) legal.commercial_register = cleanString(payload.commercial_register);
            if (cleanString(payload.vat_id)) legal.vat_id = cleanString(payload.vat_id);
            if (cleanString(payload.email_sales)) legal.email_sales = cleanString(payload.email_sales);
            touched.push("identity.legal");
          }

          // Target market & ICP signals
          const targetAudience = cleanString(payload.target_audience);
          if (targetAudience) {
            draft.identity.target_audience = targetAudience;
            touched.push("identity.target_audience");
          }
          if (Array.isArray(payload.personas)) {
            let addedAny = false;
            for (const item of payload.personas) {
              const rec = asRecord(item);
              if (rec && upsertPersonaIntoDraft(draft, rec)) addedAny = true;
            }
            if (addedAny) touched.push("identity.personas");
          }
          if (Array.isArray(payload.competitor_positioning)) {
            let addedAny = false;
            for (const item of payload.competitor_positioning) {
              const rec = asRecord(item);
              if (rec && upsertCompetitorIntoDraft(draft, rec)) addedAny = true;
            }
            if (addedAny) touched.push("identity.competitor_positioning");
          }
          if (
            cleanString(payload.locale_code) ||
            cleanString(payload.region_archetype) ||
            cleanString(payload.document_layout_standard) ||
            cleanString(payload.currency_symbol) ||
            cleanString(payload.salutation_register)
          ) {
            const lp = ensureLocaleProfile(draft);
            if (cleanString(payload.locale_code)) lp.locale_code = cleanString(payload.locale_code)!;
            if (cleanString(payload.region_archetype)) lp.region_archetype = cleanString(payload.region_archetype)!;
            if (cleanString(payload.document_layout_standard)) {
              lp.document_layout_standard = cleanString(payload.document_layout_standard)!;
            }
            if (cleanString(payload.currency_symbol)) lp.currency_symbol = cleanString(payload.currency_symbol)!;
            if (cleanString(payload.salutation_register)) lp.salutation_register = cleanString(payload.salutation_register)!;
            touched.push("identity.locale_profile");
          }

          // Visual & accessibility signals
          const colorsObj = asRecord(payload.colors);
          if (colorsObj) {
            const validRoles: ColorRole[] = [
              "primary",
              "secondary",
              "accent",
              "background",
              "surface",
              "text_primary",
              "text_secondary",
            ];
            for (const role of validRoles) {
              const rawHex = cleanString(colorsObj[role]);
              if (!rawHex) continue;
              const hex = rawHex.toUpperCase();
              if (!isHex(hex)) {
                warnings.push(`Ignored invalid hex "${rawHex}" for visuals.colors.${role}.`);
                continue;
              }
              draft.visuals.colors[role] = hex;
              touched.push(`visuals.colors.${role}`);
            }
          }
          if (
            cleanString(payload.photography_lighting) ||
            Array.isArray(payload.photography_do) ||
            Array.isArray(payload.photography_dont)
          ) {
            draft.visuals.grammar = draft.visuals.grammar ?? {};
            draft.visuals.grammar.photography = draft.visuals.grammar.photography ?? {};
            if (cleanString(payload.photography_lighting)) {
              draft.visuals.grammar.photography.lighting_style = cleanString(payload.photography_lighting);
            }
            if (Array.isArray(payload.photography_do)) {
              draft.visuals.grammar.photography.do_subjects = mergeUniqueStrings(
                draft.visuals.grammar.photography.do_subjects,
                toStringList(payload.photography_do) ?? [],
              );
            }
            if (Array.isArray(payload.photography_dont)) {
              draft.visuals.grammar.photography.dont_subjects = mergeUniqueStrings(
                draft.visuals.grammar.photography.dont_subjects,
                toStringList(payload.photography_dont) ?? [],
              );
            }
            touched.push("visuals.grammar");
          }
          if (cleanString(payload.logo_clearspace_rule)) {
            draft.visuals.assets.logo_guidelines = {
              ...(draft.visuals.assets.logo_guidelines ?? {}),
              clearspace_rule: cleanString(payload.logo_clearspace_rule),
            };
            touched.push("visuals.assets.logo_guidelines");
          }

          // Typography & layout hierarchy signals
          if (cleanString(payload.heading_font)) {
            draft.visuals.typography.heading_font = cleanString(payload.heading_font)!;
            touched.push("visuals.typography.heading_font");
          }
          if (cleanString(payload.body_font)) {
            draft.visuals.typography.body_font = cleanString(payload.body_font)!;
            touched.push("visuals.typography.body_font");
          }
          if (cleanString(payload.editorial_font)) {
            draft.visuals.typography.editorial_font = cleanString(payload.editorial_font)!;
            touched.push("visuals.typography.editorial_font");
          }
          if (cleanString(payload.mono_font)) {
            draft.visuals.typography.mono_font = cleanString(payload.mono_font)!;
            touched.push("visuals.typography.mono_font");
          }
          if (cleanString(payload.border_radius)) {
            draft.visuals.layout_preferences.border_radius = cleanString(payload.border_radius)!;
            touched.push("visuals.layout_preferences.border_radius");
          }
          if (cleanString(payload.style_archetype)) {
            draft.visuals.layout_preferences.style_archetype = cleanString(payload.style_archetype)!;
            touched.push("visuals.layout_preferences.style_archetype");
          }
          if (cleanString(payload.density)) {
            draft.visuals.layout_preferences.density = cleanString(payload.density)!;
            touched.push("visuals.layout_preferences.density");
          }
          const scaleObj = asRecord(payload.type_scale);
          if (scaleObj) {
            draft.visuals.typography.scale = { ...(draft.visuals.typography.scale ?? {}) };
            for (const [k, v] of Object.entries(scaleObj)) {
              const val = cleanString(v);
              if (val) draft.visuals.typography.scale[k] = val;
            }
            touched.push("visuals.typography.scale");
          }
          if (Array.isArray(payload.typographic_rules)) {
            draft.visuals.typography.typographic_rules = mergeUniqueStrings(
              draft.visuals.typography.typographic_rules,
              toStringList(payload.typographic_rules) ?? [],
            );
            touched.push("visuals.typography.typographic_rules");
          }

          // Voice, messaging & proofs signals
          if (Array.isArray(payload.tone_of_voice)) {
            draft.identity.tone_of_voice = mergeUniqueStrings(
              draft.identity.tone_of_voice,
              toStringList(payload.tone_of_voice) ?? [],
            );
            touched.push("identity.tone_of_voice");
          }
          if (Array.isArray(payload.keywords)) {
            draft.identity.keywords = mergeUniqueStrings(
              draft.identity.keywords,
              toStringList(payload.keywords) ?? [],
            );
            touched.push("identity.keywords");
          }
          if (Array.isArray(payload.messaging_pillars)) {
            let addedAny = false;
            for (const item of payload.messaging_pillars) {
              const rec = asRecord(item);
              if (rec && upsertMessagingPillarIntoDraft(draft, rec)) addedAny = true;
            }
            if (addedAny) touched.push("identity.messaging_pillars");
          }
          const hasVoiceEdit =
            payload.formality !== undefined ||
            payload.technicality !== undefined ||
            payload.boldness !== undefined ||
            payload.warmth !== undefined ||
            Array.isArray(payload.preferred_vocabulary) ||
            Array.isArray(payload.banned_phrases) ||
            asRecord(payload.sample_rewrite) !== null;
          if (hasVoiceEdit) {
            const vp = ensureVoiceProfile(draft);
            const f = clampSlider(payload.formality);
            const tech = clampSlider(payload.technicality);
            const bold = clampSlider(payload.boldness);
            const warm = clampSlider(payload.warmth);
            if (f !== undefined) vp.formality = f;
            if (tech !== undefined) vp.technicality = tech;
            if (bold !== undefined) vp.boldness = bold;
            if (warm !== undefined) vp.warmth = warm;
            if (Array.isArray(payload.preferred_vocabulary)) {
              vp.preferred_vocabulary = mergeUniqueStrings(
                vp.preferred_vocabulary,
                toStringList(payload.preferred_vocabulary) ?? [],
              );
            }
            if (Array.isArray(payload.banned_phrases)) {
              vp.banned_phrases = mergeUniqueStrings(vp.banned_phrases, toStringList(payload.banned_phrases) ?? []);
            }
            const sr = asRecord(payload.sample_rewrite);
            if (sr) appendSampleRewrite(vp, sr);
            touched.push("identity.voice_profile");
          }

          // Guardrails & governance signals
          if (Array.isArray(payload.avoid_colors)) {
            const validHexes: string[] = [];
            for (const rawColor of toStringList(payload.avoid_colors) ?? []) {
              const hx = rawColor.toUpperCase();
              if (isHex(hx)) validHexes.push(hx);
              else warnings.push(`Ignored invalid avoid color "${rawColor}".`);
            }
            if (validHexes.length > 0) {
              draft.onboarding.avoid.colors = mergeUniqueStrings(draft.onboarding.avoid.colors, validHexes);
              touched.push("onboarding.avoid.colors");
            }
          }
          if (Array.isArray(payload.avoid_fonts)) {
            const fonts = toStringList(payload.avoid_fonts) ?? [];
            if (fonts.length > 0) {
              draft.onboarding.avoid.fonts = mergeUniqueStrings(draft.onboarding.avoid.fonts, fonts);
              touched.push("onboarding.avoid.fonts");
            }
          }
          for (const scope of VALID_RULE_SCOPES) {
            const rules = toStringList(payload[scope]);
            if (rules && rules.length > 0) {
              draft.learned_preferences[scope] = mergeUniqueStrings(draft.learned_preferences[scope], rules);
              touched.push(`learned_preferences.${scope}`);
            }
          }
        },
        {
          summary: `enriched brand pillar ${pillarId}`,
          touchedFields: touched,
          count: Math.max(1, touched.length),
          patch: { pillar_id: pillarId, updated_fields: touched },
          refs: ["6-Pillar Readiness", pillarId],
        },
      );

      const updatedPillar = readiness.pillars.find((p) => p.pillar_id === pillarId);
      return {
        status: touched.length > 0 ? "saved" : "unchanged",
        pillar_id: pillarId,
        updated_fields: [...new Set(touched)],
        before_score: beforeScore,
        after_score: updatedPillar?.score ?? beforeScore,
        overall_score: readiness.overall_score,
        market_ready: readiness.market_ready,
        remaining_gaps: updatedPillar?.missing_signals ?? [],
        warnings,
        rule_set_version: saved.onboarding.rule_set_version,
      };
    }

    case "upsert_persona": {
      const roleTitle = cleanString(args.role_title);
      if (!roleTitle) return { error: "role_title is required." };

      let outcome: { action: "created" | "updated"; persona: BuyerPersona } | null = null;
      const { brand: saved, readiness } = await commitBrandMutation(
        ctx,
        (draft) => {
          outcome = upsertPersonaIntoDraft(draft, args);
        },
        {
          summary: `saved buyer persona "${roleTitle}"`,
          touchedFields: ["identity.personas"],
          patch: { persona: args },
          refs: ["Personas & ICP"],
        },
      );

      return {
        status: "saved",
        action: outcome!.action,
        persona: outcome!.persona,
        total_personas: saved.identity.personas?.length ?? 0,
        icp_pillar_score: pillarScore(readiness, "target_market_icp"),
        overall_score: readiness.overall_score,
        rule_set_version: saved.onboarding.rule_set_version,
      };
    }

    case "upsert_messaging_pillar": {
      const title = cleanString(args.title);
      const valueClaim = cleanString(args.value_claim);
      if (!title || !valueClaim) return { error: "title and value_claim are required." };

      let outcome: { action: "created" | "updated"; pillar: MessagingPillar } | null = null;
      const { brand: saved, readiness } = await commitBrandMutation(
        ctx,
        (draft) => {
          outcome = upsertMessagingPillarIntoDraft(draft, args);
        },
        {
          summary: `saved messaging pillar "${title}"`,
          touchedFields: ["identity.messaging_pillars"],
          patch: { messaging_pillar: args },
          refs: ["Messaging"],
        },
      );

      return {
        status: "saved",
        action: outcome!.action,
        pillar: outcome!.pillar,
        total_pillars: saved.identity.messaging_pillars?.length ?? 0,
        voice_pillar_score: pillarScore(readiness, "voice_messaging_proofs"),
        overall_score: readiness.overall_score,
        rule_set_version: saved.onboarding.rule_set_version,
      };
    }

    case "upsert_competitor": {
      const competitorName = cleanString(args.competitor_or_status_quo);
      const weakness = cleanString(args.their_weakness);
      const advantage = cleanString(args.our_advantage);
      if (!competitorName || !weakness || !advantage) {
        return { error: "competitor_or_status_quo, their_weakness, and our_advantage are required." };
      }

      let outcome: { action: "created" | "updated"; competitor: CompetitorPositioning } | null = null;
      const { brand: saved, readiness } = await commitBrandMutation(
        ctx,
        (draft) => {
          outcome = upsertCompetitorIntoDraft(draft, args);
        },
        {
          summary: `saved competitive positioning vs "${competitorName}"`,
          touchedFields: ["identity.competitor_positioning"],
          patch: { competitor: args },
          refs: ["Personas & ICP"],
        },
      );

      return {
        status: "saved",
        action: outcome!.action,
        competitor: outcome!.competitor,
        total_competitors: saved.identity.competitor_positioning?.length ?? 0,
        icp_pillar_score: pillarScore(readiness, "target_market_icp"),
        overall_score: readiness.overall_score,
        rule_set_version: saved.onboarding.rule_set_version,
      };
    }

    case "update_voice_profile": {
      const replaceLists = args.replace_lists === true;
      const localeInput = { ...args, ...(asRecord(args.locale_profile) ?? {}) };
      const hasLocaleUpdates = Boolean(
        cleanString(localeInput.locale_code) ||
          cleanString(localeInput.region_archetype) ||
          cleanString(localeInput.document_layout_standard) ||
          cleanString(localeInput.measurement_system) ||
          cleanString(localeInput.currency_symbol) ||
          cleanString(localeInput.salutation_register) ||
          cleanString(localeInput.persuasion_style) ||
          Array.isArray(localeInput.cultural_dont_phrases),
      );

      const touched: string[] = [];
      let addedRewrite: SampleRewrite | null = null;

      const { brand: saved, readiness } = await commitBrandMutation(
        ctx,
        (draft) => {
          const vp = ensureVoiceProfile(draft);
          const f = clampSlider(args.formality);
          const tech = clampSlider(args.technicality);
          const bold = clampSlider(args.boldness);
          const warm = clampSlider(args.warmth);
          if (f !== undefined) vp.formality = f;
          if (tech !== undefined) vp.technicality = tech;
          if (bold !== undefined) vp.boldness = bold;
          if (warm !== undefined) vp.warmth = warm;

          const pref = toStringList(args.preferred_vocabulary);
          if (pref !== undefined) vp.preferred_vocabulary = mergeUniqueStrings(vp.preferred_vocabulary, pref, replaceLists);

          const banned = toStringList(args.banned_phrases);
          if (banned !== undefined) vp.banned_phrases = mergeUniqueStrings(vp.banned_phrases, banned, replaceLists);

          const grammar = toStringList(args.grammar_and_mechanics);
          if (grammar !== undefined) {
            vp.grammar_and_mechanics = mergeUniqueStrings(vp.grammar_and_mechanics, grammar, replaceLists);
          }

          const sr = asRecord(args.sample_rewrite);
          if (sr) addedRewrite = appendSampleRewrite(vp, sr);

          touched.push("identity.voice_profile");

          if (hasLocaleUpdates) {
            const lp = ensureLocaleProfile(draft);
            if (cleanString(localeInput.locale_code)) lp.locale_code = cleanString(localeInput.locale_code)!;
            if (cleanString(localeInput.region_archetype)) lp.region_archetype = cleanString(localeInput.region_archetype)!;
            if (cleanString(localeInput.document_layout_standard)) {
              lp.document_layout_standard = cleanString(localeInput.document_layout_standard)!;
            }
            if (cleanString(localeInput.measurement_system)) {
              lp.measurement_system = cleanString(localeInput.measurement_system)!;
            }
            if (cleanString(localeInput.currency_symbol)) lp.currency_symbol = cleanString(localeInput.currency_symbol)!;
            if (cleanString(localeInput.salutation_register)) {
              lp.salutation_register = cleanString(localeInput.salutation_register)!;
            }
            if (cleanString(localeInput.persuasion_style)) lp.persuasion_style = cleanString(localeInput.persuasion_style)!;
            const culturalDont = toStringList(localeInput.cultural_dont_phrases);
            if (culturalDont !== undefined) {
              lp.cultural_dont_phrases = mergeUniqueStrings(lp.cultural_dont_phrases, culturalDont, replaceLists);
            }
            touched.push("identity.locale_profile");
          }
        },
        {
          summary: hasLocaleUpdates ? "updated voice & locale profile" : "updated voice profile",
          touchedFields: touched,
          count: touched.length,
          patch: args,
          refs: ["Voice Profile"],
        },
      );

      return {
        status: "saved",
        voice_profile: saved.identity.voice_profile ?? null,
        locale_profile: saved.identity.locale_profile ?? null,
        added_rewrite: addedRewrite,
        voice_pillar_score: pillarScore(readiness, "voice_messaging_proofs"),
        overall_score: readiness.overall_score,
        rule_set_version: saved.onboarding.rule_set_version,
      };
    }

    case "update_company_legal": {
      const companyIn = { ...args, ...(asRecord(args.company_profile) ?? {}) };
      const legalIn = { ...args, ...(asRecord(args.legal) ?? {}) };
      const offeringIn = asRecord(companyIn.flagship_offering);

      const hasCompany = Boolean(
        cleanString(companyIn.legal_name) ||
          companyIn.founded_year !== undefined ||
          cleanString(companyIn.headquarters) ||
          cleanString(companyIn.employee_band) ||
          cleanString(companyIn.brand_archetype) ||
          Array.isArray(companyIn.brand_values) ||
          Array.isArray(companyIn.certifications) ||
          cleanString(companyIn.boilerplate_short) ||
          cleanString(companyIn.boilerplate_long) ||
          offeringIn,
      );

      const hasLegal = Boolean(
        cleanString(legalIn.street_address) ||
          cleanString(legalIn.postal_code) ||
          cleanString(legalIn.city) ||
          cleanString(legalIn.country) ||
          cleanString(legalIn.commercial_register) ||
          Array.isArray(legalIn.managing_directors) ||
          cleanString(legalIn.vat_id) ||
          cleanString(legalIn.phone) ||
          cleanString(legalIn.email_sales) ||
          cleanString(legalIn.email_engineering) ||
          cleanString(legalIn.website_url) ||
          cleanString(legalIn.terms_url) ||
          cleanString(legalIn.trademark_notice) ||
          cleanString(legalIn.copyright_template),
      );

      if (!hasCompany && !hasLegal) {
        return { error: "Provide at least one company_profile or legal field to update." };
      }

      const touched: string[] = [];
      let upsertedOffering: FlagshipOffering | null = null;

      const { brand: saved, readiness } = await commitBrandMutation(
        ctx,
        (draft) => {
          if (hasCompany) {
            const cp = ensureCompanyProfile(draft);
            if (cleanString(companyIn.legal_name)) cp.legal_name = cleanString(companyIn.legal_name)!;
            const yr = clampInt(companyIn.founded_year, 1700, 2100);
            if (yr !== undefined) cp.founded_year = yr;
            if (cleanString(companyIn.headquarters)) cp.headquarters = cleanString(companyIn.headquarters)!;
            if (cleanString(companyIn.employee_band)) cp.employee_band = cleanString(companyIn.employee_band);
            if (cleanString(companyIn.brand_archetype)) cp.brand_archetype = cleanString(companyIn.brand_archetype);
            if (Array.isArray(companyIn.brand_values)) {
              cp.brand_values = mergeUniqueStrings(cp.brand_values, toStringList(companyIn.brand_values) ?? []);
            }
            if (Array.isArray(companyIn.certifications)) {
              cp.certifications = mergeUniqueStrings(cp.certifications, toStringList(companyIn.certifications) ?? []);
            }
            if (cleanString(companyIn.boilerplate_short)) cp.boilerplate_short = cleanString(companyIn.boilerplate_short);
            if (cleanString(companyIn.boilerplate_long)) cp.boilerplate_long = cleanString(companyIn.boilerplate_long);

            if (offeringIn && cleanString(offeringIn.name)) {
              const nameStr = cleanString(offeringIn.name)!;
              const explicitId = cleanString(offeringIn.offering_id);
              const offeringId = explicitId ? slugify(explicitId, slugify(nameStr, "offering")) : slugify(nameStr, "offering");
              const idx = cp.flagship_offerings.findIndex(
                (o) =>
                  o.offering_id.toLowerCase() === offeringId.toLowerCase() ||
                  (!explicitId && o.name.toLowerCase() === nameStr.toLowerCase()),
              );
              const prev = idx >= 0 ? cp.flagship_offerings[idx] : undefined;
              const offering: FlagshipOffering = {
                offering_id: prev?.offering_id ?? offeringId,
                name: nameStr,
                drawing_or_sku: cleanString(offeringIn.drawing_or_sku) ?? prev?.drawing_or_sku,
                materials: toStringList(offeringIn.materials) ?? prev?.materials,
                key_specs: toStringList(offeringIn.key_specs) ?? prev?.key_specs ?? [],
                qa_standard: cleanString(offeringIn.qa_standard) ?? prev?.qa_standard,
                typical_lead_time: cleanString(offeringIn.typical_lead_time) ?? prev?.typical_lead_time,
                reference_unit_price: cleanString(offeringIn.reference_unit_price) ?? prev?.reference_unit_price,
              };
              if (idx >= 0) cp.flagship_offerings[idx] = offering;
              else cp.flagship_offerings.push(offering);
              upsertedOffering = offering;
            }
            touched.push("identity.company_profile");
          }

          if (hasLegal) {
            const legal = ensureLegalImprint(draft);
            if (cleanString(legalIn.street_address)) legal.street_address = cleanString(legalIn.street_address);
            if (cleanString(legalIn.postal_code)) legal.postal_code = cleanString(legalIn.postal_code);
            if (cleanString(legalIn.city)) legal.city = cleanString(legalIn.city);
            if (cleanString(legalIn.country)) legal.country = cleanString(legalIn.country);
            if (cleanString(legalIn.commercial_register)) legal.commercial_register = cleanString(legalIn.commercial_register);
            if (Array.isArray(legalIn.managing_directors)) {
              legal.managing_directors = toStringList(legalIn.managing_directors) ?? [];
            }
            if (cleanString(legalIn.vat_id)) legal.vat_id = cleanString(legalIn.vat_id);
            if (cleanString(legalIn.phone)) legal.phone = cleanString(legalIn.phone);
            if (cleanString(legalIn.email_sales)) legal.email_sales = cleanString(legalIn.email_sales);
            if (cleanString(legalIn.email_engineering)) legal.email_engineering = cleanString(legalIn.email_engineering);
            if (cleanString(legalIn.website_url)) legal.website_url = cleanString(legalIn.website_url);
            if (cleanString(legalIn.terms_url)) legal.terms_url = cleanString(legalIn.terms_url);
            if (cleanString(legalIn.trademark_notice)) legal.trademark_notice = cleanString(legalIn.trademark_notice);
            if (cleanString(legalIn.copyright_template)) legal.copyright_template = cleanString(legalIn.copyright_template);
            touched.push("identity.legal");
          }
        },
        {
          summary:
            hasCompany && hasLegal
              ? "updated company profile & legal imprint"
              : hasCompany
                ? "updated company profile"
                : "updated legal imprint",
          touchedFields: touched,
          count: touched.length,
          patch: args,
          refs: ["Company & Legal"],
        },
      );

      return {
        status: "saved",
        company_profile: saved.identity.company_profile ?? null,
        legal: saved.identity.legal ?? null,
        upserted_offering: upsertedOffering,
        core_pillar_score: pillarScore(readiness, "core_identity"),
        overall_score: readiness.overall_score,
        rule_set_version: saved.onboarding.rule_set_version,
      };
    }

    case "update_visual_grammar": {
      const photoIn = asRecord(args.photography);
      const iconIn = asRecord(args.iconography);
      const diagIn = asRecord(args.diagram);
      const logoIn = asRecord(args.logo_guidelines);
      const smIn = asRecord(args.sonic_motion);

      if (!photoIn && !iconIn && !diagIn && !logoIn && !smIn) {
        return { error: "Provide at least one section: photography, iconography, diagram, logo_guidelines, or sonic_motion." };
      }

      const touched: string[] = [];

      const { brand: saved, readiness } = await commitBrandMutation(
        ctx,
        (draft) => {
          if (photoIn || iconIn || diagIn) {
            const g: VisualGrammar = { ...(draft.visuals.grammar ?? {}) };
            if (photoIn) {
              const p = { ...(g.photography ?? {}) };
              if (cleanString(photoIn.lighting_style)) p.lighting_style = cleanString(photoIn.lighting_style);
              if (cleanString(photoIn.color_temperature)) p.color_temperature = cleanString(photoIn.color_temperature);
              if (cleanString(photoIn.subject_framing)) p.subject_framing = cleanString(photoIn.subject_framing);
              if (cleanString(photoIn.background_treatment)) p.background_treatment = cleanString(photoIn.background_treatment);
              if (Array.isArray(photoIn.surface_materials)) {
                p.surface_materials = mergeUniqueStrings(p.surface_materials, toStringList(photoIn.surface_materials) ?? []);
              }
              if (Array.isArray(photoIn.do_subjects)) {
                p.do_subjects = mergeUniqueStrings(p.do_subjects, toStringList(photoIn.do_subjects) ?? []);
              }
              if (Array.isArray(photoIn.dont_subjects)) {
                p.dont_subjects = mergeUniqueStrings(p.dont_subjects, toStringList(photoIn.dont_subjects) ?? []);
              }
              g.photography = p;
            }
            if (iconIn) {
              const ic = { ...(g.iconography ?? {}) };
              if (cleanString(iconIn.stroke_weight_px)) ic.stroke_weight_px = cleanString(iconIn.stroke_weight_px);
              if (cleanString(iconIn.corner_join)) ic.corner_join = cleanString(iconIn.corner_join);
              if (cleanString(iconIn.line_cap)) ic.line_cap = cleanString(iconIn.line_cap);
              if (cleanString(iconIn.fill_mode)) ic.fill_mode = cleanString(iconIn.fill_mode);
              const gridPx = clampInt(iconIn.grid_size_px, 8, 128);
              if (gridPx !== undefined) ic.grid_size_px = gridPx;
              g.iconography = ic;
            }
            if (diagIn) {
              const dg = { ...(g.diagram ?? {}) };
              if (cleanString(diagIn.archetype)) dg.archetype = cleanString(diagIn.archetype);
              if (cleanString(diagIn.connector_style)) dg.connector_style = cleanString(diagIn.connector_style);
              if (cleanString(diagIn.annotation_format)) dg.annotation_format = cleanString(diagIn.annotation_format);
              if (typeof diagIn.show_grid_backdrop === "boolean") dg.show_grid_backdrop = diagIn.show_grid_backdrop;
              g.diagram = dg;
            }
            draft.visuals.grammar = g;
            touched.push("visuals.grammar");
          }

          if (logoIn) {
            const lg: LogoGuidelines = { ...(draft.visuals.assets.logo_guidelines ?? {}) };
            if (cleanString(logoIn.mark_description)) lg.mark_description = cleanString(logoIn.mark_description);
            if (cleanString(logoIn.clearspace_rule)) lg.clearspace_rule = cleanString(logoIn.clearspace_rule);
            if (Array.isArray(logoIn.allowed_backgrounds_light_logo)) {
              lg.allowed_backgrounds_light_logo = mergeUniqueStrings(
                lg.allowed_backgrounds_light_logo,
                toStringList(logoIn.allowed_backgrounds_light_logo) ?? [],
              );
            }
            if (Array.isArray(logoIn.allowed_backgrounds_dark_logo)) {
              lg.allowed_backgrounds_dark_logo = mergeUniqueStrings(
                lg.allowed_backgrounds_dark_logo,
                toStringList(logoIn.allowed_backgrounds_dark_logo) ?? [],
              );
            }
            if (Array.isArray(logoIn.misuse_rules)) {
              lg.misuse_rules = mergeUniqueStrings(lg.misuse_rules, toStringList(logoIn.misuse_rules) ?? []);
            }
            draft.visuals.assets.logo_guidelines = lg;
            touched.push("visuals.assets.logo_guidelines");
          }

          if (smIn) {
            const sm: SonicMotion = { ...(draft.visuals.sonic_motion ?? {}) };
            const sonicIn = asRecord(smIn.sonic);
            if (sonicIn) {
              const s = { ...(sm.sonic ?? {}) };
              if (cleanString(sonicIn.voice_persona)) s.voice_persona = cleanString(sonicIn.voice_persona);
              const wpm = clampInt(sonicIn.speaking_wpm, 80, 240);
              if (wpm !== undefined) s.speaking_wpm = wpm;
              if (cleanString(sonicIn.acoustic_environment)) s.acoustic_environment = cleanString(sonicIn.acoustic_environment);
              if (cleanString(sonicIn.prosody_directive)) s.prosody_directive = cleanString(sonicIn.prosody_directive);
              sm.sonic = s;
            }
            const motionIn = asRecord(smIn.motion);
            if (motionIn) {
              const m = { ...(sm.motion ?? {}) };
              if (cleanString(motionIn.easing_curve_css)) m.easing_curve_css = cleanString(motionIn.easing_curve_css);
              const microMs = clampInt(motionIn.micro_transition_ms, 50, 2000);
              if (microMs !== undefined) m.micro_transition_ms = microMs;
              const revealMs = clampInt(motionIn.slide_reveal_ms, 100, 3000);
              if (revealMs !== undefined) m.slide_reveal_ms = revealMs;
              if (cleanString(motionIn.camera_movement_archetype)) {
                m.camera_movement_archetype = cleanString(motionIn.camera_movement_archetype);
              }
              if (typeof motionIn.allow_overshoot_spring === "boolean") {
                m.allow_overshoot_spring = motionIn.allow_overshoot_spring;
              }
              if (Array.isArray(motionIn.banned_motion_tropes)) {
                m.banned_motion_tropes = mergeUniqueStrings(
                  m.banned_motion_tropes,
                  toStringList(motionIn.banned_motion_tropes) ?? [],
                );
              }
              sm.motion = m;
            }
            draft.visuals.sonic_motion = sm;
            touched.push("visuals.sonic_motion");
          }
        },
        {
          summary: "updated visual grammar & guidelines",
          touchedFields: touched,
          count: touched.length,
          patch: args,
          refs: ["Visual Grammar"],
        },
      );

      return {
        status: "saved",
        grammar: saved.visuals.grammar ?? null,
        logo_guidelines: saved.visuals.assets.logo_guidelines ?? null,
        sonic_motion: saved.visuals.sonic_motion ?? null,
        visual_pillar_score: pillarScore(readiness, "visual_accessibility"),
        overall_score: readiness.overall_score,
        rule_set_version: saved.onboarding.rule_set_version,
      };
    }

    case "add_scoped_rule": {
      const scope = String(args.scope || "") as RuleScope;
      if (!VALID_RULE_SCOPES.includes(scope)) {
        return { error: `Invalid scope "${scope}". Expected one of: ${VALID_RULE_SCOPES.join(", ")}.` };
      }

      const incoming: string[] = [];
      const single = cleanString(args.rule);
      if (single) incoming.push(single);
      for (const r of toStringList(args.rules) ?? []) incoming.push(r);
      if (incoming.length === 0) return { error: "Provide a non-empty rule string." };

      const existing = [...(view.learned_preferences[scope] ?? [])];
      const existingLower = new Set(existing.map((r) => r.toLowerCase()));
      const added: string[] = [];
      for (const item of incoming) {
        const key = item.toLowerCase();
        if (!existingLower.has(key)) {
          existingLower.add(key);
          added.push(item);
        }
      }

      if (added.length === 0) {
        ctx.refs.add("Rules");
        return {
          status: "unchanged",
          scope,
          added: [],
          items: existing,
          message: "Rule already exists in this scope.",
        };
      }

      const { brand: saved, readiness } = await commitBrandMutation(
        ctx,
        (draft) => {
          draft.learned_preferences[scope] = [...(draft.learned_preferences[scope] ?? []), ...added];
        },
        {
          summary: `added ${added.length} rule(s) to ${scope}`,
          count: added.length,
          patch: { scope, added },
          refs: ["Rules", scope],
        },
      );

      return {
        status: "saved",
        scope,
        added,
        items: saved.learned_preferences[scope] ?? [],
        guardrails_pillar_score: pillarScore(readiness, "guardrails_constraints"),
        overall_score: readiness.overall_score,
        rule_set_version: saved.onboarding.rule_set_version,
      };
    }

    case "get_brand_advice": {
      const rawLenses = toStringList(args.focus_lenses);
      const focusLenses = rawLenses
        ? rawLenses.filter((l): l is AdvisorLens => (ALL_ADVISOR_LENSES as string[]).includes(l))
        : undefined;
      const stageRaw = String(args.context_stage || "platform");
      const contextStage =
        stageRaw === "onboarding" || stageRaw === "pre_generation" ? stageRaw : "platform";

      const recentArtifacts = await dbListArtifacts(ctx.brand.brand_id)
        .then((list) =>
          list.slice(0, 8).map((a) => ({
            id: a.id,
            name: a.name,
            type: a.type,
            score: a.score,
            status: a.status,
            critic_findings: a.criticFindings,
          })),
        )
        .catch(() => []);

      const engineUrl = resolveEngineBaseUrl();
      const res = await fetchJsonWithTimeout(
        `${engineUrl}/api/advisor/advise`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            brand: ctx.brand,
            context_stage: contextStage,
            ...(focusLenses && focusLenses.length > 0 ? { focus_lenses: focusLenses } : {}),
            use_llm: args.use_llm !== false,
            recent_artifacts: recentArtifacts,
          }),
        },
        ADVISOR_TIMEOUT_MS,
      );

      if (res.ok && res.data) {
        ctx.refs.add("BrandAdvisor");
        const rawRecs = Array.isArray(res.data.recommendations) ? res.data.recommendations : [];
        return {
          mode: "agentic_engine_live",
          brand_id: res.data.brand_id ?? ctx.brand.brand_id,
          brand_name: res.data.brand_name ?? ctx.brand.identity.name,
          overall_alignment_score: res.data.overall_alignment_score,
          design_md_score: res.data.design_md_score,
          executive_summary: res.data.executive_summary,
          model_used: res.data.model_used,
          lens_scores: res.data.lens_scores ?? [],
          recommendations: rawRecs.slice(0, 10).map((item) => {
            const rec = asRecord(item) ?? {};
            const patch = asRecord(rec.proposed_patch);
            return {
              id: rec.id,
              severity: rec.severity,
              lens: rec.lens,
              title: rec.title,
              diagnosis: rec.diagnosis,
              audience_impact: rec.audience_impact,
              source: rec.source,
              patch_preview: cleanString(patch?.preview_summary) ?? null,
              proposed_patch: patch ?? null,
            };
          }),
        };
      }

      ctx.refs.add("BrandAdvisor (local fallback)");
      return runLocalBrandAdvisorFallback(ctx.brand, focusLenses);
    }

    case "run_generation_pipeline": {
      const rawPipeline = String(args.pipeline_type || "").trim();
      const enginePipeline = PIPELINE_TO_ENGINE_TYPE[rawPipeline];
      if (!enginePipeline) {
        return {
          error: `Unsupported pipeline_type "${rawPipeline}". Expected one of: ${USER_PIPELINE_TYPES.join(", ")}.`,
        };
      }
      const userPipelineKey: UserPipelineType = (USER_PIPELINE_TYPES as readonly string[]).includes(rawPipeline)
        ? (rawPipeline as UserPipelineType)
        : rawPipeline === "merch_pack"
          ? "merch_studio"
          : rawPipeline === "brand_svg"
            ? "svg_studio"
            : rawPipeline === "visual_asset"
              ? "visual_edit"
              : "presentation";

      const prompt = cleanString(args.prompt);
      if (!prompt) return { error: "prompt is required to run a generation pipeline." };

      const reviewRaw = cleanString(args.review_mode);
      const wantsHumanReview =
        /\b(review|approve|approval|checkpoint|confirm before|before publishing|human[- ]in[- ]the[- ]loop|hitl)\b/i.test(
          prompt,
        );
      const reviewMode =
        reviewRaw === "autonomous" || reviewRaw === "final_approval" || reviewRaw === "staged_checkpoints"
          ? reviewRaw
          : wantsHumanReview
            ? "final_approval"
            : "autonomous";

      const extraParams: Record<string, unknown> = {};
      const incomingParams = asRecord(args.params);
      if (incomingParams) {
        for (const [k, v] of Object.entries(incomingParams)) {
          if (!STRIPPED_PIPELINE_PARAM_KEYS.has(k) && v !== undefined) {
            extraParams[k] = v;
          }
        }
      }

      const engineUrl = resolveEngineBaseUrl();

      // Sync the active dashboard brand first so `:8000` generates with the exact latest tokens & rules.
      const syncRes = await fetchJsonWithTimeout(
        `${engineUrl}/api/brand/sync`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(ctx.brand),
        },
        ENGINE_SYNC_TIMEOUT_MS,
      );

      if (!syncRes.ok && syncRes.offline) {
        return {
          status: "engine_offline",
          offline: true,
          pipeline_type: userPipelineKey,
          message:
            "The Agentic Engine (:8000) is currently offline. Start the local stack with `./start.sh` (or run `.venv/bin/uvicorn src.api.server:app --port 8000` inside `presentation/`) and try again.",
        };
      }

      const runRes = await fetchJsonWithTimeout(
        `${engineUrl}/api/workflows/runs`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            pipeline_type: enginePipeline,
            review_mode: reviewMode,
            params: {
              ...extraParams,
              prompt,
              brand_id: ctx.brand.brand_id,
            },
          }),
        },
        PIPELINE_TIMEOUT_MS,
      );

      if (!runRes.ok || !runRes.data) {
        if (runRes.offline) {
          return {
            status: "engine_offline",
            offline: true,
            pipeline_type: userPipelineKey,
            message:
              "The Agentic Engine (:8000) is currently offline. Start it with `./start.sh` and try again.",
          };
        }
        return {
          error: runRes.error || `Workflow run failed on Agentic Engine (status ${runRes.status}).`,
          pipeline_type: userPipelineKey,
        };
      }

      const runObj = asRecord(runRes.data.run) ?? runRes.data;
      const returnedRunId = cleanString(runObj.run_id);
      const runId = returnedRunId ?? `run-${userPipelineKey}-${Date.now().toString(36)}`;
      const runStatus = cleanString(runObj.status) ?? cleanString(runRes.data.status) ?? "approved";
      const validationObj = asRecord(runObj.validation);
      const decisionObj = asRecord(runObj.decision);
      const finalObj = asRecord(runObj.final_payload);
      const draftObj = asRecord(runObj.draft_payload);

      const rawCompositeScore =
        typeof decisionObj?.composite_score === "number"
          ? Math.max(0, Math.min(100, Math.round(decisionObj.composite_score)))
          : typeof validationObj?.deterministic_score === "number"
            ? Math.max(0, Math.min(100, Math.round(validationObj.deterministic_score)))
            : null;
      const criticScore = rawCompositeScore ?? 90;
      const awaitingApproval = isAwaitingApprovalStatus(runStatus);

      const rawPreview =
        cleanString(runObj.preview_url) ??
        cleanString(finalObj?.preview_url) ??
        cleanString(draftObj?.preview_url) ??
        null;
      const proxiedPreviewUrl = toProxiedEngineUrl(rawPreview);
      const criticFindings = extractCriticFindings(runObj);
      const meta = PIPELINE_META[userPipelineKey];

      const rawTitle =
        cleanString(finalObj?.title) ??
        cleanString(draftObj?.title) ??
        `${meta.label}: ${prompt.length > 48 ? `${prompt.slice(0, 48)}…` : prompt}`;

      const summary =
        cleanString(finalObj?.summary) ??
        cleanString(draftObj?.summary) ??
        cleanString(decisionObj?.rationale) ??
        `Generated ${meta.label.toLowerCase()} for ${ctx.brand.identity.name} via the Agentic Engine.`;

      const artifactStatus: ArtifactStatus =
        runStatus === "approved"
          ? "Approved"
          : runStatus === "awaiting_plan_approval" ||
              runStatus === "awaiting_final_approval" ||
              runStatus === "escalated_to_human"
            ? "In review"
            : runStatus === "rejected" || runStatus === "failed"
              ? "Needs fixes"
              : "Draft";

      // If the engine rendered an HTML preview, capture it so ArtifactViewer renders live inside Platform.
      let previewHtml: string | undefined;
      let previewImageUrl: string | undefined;
      if (rawPreview) {
        const lower = rawPreview.toLowerCase();
        if (lower.endsWith(".html") || lower.endsWith(".htm")) {
          const rawPath = rawPreview.startsWith("/") ? rawPreview : `/${rawPreview}`;
          const ctrl = new AbortController();
          const tmr = setTimeout(() => ctrl.abort(), 4_000);
          try {
            const htmlRes = await fetch(`${engineUrl}${rawPath}`, { cache: "no-store", signal: ctrl.signal });
            if (htmlRes.ok) {
              const htmlText = await htmlRes.text();
              if (htmlText.length <= 1_500_000) {
                previewHtml = htmlText
                  .replaceAll('"/outputs/', '"/api/engine/outputs/')
                  .replaceAll("'/outputs/", "'/api/engine/outputs/");
              }
            }
          } catch {
            // Optional inline HTML hydration — preview URL still works directly via proxy.
          } finally {
            clearTimeout(tmr);
          }
        } else if (/\.(png|jpe?g|webp|gif|svg)$/i.test(lower) && proxiedPreviewUrl) {
          previewImageUrl = proxiedPreviewUrl;
        }
      }

      const artifact = await dbUpsertArtifact(
        ctx.brand.brand_id,
        {
          id: slugify(runId, `art-${Date.now().toString(36)}`),
          name: rawTitle,
          type: meta.artifactType,
          category: meta.category,
          designSystemId: meta.designSystemId,
          score: Math.max(0, Math.min(100, Math.round(criticScore))),
          updated: "Just now",
          status: artifactStatus,
          summary,
          criticFindings,
          html: previewHtml,
          imageUrl: previewImageUrl,
          prompt,
          model: cleanString(decisionObj?.decision_model) ?? "agentic-engine",
        },
        { actor: "Agentic Engine" },
      );

      ctx.refs.add("Agentic Engine");
      ctx.refs.add(artifact.name);
      ctx.actions.push({ type: "artifact_saved", artifact });
      if (args.open_artifacts === true) {
        ctx.actions.push({ type: "navigate", page: "Artifacts" });
      }

      if (returnedRunId) {
        if (!ctx.workflowRuns) ctx.workflowRuns = [];
        ctx.workflowRuns.push({
          runId: returnedRunId,
          pipelineType: userPipelineKey,
          title: rawTitle,
          status: runStatus,
          reviewMode,
          compositeScore: rawCompositeScore,
          summary,
          ...(proxiedPreviewUrl ? { previewUrl: proxiedPreviewUrl } : {}),
          artifactId: artifact.id,
          awaitingApproval,
        });
      }

      return {
        status: runStatus,
        run_id: runId,
        review_mode: reviewMode,
        awaiting_approval: awaitingApproval,
        pipeline_type: userPipelineKey,
        engine_pipeline_type: enginePipeline,
        artifact_id: artifact.id,
        artifact_name: artifact.name,
        artifact_status: artifact.status,
        critic_score: artifact.score,
        decision_verdict: cleanString(decisionObj?.verdict) ?? null,
        revision_count: typeof runObj.revision_count === "number" ? runObj.revision_count : 0,
        preview_url: proxiedPreviewUrl,
        artifacts_url: "/artifacts",
        summary,
        critic_findings: criticFindings,
      };
    }

    case "get_artifact_details": {
      const q = typeof args.query === "string" ? args.query.trim() : "";
      ctx.refs.add("Artifacts");
      const list = await dbListArtifacts(ctx.brand.brand_id);

      if (!q) {
        return {
          count: list.length,
          artifacts: list.map((a) => ({
            id: a.id,
            name: a.name,
            type: a.type,
            score: a.score,
            status: a.status,
            updated: a.updated,
            findings_count: a.criticFindings.length,
            design_system_id: a.designSystemId ?? null,
          })),
        };
      }

      const match = await dbGetArtifact(ctx.brand.brand_id, q);

      if (!match) {
        return {
          error: `No artifact matching "${args.query}" found.`,
          available: list.map((a) => a.name),
        };
      }

      ctx.refs.add(match.name);
      const designSystem = match.designSystemId
        ? await loadDesignSystemFile(ctx.brand.brand_id, match.designSystemId)
        : null;
      if (designSystem && match.designSystemId) {
        ctx.refs.add(`design-systems/${match.designSystemId}.json`);
      }

      return {
        artifact: match,
        design_system_summary: designSystem
          ? {
              document: designSystem.document,
              rules: designSystem.rules,
              status: designSystem.status,
              colors: designSystem.colors,
            }
          : null,
      };
    }

    case "save_artifact": {
      const name = String(args.name || "").trim();
      if (!name) return { error: "name is required." };
      const rawId = typeof args.id === "string" && args.id.trim() ? args.id.trim() : name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      const statusRaw = String(args.status || "Draft");
      const status: ArtifactStatus =
        statusRaw === "Approved" || statusRaw === "In review" || statusRaw === "Needs fixes" ? statusRaw : "Draft";
      const artifact = await dbUpsertArtifact(
        ctx.brand.brand_id,
        {
          id: rawId || `art-${Date.now().toString(36)}`,
          name,
          type: typeof args.type === "string" && args.type.trim() ? args.type.trim() : "Document",
          designSystemId: typeof args.design_system_id === "string" ? args.design_system_id.trim() || undefined : undefined,
          score: typeof args.score === "number" ? args.score : 92,
          updated: "Just now",
          status,
          summary: typeof args.summary === "string" ? args.summary.trim() : "",
          criticFindings: Array.isArray(args.critic_findings) ? args.critic_findings.map((x) => String(x)) : [],
          html: typeof args.html === "string" ? args.html : undefined,
          slides: Array.isArray(args.slides) ? args.slides.map((x) => String(x)) : undefined,
        },
        { actor: "Copilot" },
      );
      ctx.refs.add(artifact.name);
      ctx.actions.push({ type: "artifact_saved", artifact });
      return { status: "saved", artifact: { id: artifact.id, name: artifact.name, type: artifact.type, score: artifact.score, status: artifact.status } };
    }

    case "get_design_system": {
      const docId = typeof args.doc_id === "string" && args.doc_id.trim() ? args.doc_id.trim() : undefined;
      const data = await loadDesignSystemFile(ctx.brand.brand_id, docId);
      if (!data) {
        return { error: `Design system "${docId ?? "index"}" not found for brand "${ctx.brand.brand_id}".` };
      }
      ctx.refs.add(docId ? `design-systems/${docId}.json` : "design-systems/index.json");
      return { doc_id: docId ?? "index", data };
    }

    case "get_brand_evidence": {
      const file = await loadBrandEvidenceFile(ctx.brand.brand_id);
      if (!file) return { error: `No brand-file.json found for "${ctx.brand.brand_id}".` };
      ctx.refs.add("brand-file.json");
      const kind = String(args.kind || "summary");
      const query = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";

      if (kind === "summary") {
        return {
          schema: file.schema,
          company: file.company,
          tokens_count: Array.isArray(file.tokens) ? file.tokens.length : 0,
          rules_count: Array.isArray(file.rules) ? file.rules.length : 0,
          evidence_count: Array.isArray(file.evidence) ? file.evidence.length : 0,
          questions_count: Array.isArray(file.questions) ? file.questions.length : 0,
          exemplars_count: Array.isArray(file.exemplars) ? file.exemplars.length : 0,
        };
      }

      const rawList = file[kind];
      if (!Array.isArray(rawList)) return { [kind]: rawList ?? null };
      const filtered = query
        ? rawList.filter((item) => JSON.stringify(item).toLowerCase().includes(query))
        : rawList;
      return { kind, total: filtered.length, items: filtered.slice(0, 25) };
    }

    case "check_color_contrast": {
      const fg = String(args.foreground_hex || "").trim().toUpperCase();
      if (!isHex(fg)) return { error: `Invalid foreground_hex "${fg}". Expected 6-digit hex like #004FE1.` };
      ctx.refs.add("Contrast check");

      const c = view.visuals.colors;
      const targets: Array<[string, string]> = [];
      if (typeof args.background_hex === "string" && args.background_hex.trim()) {
        const bg = args.background_hex.trim().toUpperCase();
        if (!isHex(bg)) return { error: `Invalid background_hex "${bg}". Expected 6-digit hex like #FFFFFF.` };
        targets.push([paletteName(view, bg) ?? bg, bg]);
      } else {
        if (isHex(c.background)) targets.push([`background (${paletteName(view, c.background) ?? c.background})`, c.background]);
        if (isHex(c.surface)) targets.push([`surface (${paletteName(view, c.surface) ?? c.surface})`, c.surface]);
        if (isHex(c.primary)) targets.push([`primary (${paletteName(view, c.primary) ?? c.primary})`, c.primary]);
        if (isHex(c.text_primary)) targets.push([`text_primary (${paletteName(view, c.text_primary) ?? c.text_primary})`, c.text_primary]);
      }

      const checks = targets.map(([label, bg]) => {
        const ratio = Number(contrast(fg, bg).toFixed(2));
        return {
          against: label,
          background_hex: bg,
          ratio,
          wcag_aa_normal: ratio >= 4.5,
          wcag_aa_large: ratio >= 3.0,
          wcag_aaa: ratio >= 7.0,
        };
      });

      const onAvoidList = view.onboarding.avoid.colors.some((x) => x.toLowerCase() === fg.toLowerCase());
      return { foreground_hex: fg, palette_name: paletteName(view, fg), on_avoid_list: onAvoidList, checks };
    }

    case "update_brand_field":
    case "stage_brand_edit": {
      const path = String(args.path || "").trim();
      if (!path) return { error: "path is required." };
      const type = fieldType(path);
      const value = Array.isArray(args.values_list)
        ? args.values_list.map((x) => String(x).trim()).filter(Boolean)
        : type === "list" && typeof args.value === "string"
          ? args.value.split(",").map((x) => x.trim()).filter(Boolean)
          : args.value !== undefined
            ? String(args.value).trim()
            : undefined;

      if (value === undefined) return { error: "Provide value (string) or values_list (string[])." };

      const warnings: string[] = [];
      if (type === "color") {
        const hex = String(value).toUpperCase();
        if (!isHex(hex)) return { error: `Invalid hex color "${value}". Use a 6-digit hex like #004FE1.` };
        if (view.onboarding.avoid.colors.some((c) => c.toLowerCase() === hex.toLowerCase())) {
          warnings.push(`${hex} is on ${view.identity.name}'s avoid list.`);
        }
        const res = await commitField(ctx, path, hex, typeof args.label === "string" ? args.label : undefined);
        return { ...res, warnings };
      }

      if (type === "font" && typeof value === "string") {
        if (view.onboarding.avoid.fonts.some((f) => value.toLowerCase().includes(f.toLowerCase()))) {
          warnings.push(`${value} is on ${view.identity.name}'s avoid list.`);
        }
      }

      const res = await commitField(ctx, path, value, typeof args.label === "string" ? args.label : undefined);
      return { ...res, warnings };
    }

    case "manage_brand_rule": {
      const action = String(args.action || "");
      const target = String(args.target || "");
      const value = typeof args.value === "string" ? args.value.trim() : "";
      const index = typeof args.index === "number" ? args.index : undefined;

      const targetMap: Record<string, { path: string; label: string; isHex?: boolean }> = {
        presentation_rules: { path: "learned_preferences.presentation_rules", label: "Presentation rules" },
        visual_edit_rules: { path: "learned_preferences.visual_edit_rules", label: "Visual edit rules" },
        document_rules: { path: "learned_preferences.document_rules", label: "Document rules" },
        copywriting_rules: { path: "learned_preferences.copywriting_rules", label: "Copywriting rules" },
        avoid_colors: { path: "onboarding.avoid.colors", label: "Avoid colors", isHex: true },
        avoid_fonts: { path: "onboarding.avoid.fonts", label: "Avoid fonts" },
      };

      const cfg = targetMap[target];
      if (!cfg) return { error: `Unknown target "${target}".` };

      const current = [...((get(view, cfg.path) as string[] | undefined) ?? [])];

      if (action === "add") {
        if (!value) return { error: "value is required for add." };
        const normalized = cfg.isHex ? value.toUpperCase() : value;
        if (cfg.isHex && !isHex(normalized)) return { error: `Invalid hex color "${value}".` };
        if (!current.some((item) => item.toLowerCase() === normalized.toLowerCase())) current.push(normalized);
      } else if (action === "edit") {
        if (index === undefined || index < 0 || index >= current.length) {
          return { error: `Invalid index ${index}. List has ${current.length} items.` };
        }
        if (!value) return { error: "value is required for edit." };
        const normalized = cfg.isHex ? value.toUpperCase() : value;
        if (cfg.isHex && !isHex(normalized)) return { error: `Invalid hex color "${value}".` };
        current[index] = normalized;
      } else if (action === "remove") {
        if (index !== undefined && index >= 0 && index < current.length) {
          current.splice(index, 1);
        } else if (value) {
          const idx = current.findIndex((item) => item.toLowerCase() === value.toLowerCase());
          if (idx === -1) return { error: `"${value}" not found in ${target}.` };
          current.splice(idx, 1);
        } else {
          return { error: "Provide index or value to remove." };
        }
      } else {
        return { error: `Unknown action "${action}".` };
      }

      const res = await commitField(ctx, cfg.path, current, cfg.label);
      ctx.refs.add("Rules");
      return { ...res, items: current };
    }

    case "open_field_editor": {
      const path = String(args.path || "").trim();
      if (!path) return { error: "path is required." };
      const preset = Array.isArray(args.preset_list)
        ? args.preset_list.map((x) => String(x))
        : typeof args.preset === "string"
          ? args.preset
          : undefined;
      ctx.actions.push({ type: "open_editor", path, label: LABEL[path] ?? path, preset });
      return { status: "editor_opened", path, preset };
    }

    case "navigate_page": {
      const page = String(args.page || "") as PageName;
      if (!VALID_PAGES.includes(page)) return { error: `Invalid page "${page}".` };
      ctx.actions.push({ type: "navigate", page });
      return { status: "navigated", page };
    }

    case "generate_brand_image": {
      const kind = String(args.kind || "visual") as AssetKind;
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      const labelMap: Record<AssetKind, string> = {
        logo_light: "Logo (light)",
        logo_dark: "Logo (dark)",
        favicon: "Favicon",
        hero_image: prompt ? (prompt.length > 36 ? `${prompt.slice(0, 36)}…` : prompt) : "Hero image",
        visual: prompt ? (prompt.length > 36 ? `${prompt.slice(0, 36)}…` : prompt) : "Generated visual",
      };
      try {
        const referenceImages: ReferenceImage[] = [];
        const requestedUrls = Array.isArray(args.reference_image_urls)
          ? [...new Set(args.reference_image_urls.map((u) => String(u).trim()).filter(Boolean))].slice(0, MAX_REFERENCE_IMAGES)
          : [];

        if (requestedUrls.length > 0 && ctx.resolveImage) {
          for (const url of requestedUrls) {
            const img = await ctx.resolveImage(url);
            if (img) referenceImages.push(img);
          }
        }
        if (referenceImages.length === 0 && args.use_reference_images !== false) {
          if (ctx.turnReferenceImages?.length) {
            referenceImages.push(...ctx.turnReferenceImages.slice(0, MAX_REFERENCE_IMAGES));
          } else if (args.use_reference_images === true && ctx.recentReferenceImages?.length) {
            referenceImages.push(...ctx.recentReferenceImages.slice(0, MAX_REFERENCE_IMAGES));
          }
        }

        const result = await generateBrandAssetImage({
          brand: ctx.brand,
          prompt,
          kind,
          referenceImages,
        });
        ctx.refs.add("Nano Banana");
        if (referenceImages.length > 0) ctx.refs.add("Reference image");
        if (kind === "logo_light" || kind === "logo_dark" || kind === "favicon") {
          await commitField(ctx, `visuals.assets.${kind}`, result.url);
        } else if (kind === "hero_image") {
          const heroes = [...ctx.brand.visuals.assets.hero_images];
          if (!heroes.includes(result.url)) heroes.unshift(result.url);
          await commitField(ctx, "visuals.assets.hero_images", heroes, "Hero images");
        } else {
          const cur = [...ctx.brand.visuals.assets.generated_assets];
          if (!cur.includes(result.url)) cur.unshift(result.url);
          await commitField(ctx, "visuals.assets.generated_assets", cur, "Generated assets");
        }
        const image: ChatImageAttachment = {
          url: result.url,
          label: labelMap[kind],
          kind,
          model: result.model,
        };
        const visualArtifact = await dbUpsertArtifact(
          ctx.brand.brand_id,
          {
            id: `vis-${Date.now().toString(36)}`,
            name: labelMap[kind],
            type: `Generated · ${kind.replace("_", " ")}`,
            category: "Visuals",
            score: 95,
            updated: "Just now",
            status: "Approved",
            summary: prompt || `Generated ${kind.replace("_", " ")} using ${result.model}.`,
            criticFindings: [],
            imageUrl: result.url,
            prompt: prompt || result.enforcedPrompt,
            model: result.model,
          },
          { actor: "Nano Banana", logActivity: false },
        ).catch(() => null);
        if (visualArtifact) ctx.actions.push({ type: "artifact_saved", artifact: visualArtifact });
        ctx.images.push(image);
        ctx.actions.push({ type: "image_generated", image, prompt: prompt || labelMap[kind] });
        return {
          status: "generated_and_saved",
          url: result.url,
          model: result.model,
          kind,
          reference_images_used: referenceImages.length,
        };
      } catch (err) {
        return { error: err instanceof Error ? err.message : "Image generation failed" };
      }
    }

    default:
      return { error: `Unknown tool "${name}".` };
  }
}
