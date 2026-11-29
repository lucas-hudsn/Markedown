// Shape of master_brand.json (markedown.brand/v2.0 + v1 backwards-compatible contract) plus the `onboarding` extension.

export type FieldStatus =
  | "confirmed"
  | "declared"
  | "measured"
  | "website_headline"
  | "palette_order"
  | "flexible"
  | "open_question"
  | "not_found"
  | "derived"
  | "ai_synthesized"
  | "curated_verified"
  | "picked_by_model"
  | "guide_text"
  | "brand_scan"
  | "css_variable"
  | "social_profile";

export type ColorRole =
  | "primary"
  | "secondary"
  | "accent"
  | "background"
  | "surface"
  | "text_primary"
  | "text_secondary";

export interface PaletteEntry {
  token: string;
  name: string;
  value: string;
  status: FieldStatus;
}

export interface TypeStyle {
  role: string;
  font: string;
  weight: number;
  size: string;
  line_height: string;
}

export interface DocumentPlanItem {
  id: string;
  label: string;
  has_example: boolean;
}

export interface BrandSource {
  name: string;
  kind: string;
  url: string | null;
  pages: number;
  labelled_as: string;
  sha256: string;
  /** Sebastian's scope tags (audience, channel, unit, locale, date, tool). */
  unit?: string;
  audience?: string;
  channel?: string;
  locale?: string;
  dated?: string;
  tool?: string;
}

export interface BrandVariantOverlay {
  scope: { unit?: string; audience?: string; channel?: string; locale?: string };
  set: Record<string, string>;
  replaces?: Record<string, string>;
  status: "confirmed" | "declared" | "observed" | string;
  confirmed_by?: string;
  confirmed_at?: string;
  sources?: string[];
}

export interface BrandVariants {
  schema: string;
  units?: Array<{ id: string; name: string; parent: string | null; inherits: "all" | "none" | string }>;
  audiences?: string[];
  channels?: string[];
  locales?: string[];
  falls_back?: { channel?: Record<string, string> };
  precedence?: { look?: string[]; voice?: string[] };
  overlays: BrandVariantOverlay[];
  observed?: Array<{ scope: Record<string, string>; field: string; value: string; sources?: string[]; note?: string }>;
  rules?: Array<{ statement: string; scope: Record<string, string[]>; token?: string; replaces?: string }>;
}

export interface OnboardingAdvisorExport {
  why_offered?: {
    level: string;
    signs: string[];
    found: string[];
    missing: string[];
    company_size?: Record<string, unknown>;
  };
  answers?: Array<{
    pair: string;
    shown: string[];
    choice: string;
    key: string;
    via: string;
    heard?: string;
    at: string;
  }>;
  kept_from_sources?: Array<{ field: string; value: string; status: string; from: string }>;
}

export interface OnboardingLookReading {
  source: string;
  style: string | null;
  density_seen: string | null;
  density_measured: string | null;
  text_share: number | null;
  agreed: boolean;
  note?: string;
}

export interface OnboardingSocialSource {
  network: string;
  handle: string;
  url: string | null;
  bio: string | null;
  link_in_bio?: string | null;
  link_leads_to_website?: boolean | null;
  posts_read: number;
  pictures_kept: number;
  hashtags?: string[];
  specimen?: boolean;
  read_via?: string;
  fetched_at?: string;
  from_cache?: boolean;
  voice_material?: string[];
  weight_note?: string;
}

export interface Sector {
  sector: string;
  family: string;
  category: string;
  confidence: number;
}

// --------------------------------------------------------------------------- markedown.brand/v2.0 interfaces

export interface BrandMeta {
  schema_version?: string;
  brand_version?: string;
  design_system_name?: string;
  status?: "draft" | "active" | "archived" | string;
  maintainers?: string[];
  accessibility_standard?: string;
  source_authority?: string;
}

export interface BuyerPersona {
  persona_id: string;
  role_title: string;
  company_profile: string;
  pain_points: string[];
  evaluation_metrics: string[];
  objections: string[];
}

export interface MessagingPillar {
  pillar_id: string;
  title: string;
  value_claim: string;
  proof_points: string[];
  example_metric: string;
}

export interface CompetitorPositioning {
  competitor_or_status_quo: string;
  their_weakness: string;
  our_advantage: string;
  comparison_dimension: string;
  avoid_visual_cues: string[];
}

export interface SampleRewrite {
  context: string;
  off_brand: string;
  on_brand: string;
  rationale: string;
}

