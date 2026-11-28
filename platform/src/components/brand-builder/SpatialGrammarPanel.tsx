"use client";

import { Camera, Check, Grid, Layers, Plus, ShieldCheck, Sparkles, Trash2, Volume2 } from "lucide-react";
import { useEffect, useState } from "react";
import { contrast, fontStack, isHex } from "@/lib/brand";
import type {
  BrandV2Patch,
  LogoGuidelines,
  MasterBrand,
  SonicMotion,
  SpatialAndSurface,
  VisualGrammar,
} from "@/lib/types";

type SaveV2Patch = (v2Patch: BrandV2Patch, summary?: string, actor?: string) => Promise<MasterBrand | null>;

interface Props {
  brand: MasterBrand;
  onSaveV2Patch: SaveV2Patch;
  onAsk: (q: string) => void;
}

interface ArchetypePreset {
  id: string;
  title: string;
  subtitle: string;
  radius: string;
  density: "compact" | "balanced" | "spacious";
  spatial: Partial<SpatialAndSurface>;
}

const ARCHETYPE_PRESETS: ArchetypePreset[] = [
  {
    id: "swiss-editorial-specimen",
    title: "Swiss Editorial Specimen",
    subtitle: "0px precision geometry, hairline rules, strict left-aligned DIN/Swiss grids.",
    radius: "0px",
    density: "balanced",
    spatial: {
      base_unit_px: 8,
      radii: { none: "0px", card: "0px", button: "0px", table: "0px", note_callout: "0px" },
      borders: { hairline: "1px solid #D5DAE0", card_top_accent: "2.5px solid var(--brand-primary)" },
      grid_web: { columns: 12, max_width: "1220px", gutter: "24px", outer_margin: "32px" },
      grid_slide_16x9: { viewport: "1280x720", padding: "48px 64px 40px", max_bullets_per_slide: 4, max_words_per_headline: 12 },
      omitted_styles: [
        { style: "linear-gradient / radial-gradient backgrounds", reason: "Flat architectural surfaces preserve engineering clarity." },
        { style: "border-radius: 999px pill badges", reason: "Incompatible with razor-sharp 0px machined geometry." },
      ],
    },
  },
  {
    id: "editorial-warm",
    title: "Editorial Warm",
    subtitle: "Refined 8px cards, generous whitespace, warm paper hierarchy and tactile serif accents.",
    radius: "8px",
    density: "spacious",
    spatial: {
      base_unit_px: 8,
      radii: { sm: "6px", card: "12px", button: "8px", table: "8px", note_callout: "10px" },
      borders: { hairline: "1px solid rgba(32, 30, 29, 0.14)", card_top_accent: "2px solid var(--brand-accent)" },
      grid_web: { columns: 12, max_width: "1200px", gutter: "28px", outer_margin: "40px" },
      grid_slide_16x9: { viewport: "1280x720", padding: "56px 72px 48px", max_bullets_per_slide: 3, max_words_per_headline: 10 },
      omitted_styles: [
        { style: "neon glow / cyberpunk dark cards", reason: "Clashes with warm, human editorial composure." },
      ],
    },
  },
  {
    id: "minimal-technical",
    title: "Minimal Technical",
    subtitle: "4px structured frames, crisp modular data grids, tabular typography and clear contrast.",
    radius: "4px",
    density: "compact",
    spatial: {
      base_unit_px: 8,
      radii: { sm: "4px", card: "6px", button: "4px", table: "4px", note_callout: "4px" },
      borders: { hairline: "1px solid #CBD5E1", card_top_accent: "2px solid var(--brand-primary)" },
      grid_web: { columns: 12, max_width: "1280px", gutter: "20px", outer_margin: "24px" },
      grid_slide_16x9: { viewport: "1280x720", padding: "44px 56px 36px", max_bullets_per_slide: 5, max_words_per_headline: 12 },
      omitted_styles: [
        { style: "heavy multi-layer drop shadows", reason: "Prefer crisp 1px borders and clean surface elevation." },
      ],
    },
  },
  {
    id: "bold-modern",
    title: "Bold Modern",
    subtitle: "16px confident surfaces, assertive headlines, contemporary SaaS/consumer cadence.",
    radius: "16px",
    density: "spacious",
    spatial: {
      base_unit_px: 8,
      radii: { sm: "10px", card: "16px", button: "999px", table: "12px", note_callout: "14px" },
      borders: { hairline: "1px solid rgba(15, 23, 42, 0.12)", card_top_accent: "3px solid var(--brand-accent)" },
      grid_web: { columns: 12, max_width: "1280px", gutter: "24px", outer_margin: "32px" },
      grid_slide_16x9: { viewport: "1280x720", padding: "52px 64px 44px", max_bullets_per_slide: 4, max_words_per_headline: 9 },
      omitted_styles: [
        { style: "cramped legacy dense tables", reason: "Modern visual storytelling requires breathable focal cards." },
      ],
    },
  },
];

