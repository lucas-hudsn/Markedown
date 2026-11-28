// Shape of master_brand.json (the team's data contract) plus the `onboarding` extension.
// Onboarding produces the file; the platform only reads it.

export type FieldStatus =
  | "confirmed"
  | "declared"
  | "measured"
  | "website_headline"
  | "palette_order"
  | "flexible"
  | "open_question"
  | "not_found";

export type ColorRole = "primary" | "secondary" | "accent" | "background" | "surface" | "text_primary" | "text_secondary";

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
}

export interface Sector {
  sector: string;
  family: string;
  category: string;
  confidence: number;
}

export interface OnboardingExtension {
  summary: string | null;
  vision: string | null;
  sector: Sector | null;
  palette: PaletteEntry[];
  type_scale: TypeStyle[];
  document_plan: DocumentPlanItem[];
  field_status: Record<string, FieldStatus>;
  avoid: { colors: string[]; fonts: string[] };
  sources: BrandSource[];
  rule_set_version: number;
}

export interface MasterBrand {
  brand_id: string;
  source_url: string | null;
  updated_at: string;
  identity: {
    name: string;
    tagline: string | null;
    mission: string | null;
    target_audience: string | null;
    tone_of_voice: string[];
    keywords: string[];
  };
  visuals: {
    colors: Record<ColorRole, string | null>;
    typography: {
      heading_font: string | null;
      body_font: string | null;
      mono_font: string | null;
      scale: Record<string, string>;
    };
    assets: {
      logo_light: string | null;
      logo_dark: string | null;
      favicon: string | null;
      hero_images: string[];
      generated_assets: string[];
    };
    layout_preferences: {
      border_radius: string | null;
      style_archetype: string | null;
      density: string | null;
    };
  };
  learned_preferences: {
    presentation_rules: string[];
    visual_edit_rules: string[];
  };
  /** Always present after loading: the loader fills defaults when a strict file leaves it out. */
  onboarding: OnboardingExtension;
}