export interface VoiceProfile {
  formality: number;
  technicality: number;
  boldness: number;
  warmth: number;
  preferred_vocabulary: string[];
  banned_phrases: string[];
  grammar_and_mechanics: string[];
  sample_rewrites: SampleRewrite[];
}

export interface LocaleProfile {
  locale_code: string;
  region_archetype: string;
  document_layout_standard: string;
  measurement_system: string;
  currency_symbol: string;
  salutation_register: string;
  persuasion_style: string;
  cultural_dont_phrases: string[];
}

export interface FlagshipOffering {
  offering_id: string;
  name: string;
  drawing_or_sku?: string;
  materials?: string[];
  key_specs: string[];
  qa_standard?: string;
  typical_lead_time?: string;
  reference_unit_price?: string;
}

export interface CompanyProfile {
  legal_name: string;
  founded_year?: number | null;
  headquarters: string;
  employee_band?: string;
  industry_codes?: Record<string, string>;
  brand_archetype?: string;
  brand_values: string[];
  certifications: string[];
  flagship_offerings: FlagshipOffering[];
  boilerplate_short?: string;
  boilerplate_long?: string;
}

export interface LegalImprint {
  street_address?: string;
  postal_code?: string;
  city?: string;
  country?: string;
  commercial_register?: string;
  managing_directors?: string[];
  vat_id?: string;
  phone?: string;
  email_sales?: string;
  email_engineering?: string;
  website_url?: string;
  terms_url?: string;
  default_commercial_terms?: Record<string, unknown>;
  trademark_notice?: string;
  copyright_template?: string;
  social_links?: Record<string, string>;
}

export interface ColorSwatchSpec {
  token_path: string;
  name: string;
  hex: string;
  rgb?: string;
  oklch?: string;
  cmyk?: string;
  pantone?: string | null;
  ral?: string | null;
  role?: string;
  usage_ratio_target?: string;
  allowed_contexts?: string[];
  forbidden_contexts?: string[];
  provenance?: string;
}

export interface AccessibleColorPairing {
  pair_name: string;
  foreground_token: string;
  foreground_hex: string;
  background_token: string;
  background_hex: string;
  contrast_ratio: number;
  wcag_rating: "AAA" | "AA" | "AA-Large" | "FAIL" | string;
  approved_usage?: string;
}

export interface SemanticStatusColors {
  success?: string;
  success_surface?: string;
  warning?: string;
  warning_text?: string;
  warning_surface?: string;
  error?: string;
  error_surface?: string;
  info?: string;
  info_surface?: string;
  border_default?: string;
  border_strong?: string;
  focus_ring?: string;
  [key: string]: string | undefined;
}

export interface ExtendedColorSystem {
  swatches?: ColorSwatchSpec[];
  tonal_scales?: Record<string, Record<string, string>>;
  semantic_status?: SemanticStatusColors;
  dark_mode_tokens?: Record<string, string>;
  data_visualization_palette?: string[];
  approved_pairings?: AccessibleColorPairing[];
  color_rationing_rules?: string[];
}

export interface FontFamilyMeta {
  name: string;
  fallback_stack: string;
  source?: "system" | "google_fonts" | "self_hosted" | "commercial_license" | string;
  weights_available?: number[];
  license_note?: string;
}

export interface TypeStyleToken {
  font_family: string;
  font_size: string;
  font_weight?: number;
  line_height?: number | string;
  letter_spacing?: string;
  text_transform?: string;
  font_variant_numeric?: string;
  usage?: string;
}

export interface BackgroundImageAsset {
  asset_id: string;
  url: string;
  category?: string;
  title?: string;
  alt_text?: string;
  aspect_ratio?: string;
  dominant_surface?: "light" | "dark" | "neutral" | string;
  recommended_contexts?: string[];
  overlay_scrim_rule?: string;
  provenance?: string;
}

export interface LogoGuidelines {
  mark_description?: string;
  clearspace_rule?: string;
  minimum_size_print_mm?: Record<string, number>;
  minimum_size_digital_px?: Record<string, number>;
  allowed_backgrounds_light_logo?: string[];
  allowed_backgrounds_dark_logo?: string[];
  misuse_rules?: string[];
}

export interface SpatialAndSurface {
  base_unit_px?: number;
  spacing_scale?: Record<string, string>;
  radii?: Record<string, string>;
  borders?: Record<string, string>;
  elevation?: Record<string, string>;
  grid_web?: Record<string, unknown>;
  grid_slide_16x9?: Record<string, unknown>;
  presentation_layout?: Record<string, unknown> | null;
  print_din_5008?: Record<string, unknown> | null;
  breakpoints?: Record<string, string>;
  omitted_styles?: Array<{ style: string; reason: string }>;
}