const DENSITIES = ["compact", "balanced", "spacious"] as const;
const RADII_OPTIONS = ["0px", "4px", "8px", "12px", "16px"] as const;

export function SpatialGrammarPanel({ brand, onSaveV2Patch, onAsk }: Props) {
  const lp = brand.visuals.layout_preferences;
  const [archetype, setArchetype] = useState(lp.style_archetype ?? "minimal-technical");
  const [density, setDensity] = useState(lp.density ?? "balanced");
  const [radius, setRadius] = useState(lp.border_radius ?? "8px");

  const [spatial, setSpatial] = useState<SpatialAndSurface>(() => structuredClone(brand.visuals.spatial_and_surface ?? {}));
  const [omitStyle, setOmitStyle] = useState("");
  const [omitReason, setOmitReason] = useState("");

  const [grammar, setGrammar] = useState<VisualGrammar>(() => structuredClone(brand.visuals.grammar ?? {}));
  const [materialInput, setMaterialInput] = useState("");
  const [doSubjInput, setDoSubjInput] = useState("");
  const [dontSubjInput, setDontSubjInput] = useState("");

  const [logoGuide, setLogoGuide] = useState<LogoGuidelines>(() =>
    structuredClone(brand.visuals.assets.logo_guidelines ?? {}),
  );
  const [misuseInput, setMisuseInput] = useState("");

  const [sonicMotion, setSonicMotion] = useState<SonicMotion>(() =>
    structuredClone(brand.visuals.sonic_motion ?? {}),
  );
  const [tropeInput, setTropeInput] = useState("");

  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);

  useEffect(() => {
    setArchetype(brand.visuals.layout_preferences.style_archetype ?? "minimal-technical");
    setDensity(brand.visuals.layout_preferences.density ?? "balanced");
    setRadius(brand.visuals.layout_preferences.border_radius ?? "8px");
    setSpatial(structuredClone(brand.visuals.spatial_and_surface ?? {}));
    setGrammar(structuredClone(brand.visuals.grammar ?? {}));
    setLogoGuide(structuredClone(brand.visuals.assets.logo_guidelines ?? {}));
    setSonicMotion(structuredClone(brand.visuals.sonic_motion ?? {}));
  }, [brand]);

  const showToast = (text: string, err = false) => {
    setToast({ text, err });
    window.setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 2800);
  };

  const persist = async (patch: BrandV2Patch, summary: string, label: string) => {
    setSaving(true);
    const saved = await onSaveV2Patch(patch, summary);
    setSaving(false);
    if (saved) showToast(label);
    else showToast("Could not save changes.", true);
  };

  const applyArchetypePreset = async (preset: ArchetypePreset) => {
    setArchetype(preset.id);
    setRadius(preset.radius);
    setDensity(preset.density);
    const nextSpatial: SpatialAndSurface = {
      ...spatial,
      ...preset.spatial,
      radii: preset.spatial.radii,
      borders: preset.spatial.borders,
      grid_web: preset.spatial.grid_web,
      grid_slide_16x9: preset.spatial.grid_slide_16x9,
      omitted_styles:
        (spatial.omitted_styles?.length ?? 0) > 0 ? spatial.omitted_styles : preset.spatial.omitted_styles,
    };
    setSpatial(nextSpatial);
    await persist(
      {
        visuals: {
          layout_preferences: {
            style_archetype: preset.id,
            border_radius: preset.radius,
            density: preset.density,
          },
          spatial_and_surface: nextSpatial,
        },
      },
      `applied "${preset.title}" spatial archetype (${preset.radius}, ${preset.density}).`,
      `Applied ${preset.title}`,
    );
  };

  const updateLayoutField = async (nextRadius: string, nextDensity: string) => {
    setRadius(nextRadius);
    setDensity(nextDensity);
    const nextSpatial: SpatialAndSurface = {
      ...spatial,
      radii: { ...(spatial.radii ?? {}), card: nextRadius, button: nextRadius },
    };
    setSpatial(nextSpatial);
    await persist(
      {
        visuals: {
          layout_preferences: {
            style_archetype: archetype,
            border_radius: nextRadius,
            density: nextDensity,
          },
          spatial_and_surface: nextSpatial,
        },
      },
      `updated layout density (${nextDensity}) & radius (${nextRadius}).`,
      "Updated layout geometry",
    );
  };

  const addOmittedStyle = async () => {
    if (!omitStyle.trim()) return;
    const nextList = [
      ...(spatial.omitted_styles ?? []),
      { style: omitStyle.trim(), reason: omitReason.trim() || "Conflicts with brand visual system." },
    ];
    const nextSpatial = { ...spatial, omitted_styles: nextList };
    setSpatial(nextSpatial);
    setOmitStyle("");
    setOmitReason("");
    await persist(
      { visuals: { spatial_and_surface: nextSpatial } },
      `added omitted style guardrail "${omitStyle.trim()}".`,
      "Saved omitted style",
    );
  };

  const removeOmittedStyle = async (idx: number) => {
    const nextList = (spatial.omitted_styles ?? []).filter((_, i) => i !== idx);
    const nextSpatial = { ...spatial, omitted_styles: nextList };
    setSpatial(nextSpatial);
    await persist(
      { visuals: { spatial_and_surface: nextSpatial } },
      "removed omitted style guardrail.",
      "Removed omitted style",
    );
  };

  // Live preview token derivation
  const c = brand.visuals.colors;
  const primary = isHex(c.primary) ? c.primary : "#0050D8";
  const accent = isHex(c.accent) ? c.accent : "#C67139";
  const bg = isHex(c.background) ? c.background : "#FFFFFF";
  const surface = isHex(c.surface) ? c.surface : "#F4F6F9";
  const textPrimary = isHex(c.text_primary) ? c.text_primary : "#1F2933";
  const textSecondary = isHex(c.text_secondary) ? c.text_secondary : "#5B6672";
  const primaryBtnFg = contrast(primary, "#FFFFFF") >= 4.5 ? "#FFFFFF" : textPrimary;
  const accentBtnFg = contrast(accent, textPrimary) >= contrast(accent, "#FFFFFF") ? textPrimary : "#FFFFFF";
  const headingFamily = brand.visuals.typography.heading_font
    ? fontStack(brand.visuals.typography.heading_font)
    : "var(--font-heading)";
  const bodyFamily = brand.visuals.typography.body_font
    ? fontStack(brand.visuals.typography.body_font)
    : "var(--font-body)";
  const monoFamily = brand.visuals.typography.mono_font
    ? `"${brand.visuals.typography.mono_font}", var(--font-mono)`
    : "var(--font-mono)";
  const liveRadius = radius || "0px";

  const photo = grammar.photography ?? {};
  const icons = grammar.iconography ?? {};
  const diagram = grammar.diagram ?? {};
  const sonic = sonicMotion.sonic ?? {};
  const motion = sonicMotion.motion ?? {};

  return (
    <div className="bb-stack">
      {toast && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <span className={`bb-toast ${toast.err ? "bb-toast-err" : ""}`}>
            <Check size={12} /> {toast.text}
          </span>
        </div>
      )}

      {/* 1. Style Archetype & Density Selector */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Grid size={15} />
              <span className="panel-title">Style Archetype &amp; Spatial Grid</span>
            </div>
            <div className="bb-section-sub">
              Selecting an archetype updates layout preferences and seeds spatial grid, border, and surface tokens.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              onAsk(
                `Review ${brand.identity.name}'s spatial_and_surface, visual grammar, logo_guidelines, and sonic_motion against our target audience (${brand.identity.target_audience ?? "infer"}) and refine any weak tokens in master_brand.json.`,
              )
            }
          >
            <Sparkles size={13} /> Refine with Copilot
          </button>
        </div>

        <div className="bb-archetype-grid">
          {ARCHETYPE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="plain bb-archetype-card"
              data-active={archetype === preset.id}
              disabled={saving}
              onClick={() => void applyArchetypePreset(preset)}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                <b style={{ fontSize: 13.5 }}>{preset.title}</b>
                <span className="tag tag-neutral mono">{preset.radius}</span>
              </div>
              <span className="muted" style={{ fontSize: 12, lineHeight: 1.4 }}>
                {preset.subtitle}
              </span>
            </button>
          ))}
        </div>

        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "center", paddingTop: 4 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="eyebrow">Density</span>
            <div className="seg" role="radiogroup" aria-label="Layout density">
              {DENSITIES.map((d) => (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  className="plain seg-opt"
                  aria-checked={density === d}
                  onClick={() => void updateLayoutField(radius, d)}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="eyebrow">Corner radius</span>
            <div className="chips">
              {RADII_OPTIONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  className="plain scope mono"
                  aria-pressed={radius === r}
                  onClick={() => void updateLayoutField(r, density)}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Omitted Styles */}
        <div className="bb-sub-block" style={{ marginTop: 4 }}>
          <span className="eyebrow">Omitted styles ({spatial.omitted_styles?.length ?? 0})</span>
          <div className="divided">
            {(spatial.omitted_styles ?? []).map((item, idx) => (
              <div className="rule-row" key={idx} style={{ alignItems: "center" }}>
                <div style={{ flex: 1 }}>
                  <b style={{ fontSize: 12.5 }}>{item.style}</b>
                  <span className="muted" style={{ fontSize: 12 }}> — {item.reason}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void removeOmittedStyle(idx)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
            <input
              className="input bb-input-rect"
              style={{ flex: "1 1 200px" }}
              value={omitStyle}
              placeholder="Forbidden CSS/style (e.g. glassmorphism, neon glow)…"
              onChange={(e) => setOmitStyle(e.target.value)}
            />
            <input
              className="input bb-input-rect"
              style={{ flex: "1.4 1 240px" }}
              value={omitReason}
              placeholder="Reason why it is omitted…"
              onChange={(e) => setOmitReason(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={saving || !omitStyle.trim()}
              onClick={() => void addOmittedStyle()}
            >
              <Plus size={13} /> Add
            </button>
          </div>
        </div>
      </section>

      {/* 2. Live Brand Component Token Preview */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Layers size={15} />
              <span className="panel-title">Live Brand Component Token Preview</span>
            </div>
            <div className="bb-section-sub">
              Rendered live using {brand.identity.name}&apos;s active colors, fonts, and <span className="mono">{liveRadius}</span> border radius.
            </div>
          </div>
          <span className="tag tag-neutral mono">{archetype}</span>
        </div>

        <div className="bb-preview-stage" style={{ background: bg, color: textPrimary, fontFamily: bodyFamily }}>
          {/* Row 1: Buttons & Callout */}
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <button
              type="button"
              style={{
                background: primary,
                color: primaryBtnFg,
                fontFamily: headingFamily,
                fontWeight: 700,
                fontSize: 13,
                border: "none",
                borderRadius: liveRadius,
                padding: "10px 18px",
                cursor: "default",
              }}
            >
              Primary Action
            </button>

            <button
              type="button"
              style={{
                background: accent,
                color: accentBtnFg,
                fontFamily: headingFamily,
                fontWeight: 700,
                fontSize: 13,
                border: "none",
                borderRadius: liveRadius,
                padding: "10px 18px",
                cursor: "default",
              }}
            >
              Accent Focal CTA
            </button>

            <div
              style={{
                flex: "1 1 220px",
                background: accent,
                color: accentBtnFg,
                borderRadius: liveRadius,
                padding: "9px 14px",
                fontSize: 12.5,
                fontWeight: 600,
              }}
            >
              Focal Notice: Ration accent to one priority callout per page or slide.
            </div>
          </div>

          {/* Row 2: Specimen Card & Technical Table */}
          <div className="grid-2" style={{ gap: 14 }}>
            <div
              style={{
                background: surface,
                border: `1px solid color-mix(in srgb, ${textPrimary} 16%, transparent)`,
                borderTop: `3px solid ${primary}`,
                borderRadius: liveRadius,
                padding: density === "compact" ? "12px 14px" : density === "spacious" ? "20px 22px" : "16px 18px",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <span
                style={{
                  fontFamily: headingFamily,
                  fontSize: 10.5,
                  letterSpacing: "0.1em",
                  textTransform: "uppercase",
                  color: textSecondary,
                  fontWeight: 700,
                }}
              >
                01 · Specimen Card
              </span>
              <div style={{ fontFamily: headingFamily, fontSize: 17, fontWeight: 700, color: primary }}>
                {brand.identity.name}
              </div>
              <p style={{ fontSize: 13, color: textPrimary, lineHeight: 1.45 }}>
                {brand.identity.tagline ?? "High-contrast specimen typography anchored to live master_brand.json tokens."}
              </p>
            </div>

            <div
              style={{
                border: `1px solid color-mix(in srgb, ${textPrimary} 16%, transparent)`,
                borderRadius: liveRadius,
                overflow: "hidden",
                background: bg,
              }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr auto auto",
                  gap: 10,
                  padding: "8px 12px",
                  background: primary,
                  color: primaryBtnFg,
                  fontFamily: headingFamily,
                  fontSize: 11.5,
                  fontWeight: 700,
                }}
              >
                <span>Specification</span>
                <span>Token</span>
                <span>Value</span>
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr auto auto",
                  gap: 10,
                  padding: "9px 12px",
                  borderBottom: `1px solid color-mix(in srgb, ${textPrimary} 12%, transparent)`,
                  fontSize: 12.5,
                }}
              >
                <span>Corner geometry</span>
                <span style={{ color: textSecondary, fontFamily: monoFamily }}>radius</span>
                <span style={{ fontFamily: monoFamily, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                  {liveRadius}
                </span>
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr auto auto",
                  gap: 10,
                  padding: "9px 12px",
                  fontSize: 12.5,
                }}
              >
                <span>Type hierarchy</span>
                <span style={{ color: textSecondary, fontFamily: monoFamily }}>h1 / body</span>
                <span style={{ fontFamily: monoFamily, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
                  {brand.visuals.typography.scale?.h1 ?? "32px"} / {brand.visuals.typography.scale?.body ?? "15px"}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Visual Grammar (Photography, Iconography, Diagrams) */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Camera size={15} />
              <span className="panel-title">Visual Grammar</span>
            </div>
            <div className="bb-section-sub">
              Photography direction, material cues, iconography stroke geometry, and diagram conventions.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-dark btn-sm"
            disabled={saving}
            onClick={() =>
              void persist({ visuals: { grammar } }, "updated visual grammar (photography, icons, diagrams).", "Saved visual grammar")
            }
          >
            {saving ? "Saving…" : "Save visual grammar"}
          </button>
        </div>

        <div className="bb-form-grid">
          <div className="field">
            <label>Photography lighting style</label>
            <input
              className="input bb-input-rect"
              value={photo.lighting_style ?? ""}
              placeholder="e.g. high-key-clinical-daylight"
              onChange={(e) => setGrammar({ ...grammar, photography: { ...photo, lighting_style: e.target.value } })}
            />
          </div>
          <div className="field">
            <label>Color temperature</label>
            <input
              className="input bb-input-rect"
              value={photo.color_temperature ?? ""}
              placeholder="e.g. neutral-5600k"
              onChange={(e) => setGrammar({ ...grammar, photography: { ...photo, color_temperature: e.target.value } })}
            />
          </div>
          <div className="field">
            <label>Iconography stroke weight</label>
            <input
              className="input bb-input-rect mono"
              value={icons.stroke_weight_px ?? ""}
              placeholder="e.g. 1.5px"
              onChange={(e) => setGrammar({ ...grammar, iconography: { ...icons, stroke_weight_px: e.target.value } })}
            />
          </div>
          <div className="field">
            <label>Iconography corner join</label>
            <select
              className="input bb-input-rect"
              value={icons.corner_join ?? "round"}
              onChange={(e) => setGrammar({ ...grammar, iconography: { ...icons, corner_join: e.target.value } })}
            >
              <option value="miter">Miter (sharp)</option>
              <option value="round">Round</option>
              <option value="bevel">Bevel</option>
            </select>
          </div>
          <div className="field">
            <label>Diagram archetype</label>
            <input
              className="input bb-input-rect"
              value={diagram.archetype ?? ""}
              placeholder="e.g. orthographic-cad-dimensioned"
              onChange={(e) => setGrammar({ ...grammar, diagram: { ...diagram, archetype: e.target.value } })}
            />
          </div>
          <div className="field">
            <label>Diagram connector style</label>
            <input
              className="input bb-input-rect"
              value={diagram.connector_style ?? ""}
              placeholder="e.g. orthogonal-90deg"
              onChange={(e) => setGrammar({ ...grammar, diagram: { ...diagram, connector_style: e.target.value } })}
            />
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <label>Surface materials ({photo.surface_materials?.length ?? 0})</label>
            <div className="list-input" style={{ background: "var(--color-neutral-200)", borderRadius: 12 }}>
              {(photo.surface_materials ?? []).map((m, i) => (
                <span className="pill" key={`${m}-${i}`}>
                  {m}
                  <button
                    type="button"
                    className="plain"
                    onClick={() =>
                      setGrammar({
                        ...grammar,
                        photography: {
                          ...photo,
                          surface_materials: (photo.surface_materials ?? []).filter((_, j) => j !== i),
                        },
                      })
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
              <input
                value={materialInput}
                placeholder="e.g. brushed alloy steel, uncoated linen paper…"
                onChange={(e) => setMaterialInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && materialInput.trim()) {
                    e.preventDefault();
                    setGrammar({
                      ...grammar,
                      photography: {
                        ...photo,
                        surface_materials: [...(photo.surface_materials ?? []), materialInput.trim()],
                      },
                    });
                    setMaterialInput("");
                  }
                }}
              />
            </div>
          </div>

          <div className="field">
            <label>Do subjects ({photo.do_subjects?.length ?? 0})</label>
            <div className="list-input" style={{ background: "var(--color-neutral-200)", borderRadius: 12 }}>
              {(photo.do_subjects ?? []).map((s, i) => (
                <span className="pill" key={`${s}-${i}`}>
                  {s}
                  <button
                    type="button"
                    className="plain"
                    onClick={() =>
                      setGrammar({
                        ...grammar,
                        photography: { ...photo, do_subjects: (photo.do_subjects ?? []).filter((_, j) => j !== i) },
                      })
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
              <input
                value={doSubjInput}
                placeholder="Approved photographic subjects…"
                onChange={(e) => setDoSubjInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && doSubjInput.trim()) {
                    e.preventDefault();
                    setGrammar({
                      ...grammar,
                      photography: { ...photo, do_subjects: [...(photo.do_subjects ?? []), doSubjInput.trim()] },
                    });
                    setDoSubjInput("");
                  }
                }}
              />
            </div>
          </div>
        </div>

        <div className="field">
          <label>Don&apos;t subjects ({photo.dont_subjects?.length ?? 0})</label>
          <div className="list-input" style={{ background: "var(--color-neutral-200)", borderRadius: 12 }}>
            {(photo.dont_subjects ?? []).map((s, i) => (
              <span className="pill bb-pill-banned" key={`${s}-${i}`}>
                <s>{s}</s>
                <button
                  type="button"
                  className="plain"
                  onClick={() =>
                    setGrammar({
                      ...grammar,
                      photography: { ...photo, dont_subjects: (photo.dont_subjects ?? []).filter((_, j) => j !== i) },
                    })
                  }
                >
                  ×
                </button>
              </span>
            ))}
            <input
              value={dontSubjInput}
              placeholder="e.g. generic shaking-hands stock photos, welding sparks, neon HUD…"
              onChange={(e) => setDontSubjInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && dontSubjInput.trim()) {
                  e.preventDefault();
                  setGrammar({
                    ...grammar,
                    photography: { ...photo, dont_subjects: [...(photo.dont_subjects ?? []), dontSubjInput.trim()] },
                  });
                  setDontSubjInput("");
                }
              }}
            />
          </div>
        </div>
      </section>

      {/* 4. Logo Guidelines & Sonic/Motion Grammar */}
      <section className="grid-2">
        <div className="panel">
          <div className="bb-section-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <ShieldCheck size={15} />
              <span className="panel-title">Logo Guidelines</span>
            </div>
            <button
              type="button"
              className="btn btn-dark btn-sm"
              disabled={saving}
              onClick={() =>
                void persist(
                  { visuals: { assets: { logo_guidelines: logoGuide } } },
                  "updated logo clearspace, min sizes & misuse guidelines.",
                  "Saved logo guidelines",
                )
              }
            >
              Save
            </button>
          </div>

          <div className="field">
            <label>Clearspace rule</label>
            <input
              className="input bb-input-rect"
              value={logoGuide.clearspace_rule ?? ""}
              placeholder="e.g. Maintain 1.0x mark height exclusion zone on all sides"
              onChange={(e) => setLogoGuide({ ...logoGuide, clearspace_rule: e.target.value })}
            />
          </div>

          <div className="bb-form-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
            <div className="field">
              <label>Min print width (mm)</label>
              <input
                type="number"
                className="input bb-input-rect mono"
                value={logoGuide.minimum_size_print_mm?.full_lockup_width ?? ""}
                placeholder="45"
                onChange={(e) =>
                  setLogoGuide({
                    ...logoGuide,
                    minimum_size_print_mm: {
                      ...(logoGuide.minimum_size_print_mm ?? {}),
                      full_lockup_width: Number(e.target.value) || 0,
                    },
                  })
                }
              />
            </div>
            <div className="field">
              <label>Min digital width (px)</label>
              <input
                type="number"
                className="input bb-input-rect mono"
                value={logoGuide.minimum_size_digital_px?.full_lockup_width ?? ""}
                placeholder="160"
                onChange={(e) =>
                  setLogoGuide({
                    ...logoGuide,
                    minimum_size_digital_px: {
                      ...(logoGuide.minimum_size_digital_px ?? {}),
                      full_lockup_width: Number(e.target.value) || 0,
                    },
                  })
                }
              />
            </div>
          </div>

          <div className="field">
            <label>Misuse rules ({logoGuide.misuse_rules?.length ?? 0})</label>
            <div className="divided" style={{ marginBottom: 6 }}>
              {(logoGuide.misuse_rules ?? []).map((r, i) => (
                <div className="rule-row" key={i} style={{ alignItems: "center", padding: "6px 0" }}>
                  <span style={{ flex: 1, fontSize: 12.5 }}>{r}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      setLogoGuide({
                        ...logoGuide,
                        misuse_rules: (logoGuide.misuse_rules ?? []).filter((_, j) => j !== i),
                      })
                    }
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="input bb-input-rect"
                value={misuseInput}
                placeholder="e.g. Never apply drop shadows or stretch the mark…"
                onChange={(e) => setMisuseInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && misuseInput.trim()) {
                    e.preventDefault();
                    setLogoGuide({
                      ...logoGuide,
                      misuse_rules: [...(logoGuide.misuse_rules ?? []), misuseInput.trim()],
                    });
                    setMisuseInput("");
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!misuseInput.trim()}
                onClick={() => {
                  if (!misuseInput.trim()) return;
                  setLogoGuide({
                    ...logoGuide,
                    misuse_rules: [...(logoGuide.misuse_rules ?? []), misuseInput.trim()],
                  });
                  setMisuseInput("");
                }}
              >
                Add
              </button>
            </div>
          </div>
        </div>

        <div className="panel">
          <div className="bb-section-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Volume2 size={15} />
              <span className="panel-title">Sonic &amp; Motion Grammar</span>
            </div>
            <button
              type="button"
              className="btn btn-dark btn-sm"
              disabled={saving}
              onClick={() =>
                void persist(
                  { visuals: { sonic_motion: sonicMotion } },
                  "updated sonic persona & motion easing grammar.",
                  "Saved sonic & motion grammar",
                )
              }
            >
              Save
            </button>
          </div>

          <div className="bb-form-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
            <div className="field">
              <label>Voice persona</label>
              <input
                className="input bb-input-rect"
                value={sonic.voice_persona ?? ""}
                placeholder="e.g. Charon / Kore"
                onChange={(e) => setSonicMotion({ ...sonicMotion, sonic: { ...sonic, voice_persona: e.target.value } })}
              />
            </div>
            <div className="field">
              <label>Speaking pace (WPM)</label>
              <input
                type="number"
                className="input bb-input-rect mono"
                value={sonic.speaking_wpm ?? ""}
                placeholder="138"
                onChange={(e) =>
                  setSonicMotion({
                    ...sonicMotion,
                    sonic: { ...sonic, speaking_wpm: e.target.value ? Number(e.target.value) : undefined },
                  })
                }
              />
            </div>
          </div>

          <div className="field">
            <label>CSS easing curve</label>
            <input
              className="input bb-input-rect mono"
              value={motion.easing_curve_css ?? ""}
              placeholder="cubic-bezier(0.22, 1, 0.36, 1)"
              onChange={(e) => setSonicMotion({ ...sonicMotion, motion: { ...motion, easing_curve_css: e.target.value } })}
            />
          </div>

          <div className="field">
            <label>Banned motion tropes ({motion.banned_motion_tropes?.length ?? 0})</label>
            <div className="list-input" style={{ background: "var(--color-neutral-200)", borderRadius: 12 }}>
              {(motion.banned_motion_tropes ?? []).map((t, i) => (
                <span className="pill bb-pill-banned" key={`${t}-${i}`}>
                  <s>{t}</s>
                  <button
                    type="button"
                    className="plain"
                    onClick={() =>
                      setSonicMotion({
                        ...sonicMotion,
                        motion: {
                          ...motion,
                          banned_motion_tropes: (motion.banned_motion_tropes ?? []).filter((_, j) => j !== i),
                        },
                      })
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
              <input
                value={tropeInput}
                placeholder="e.g. elastic-spring-bounce, handheld-shake…"
                onChange={(e) => setTropeInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && tropeInput.trim()) {
                    e.preventDefault();
                    setSonicMotion({
                      ...sonicMotion,
                      motion: {
                        ...motion,
                        banned_motion_tropes: [...(motion.banned_motion_tropes ?? []), tropeInput.trim()],
                      },
                    });
                    setTropeInput("");
                  }
                }}
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