export interface VisualGrammar {
  photography?: {
    lighting_style?: string;
    color_temperature?: string;
    subject_framing?: string;
    background_treatment?: string;
    surface_materials?: string[];
    aspect_ratios?: Record<string, string>;
    do_subjects?: string[];
    dont_subjects?: string[];
    [key: string]: unknown;
  };
  iconography?: {
    stroke_weight_px?: string;
    corner_join?: string;
    line_cap?: string;
    fill_mode?: string;
    grid_size_px?: number;
    [key: string]: unknown;
  };
  diagram?: {
    archetype?: string;
    connector_style?: string;
    annotation_format?: string;
    show_grid_backdrop?: boolean;
    [key: string]: unknown;
  };
}

export interface SonicMotion {
  sonic?: {
    voice_persona?: string;
    speaking_wpm?: number;
    clause_pause_ms?: number;
    metric_callout_pause_ms?: number;
    acoustic_environment?: string;
    sonic_chime_frequencies_hz?: number[];
    prosody_directive?: string;
    [key: string]: unknown;
  };
  motion?: {
    easing_curve_css?: string;
    easing_curve_dtcg?: number[];
    micro_transition_ms?: number;
    slide_reveal_ms?: number;
    camera_movement_archetype?: string;
    genie_world_preset?: string;
    allow_overshoot_spring?: boolean;
    banned_motion_tropes?: string[];
    [key: string]: unknown;
  };
}

export type ComponentTokens = Record<string, Record<string, unknown>>;
export type ChannelGuidelines = Record<string, Record<string, unknown>>;

export type CompletenessPillarId =
  | "core_identity"
  | "target_market_icp"
  | "visual_accessibility"
  | "typography_hierarchy"
  | "voice_messaging_proofs"
  | "guardrails_constraints";

export interface CompletenessPillar {
  pillar_id: CompletenessPillarId | string;
  label: string;
  score: number;
  weight: number;
  status: "strong" | "needs_refinement" | "critical_gap";
  missing_signals: string[];
  recommended_questions: string[];
}

export interface BrandCompleteness {
  overall_score: number;
  market_ready: boolean;
  arrival_scenario:
    | "A_ugly_or_thin_web"
    | "B_unstructured_pdfs"
    | "C_zero_assets"
    | "D_complete_brand"
    | string;
  pillars: CompletenessPillar[];
  blocking_gaps: string[];
  auto_enriched_fields: string[];
}

export interface OnboardingExtension {
  note?: string | null;
  summary: string | null;
  vision: string | null;
  values?: string | null;
  purpose?: string | null;
  sector: Sector | null;
  palette: PaletteEntry[];
  type_scale: TypeStyle[];
  document_plan: DocumentPlanItem[];
  field_status: Record<string, FieldStatus>;
  avoid: { colors: string[]; fonts: string[] };
  sources: BrandSource[];
  rule_set_version: number;
  completeness?: BrandCompleteness | null;
  derived?: Record<string, string>;
  open_questions?: number;
  nothing_measured?: string | null;
  advisor?: OnboardingAdvisorExport | null;
  look_readings?: OnboardingLookReading[];
  social?: OnboardingSocialSource[] | null;
}

export interface MasterBrand {
  brand_id: string;
  source_url: string | null;
  updated_at: string;
  meta?: BrandMeta;
  variants?: BrandVariants | null;
  identity: {
    name: string;
    tagline: string | null;
    mission: string | null;
    target_audience: string | null;
    tone_of_voice: string[];
    keywords: string[];
    personas?: BuyerPersona[];
    messaging_pillars?: MessagingPillar[];
    competitor_positioning?: CompetitorPositioning[];
    voice_profile?: VoiceProfile;
    locale_profile?: LocaleProfile;
    company_profile?: CompanyProfile | null;
    legal?: LegalImprint | null;
  };
  visuals: {
    colors: Record<ColorRole, string | null>;
    color_system?: ExtendedColorSystem | null;
    typography: {
      heading_font: string | null;
      body_font: string | null;
      editorial_font?: string | null;
      mono_font: string | null;
      scale: Record<string, string>;
      font_stacks?: Record<string, FontFamilyMeta>;
      type_styles?: Record<string, TypeStyleToken>;
      typographic_rules?: string[];
    };
    assets: {
      logo_light: string | null;
      logo_dark: string | null;
      logo_stacked_light?: string | null;
      logo_mark?: string | null;
      logo_mono_black?: string | null;
      favicon: string | null;
      hero_images: string[];
      background_images?: BackgroundImageAsset[];
      generated_assets: string[];
      logo_guidelines?: LogoGuidelines | null;
    };
    layout_preferences: {
      border_radius: string | null;
      style_archetype: string | null;
      density: string | null;
    };
    spatial_and_surface?: SpatialAndSurface | null;
    grammar?: VisualGrammar | null;
    sonic_motion?: SonicMotion | null;
    component_tokens?: ComponentTokens;
    channel_guidelines?: ChannelGuidelines;
  };
  learned_preferences: {
    presentation_rules: string[];
    visual_edit_rules: string[];
    document_rules?: string[];
    copywriting_rules?: string[];
  };
  /** Always present after loading: the loader fills defaults when a strict file leaves it out. */
  onboarding: OnboardingExtension;
}

/** Deep partial brand update accepted by `PATCH /api/brand` (`v2Patch`) for atomic v2 sub-panel persistence. */
export interface BrandV2Patch {
  source_url?: string | null;
  meta?: Partial<BrandMeta>;
  identity?: Partial<MasterBrand["identity"]>;
  visuals?: {
    colors?: Partial<MasterBrand["visuals"]["colors"]>;
    color_system?: Partial<ExtendedColorSystem> | null;
    typography?: Partial<MasterBrand["visuals"]["typography"]>;
    assets?: Partial<MasterBrand["visuals"]["assets"]>;
    layout_preferences?: Partial<MasterBrand["visuals"]["layout_preferences"]>;
    spatial_and_surface?: Partial<SpatialAndSurface> | null;
    grammar?: Partial<VisualGrammar> | null;
    sonic_motion?: Partial<SonicMotion> | null;
    component_tokens?: ComponentTokens;
    channel_guidelines?: ChannelGuidelines;
  };
  learned_preferences?: Partial<MasterBrand["learned_preferences"]>;
  onboarding?: Partial<OnboardingExtension>;
  /** Convenience shorthand keys folded cleanly into `identity` if supplied directly. */
  personas?: BuyerPersona[];
  messaging_pillars?: MessagingPillar[];
  competitor_positioning?: CompetitorPositioning[];
  voice_profile?: Partial<VoiceProfile>;
  locale_profile?: Partial<LocaleProfile>;
  company_profile?: Partial<CompanyProfile> | null;
  legal?: Partial<LegalImprint> | null;
}

export interface DesignSystemIndexEntry {
  id: string;
  label: string;
  file: string;
  archetype: string;
  medium: string;
  format: string;
  has_example: boolean;
  drift_in_examples: number;
  ready: boolean;
}

export interface DesignSystemIndex {
  schema?: string;
  generated_at?: string;
  brand_id: string;
  brand_name: string;
  rule_set_version: number;
  count: number;
  documents: DesignSystemIndexEntry[];
}

export interface DesignSystemColorToken {
  value: string;
  token: string | null;
  name: string;
  status: string;
}

export interface DesignSystemTypeRole {
  font: string;
  size: string;
  weight: number;
  line_height: number | string;
  source?: string;
}

export interface DesignSystemBlock {
  id: string;
  label: string;
  required: boolean;
  holds: string[];
  type_role: string;
  typography: {
    font: string;
    size: string;
    weight: number;
    line_height: number | string;
  };
  colors: {
    text?: { role: string; token: string | null; value: string };
    fill?: { role: string; token: string | null; value: string };
  };
  contrast?: Array<{
    pair: string;
    ratio: number;
    needs: number;
    passes: boolean;
  }>;
}

export interface DocumentDesignSystem {
  schema?: string;
  generated_at?: string;
  brand: { id: string; name: string; rule_set_version: number };
  document: {
    id: string;
    label: string;
    why?: string;
    origin?: string;
    archetype: { id: string; label: string };
    medium: string;
    page: {
      format: string;
      width: number | null;
      height: number | null;
      unit: string;
      orientation: string;
      margins: { top: number; right: number; bottom: number; left: number };
      columns: number;
    };
    priced?: boolean;
    has_example?: boolean;
  };
  colors: Record<string, DesignSystemColorToken>;
  typography: {
    unit: string;
    body_size: string;
    roles: Record<string, DesignSystemTypeRole>;
  };
  blocks: DesignSystemBlock[];
  rules: {
    brand: Array<{ id: string; statement: string }>;
    avoid: { colors: string[]; fonts: string[] };
    format_guidance: string[];
  };
  status: {
    ready: boolean;
    drift_in_examples: number;
    notes?: string[];
  };
  css_variables: Record<string, string>;
}
