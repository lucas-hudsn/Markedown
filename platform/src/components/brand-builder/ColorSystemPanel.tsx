"use client";

import { Check, Copy, Eye, Moon, Palette, Plus, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { contrast, isHex, paletteName, ROLES, tagFor, type Pending } from "@/lib/brand";
import type {
  AccessibleColorPairing,
  BrandV2Patch,
  ColorSwatchSpec,
  ExtendedColorSystem,
  MasterBrand,
} from "@/lib/types";
import type { OpenEditor } from "../Dashboard";

type SaveV2Patch = (v2Patch: BrandV2Patch, summary?: string, actor?: string) => Promise<MasterBrand | null>;

interface Props {
  brand: MasterBrand;
  view: MasterBrand;
  pending: Pending;
  onEdit: OpenEditor;
  onSaveV2Patch: SaveV2Patch;
  onAsk: (q: string) => void;
}

function wcagRating(ratio: number): "AAA" | "AA" | "AA-Large" | "FAIL" {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3) return "AA-Large";
  return "FAIL";
}

function ratingClass(rating: string): string {
  if (rating === "AAA" || rating === "AA") return "tag tag-accent-2";
  if (rating === "AA-Large") return "tag tag-neutral";
  return "tag tag-accent";
}

function mixHex(hexA: string, hexB: string, weightB: number): string {
  const a = [1, 3, 5].map((i) => parseInt(hexA.slice(i, i + 2), 16));
  const b = [1, 3, 5].map((i) => parseInt(hexB.slice(i, i + 2), 16));
  const out = a.map((v, i) => Math.max(0, Math.min(255, Math.round(v * (1 - weightB) + b[i] * weightB))));
  return `#${out.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

function generateScaleFromHex(baseHex: string): Record<string, string> {
  return {
    "50": mixHex(baseHex, "#FFFFFF", 0.91),
    "100": mixHex(baseHex, "#FFFFFF", 0.8),
    "200": mixHex(baseHex, "#FFFFFF", 0.62),
    "300": mixHex(baseHex, "#FFFFFF", 0.42),
    "400": mixHex(baseHex, "#FFFFFF", 0.2),
    "500": baseHex.toUpperCase(),
    "600": mixHex(baseHex, "#0B1015", 0.16),
    "700": mixHex(baseHex, "#0B1015", 0.34),
    "800": mixHex(baseHex, "#0B1015", 0.52),
    "900": mixHex(baseHex, "#0B1015", 0.7),
    "950": mixHex(baseHex, "#0B1015", 0.84),
  };
}

function buildFallbackPairings(view: MasterBrand): AccessibleColorPairing[] {
  const c = view.visuals.colors;
  const candidates: Array<{ name: string; fgToken: string; fg: string | null; bgToken: string; bg: string | null; usage: string }> = [
    { name: "Primary text on background", fgToken: "color.text_primary", fg: c.text_primary, bgToken: "color.background", bg: c.background, usage: "Running body copy, paragraphs, and table cells" },
    { name: "Primary text on surface", fgToken: "color.text_primary", fg: c.text_primary, bgToken: "color.surface", bg: c.surface, usage: "Elevated cards, callouts, and spec tables" },
    { name: "Muted text on background", fgToken: "color.text_secondary", fg: c.text_secondary, bgToken: "color.background", bg: c.background, usage: "Captions, metadata, footers, and labels" },
    { name: "Primary on background", fgToken: "color.primary", fg: c.primary, bgToken: "color.background", bg: c.background, usage: "Headings, KPIs, links, and active indicators" },
    { name: "Background text on primary", fgToken: "color.background", fg: c.background, bgToken: "color.primary", bg: c.primary, usage: "Primary buttons, table headers, dark cover slides" },
    { name: "Primary text on accent", fgToken: "color.text_primary", fg: c.text_primary, bgToken: "color.accent", bg: c.accent, usage: "Focal callout notes and high-salience CTA buttons" },
    { name: "Accent on background", fgToken: "color.accent", fg: c.accent, bgToken: "color.background", bg: c.background, usage: "Decorative highlights — verify contrast before using for text" },
  ];

  return candidates
    .filter((item): item is { name: string; fgToken: string; fg: string; bgToken: string; bg: string; usage: string } =>
      isHex(item.fg) && isHex(item.bg),
    )
    .map((item) => {
      const ratio = contrast(item.fg, item.bg);
      return {
        pair_name: item.name,
        foreground_token: item.fgToken,
        foreground_hex: item.fg,
        background_token: item.bgToken,
        background_hex: item.bg,
        contrast_ratio: Number(ratio.toFixed(2)),
        wcag_rating: wcagRating(ratio),
        approved_usage: item.usage,
      };
    });
}

export function ColorSystemPanel({ brand, view, pending, onEdit, onSaveV2Patch, onAsk }: Props) {
  const cs: ExtendedColorSystem = view.visuals.color_system ?? {};
  const [rationingRules, setRationingRules] = useState<string[]>(() => cs.color_rationing_rules ?? []);
  const [newRule, setNewRule] = useState("");
  const [dataViz, setDataViz] = useState<string[]>(() => cs.data_visualization_palette ?? []);
  const [newVizHex, setNewVizHex] = useState("#0050D8");
  const [copiedHex, setCopiedHex] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);

  useEffect(() => {
    const nextCs = view.visuals.color_system ?? {};
    setRationingRules(nextCs.color_rationing_rules ?? []);
    setDataViz(nextCs.data_visualization_palette ?? []);
  }, [view]);

  const showToast = (text: string, err = false) => {
    setToast({ text, err });
    window.setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 2600);
  };

  const copyHex = (hex: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(hex).catch(() => {});
    }
    setCopiedHex(hex);
    window.setTimeout(() => setCopiedHex((cur) => (cur === hex ? null : cur)), 1400);
  };

  const persistColorSystem = async (patch: Partial<ExtendedColorSystem>, summary: string, label: string) => {
    setSaving(true);
    const saved = await onSaveV2Patch({ visuals: { color_system: patch } }, summary);
    setSaving(false);
    if (saved) showToast(label);
    else showToast("Could not save color system update.", true);
  };

  const seedTonalScales = async () => {
    const c = view.visuals.colors;
    const primary = isHex(c.primary) ? c.primary : "#0050D8";
    const accent = isHex(c.accent) ? c.accent : "#C67139";
    const neutral = isHex(c.text_secondary) ? c.text_secondary : "#5B6672";
    const tonal_scales: Record<string, Record<string, string>> = {
      primary: generateScaleFromHex(primary),
      accent: generateScaleFromHex(accent),
      neutral: generateScaleFromHex(neutral),
    };
    const dark_mode_tokens: Record<string, string> = cs.dark_mode_tokens ?? {
      background: "#131A21",
      surface: "#1F2933",
      surface_elevated: "#313B46",
      border: "#434E59",
      text_primary: "#FFFFFF",
      text_secondary: "#B5BEC8",
      primary_on_dark: mixHex(primary, "#FFFFFF", 0.38),
      accent_on_dark: accent,
    };
    await persistColorSystem(
      { tonal_scales, dark_mode_tokens },
      "generated 50–950 tonal scales and dark mode color tokens.",
      "Generated 50–950 tonal scales",
    );
  };

  const seedSwatchesFromCore = async () => {
    const swatches: ColorSwatchSpec[] = ROLES.filter(([k]) => isHex(view.visuals.colors[k])).map(([k, label]) => {
      const hex = view.visuals.colors[k] as string;
      return {
        token_path: `color.${k}`,
        name: paletteName(view, hex) ?? label,
        hex: hex.toUpperCase(),
        role: k,
        usage_ratio_target: k === "background" ? "70%" : k === "accent" ? "≤ 2%" : k === "primary" ? "8%" : "10%",
        allowed_contexts: [],
        forbidden_contexts: [],
        provenance: "derived",
      };
    });
    if (swatches.length === 0) return;
    await persistColorSystem(
      { swatches },
      `seeded ${swatches.length} color swatch specs from core roles.`,
      `Seeded ${swatches.length} swatch specs`,
    );
  };

  const addRationingRule = async () => {
    const v = newRule.trim();
    if (!v) return;
    const next = [...rationingRules, v];
    setRationingRules(next);
    setNewRule("");
    await persistColorSystem(
      { color_rationing_rules: next },
      `added color rationing rule (${next.length} total).`,
      "Added color rationing rule",
    );
  };

  const removeRationingRule = async (idx: number) => {
    const next = rationingRules.filter((_, i) => i !== idx);
    setRationingRules(next);
    await persistColorSystem(
      { color_rationing_rules: next },
      `removed color rationing rule (${next.length} remaining).`,
      "Removed color rationing rule",
    );
  };

  const addVizColor = async () => {
    const hex = newVizHex.trim().toUpperCase();
    if (!isHex(hex) || dataViz.includes(hex)) return;
    const next = [...dataViz, hex];
    setDataViz(next);
    await persistColorSystem(
      { data_visualization_palette: next },
      `updated data visualization palette (${next.length} colors).`,
      "Updated data viz palette",
    );
  };

  const removeVizColor = async (idx: number) => {
    const next = dataViz.filter((_, i) => i !== idx);
    setDataViz(next);
    await persistColorSystem(
      { data_visualization_palette: next },
      `updated data visualization palette (${next.length} colors).`,
      "Removed data viz color",
    );
  };

  const pairings = useMemo<AccessibleColorPairing[]>(() => {
    const explicit = cs.approved_pairings ?? [];
    if (explicit.length > 0) {
      return explicit.map((pair) => {
        const liveRatio =
          isHex(pair.foreground_hex) && isHex(pair.background_hex)
            ? Number(contrast(pair.foreground_hex, pair.background_hex).toFixed(2))
            : pair.contrast_ratio;
        return {
          ...pair,
          contrast_ratio: liveRatio,
          wcag_rating: wcagRating(liveRatio),
        };
      });
    }
    return buildFallbackPairings(view);
  }, [cs.approved_pairings, view]);

  const tonalEntries = Object.entries(cs.tonal_scales ?? {});
  const darkEntries = Object.entries(cs.dark_mode_tokens ?? {});
  const swatches = cs.swatches ?? [];
  const tag = (p: string) => tagFor(brand, pending, p);

  return (
    <div className="bb-stack">
      {(toast || copiedHex) && (
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          {copiedHex && (
            <span className="bb-toast">
              <Copy size={11} /> Copied {copiedHex}
            </span>
          )}
          {toast && (
            <span className={`bb-toast ${toast.err ? "bb-toast-err" : ""}`}>
              <Check size={12} /> {toast.text}
            </span>
          )}
        </div>
      )}

      {/* 1. Core Semantic Swatches (preserving inline FieldEditor access) */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Palette size={15} />
              <span className="panel-title">Core Semantic Color Roles</span>
            </div>
            <div className="bb-section-sub">
              Click any role to open the contrast-checked color editor. Changes feed decks, documents, and web tokens.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              onAsk(
                `Audit ${brand.identity.name}'s color system, fill in missing print specs (CMYK, Pantone, RAL), OKLCH 50–950 tonal scales, WCAG 2.2 approved pairings, and rationing rules in visuals.color_system.`,
              )
            }
          >
            <Sparkles size={13} /> Enrich with Copilot
          </button>
        </div>

        <div className="role-grid">
          {ROLES.map(([k, label]) => {
            const p = `visuals.colors.${k}`;
            const hex = view.visuals.colors[k];
            const [cls, tagLabel] = tag(p);
            return (
              <button type="button" className="plain role" key={k} onClick={() => onEdit(p)}>
                <div className="role-swatch" data-empty={!hex} style={{ background: hex ?? "transparent" }}>
                  {hex ? "" : "Add"}
                </div>
                <div className="role-name">
                  <b>{label}</b>
                  <span className={`${cls} tag-sm`}>{tagLabel}</span>
                </div>
                <div className="role-meta">
                  <span className="mono">{hex ?? "—"}</span> · {paletteName(view, hex) ?? (hex ? "Custom" : "Not found")}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. OKLCH 50–950 Tonal Scales */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <span className="panel-title">OKLCH 50–950 Tonal Scales</span>
            <div className="bb-section-sub">Click any tonal stop to copy its exact hex value.</div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={saving}
            onClick={() => void seedTonalScales()}
          >
            {tonalEntries.length > 0 ? "Regenerate scales" : "Generate 50–950 scales"}
          </button>
        </div>

        {tonalEntries.length > 0 ? (
          <div className="bb-stack" style={{ gap: 14 }}>
            {tonalEntries.map(([scaleName, stops]) => {
              const sortedStops = Object.entries(stops).sort(([a], [b]) => Number(a) - Number(b));
              return (
                <div className="bb-tonal-row" key={scaleName}>
                  <div className="eyebrow">{scaleName} scale</div>
                  <div className="bb-tonal-strip">
                    {sortedStops.map(([step, hex]) => {
                      const fg = isHex(hex) && contrast(hex, "#FFFFFF") < 4.2 ? "#1F2933" : "#FFFFFF";
                      return (
                        <button
                          key={step}
                          type="button"
                          className="plain bb-tonal-stop"
                          style={{ background: hex, color: fg }}
                          title={`Click to copy ${scaleName}.${step} (${hex})`}
                          onClick={() => copyHex(hex)}
                        >
                          <span style={{ fontSize: 10.5, fontWeight: 700, opacity: 0.9 }}>{step}</span>
                          <span className="mono" style={{ fontSize: 10, opacity: 0.85 }}>
                            {hex.toUpperCase()}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="bb-empty">
            <span>No 50–950 tonal scales defined yet. Generate smooth primary, accent, and neutral ramps in one click.</span>
            <button type="button" className="btn btn-dark btn-sm" disabled={saving} onClick={() => void seedTonalScales()}>
              Generate tonal scales
            </button>
          </div>
        )}
      </section>

      {/* 3. Print & Industrial Specs (CMYK / Pantone / RAL) */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <span className="panel-title">Print &amp; Industrial Color Specs</span>
            <div className="bb-section-sub">
              CMYK, Pantone, RAL, OKLCH coordinates, target surface ratios, and allowed vs. forbidden contexts.
            </div>
          </div>
          {swatches.length === 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={saving}
              onClick={() => void seedSwatchesFromCore()}
            >
              Seed from core colors
            </button>
          )}
        </div>

        {swatches.length > 0 ? (
          <div className="bb-cards-grid">
            {swatches.map((sw, idx) => {
              const barFg = isHex(sw.hex) && contrast(sw.hex, "#FFFFFF") < 4.2 ? "#1F2933" : "#FFFFFF";
              return (
                <div className="bb-swatch-spec-card" key={`${sw.token_path}-${idx}`}>
                  <button
                    type="button"
                    className="plain bb-swatch-spec-bar"
                    style={{ background: sw.hex, color: barFg }}
                    title="Click to copy hex"
                    onClick={() => copyHex(sw.hex)}
                  >
                    <b style={{ fontSize: 13 }}>{sw.name}</b>
                    <span className="mono" style={{ fontSize: 11.5, display: "inline-flex", alignItems: "center", gap: 4 }}>
                      {sw.hex.toUpperCase()} <Copy size={10} />
                    </span>
                  </button>

                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <span className="tag tag-neutral mono">{sw.token_path}</span>
                    {sw.usage_ratio_target && <span className="tag tag-accent-2">Ratio: {sw.usage_ratio_target}</span>}
                    {sw.cmyk && <span className="tag tag-neutral mono">CMYK {sw.cmyk}</span>}
                    {sw.pantone && <span className="tag tag-neutral">{sw.pantone}</span>}
                    {sw.ral && <span className="tag tag-neutral">{sw.ral}</span>}
                  </div>

                  {sw.oklch && (
                    <div className="mono faint" style={{ fontSize: 11 }}>
                      {sw.oklch}
                    </div>
                  )}

                  {(sw.allowed_contexts?.length ?? 0) > 0 && (
                    <div className="bb-sub-block">
                      <span className="eyebrow" style={{ color: "var(--color-accent-2-700)" }}>
                        Allowed contexts
                      </span>
                      <ul className="bb-bullet-list">
                        {(sw.allowed_contexts ?? []).slice(0, 3).map((ctx, i) => (
                          <li key={i}>{ctx}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {(sw.forbidden_contexts?.length ?? 0) > 0 && (
                    <div className="bb-sub-block">
                      <span className="eyebrow" style={{ color: "var(--color-accent-800)" }}>
                        Forbidden contexts
                      </span>
                      <ul className="bb-bullet-list">
                        {(sw.forbidden_contexts ?? []).slice(0, 3).map((ctx, i) => (
                          <li key={i}>{ctx}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="bb-empty">
            <span>No detailed swatch specs yet. Seed from core roles or ask Copilot to calculate CMYK, Pantone, and RAL values.</span>
          </div>
        )}
      </section>

      {/* 4. WCAG 2.2 Approved Pairings Matrix */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Eye size={15} />
              <span className="panel-title">WCAG 2.2 Approved Pairings Matrix</span>
              <span className="tag tag-neutral">{pairings.length} pairs</span>
            </div>
            <div className="bb-section-sub">
              Live contrast ratios computed directly from active hex tokens (AA ≥ 4.5:1, AAA ≥ 7.0:1).
            </div>
          </div>
        </div>

        <div className="divided">
          {pairings.map((pair, idx) => (
            <div className="bb-wcag-row" key={`${pair.pair_name}-${idx}`}>
              <div
                className="bb-wcag-chip"
                style={{ background: pair.background_hex, color: pair.foreground_hex }}
                title={`${pair.foreground_hex} on ${pair.background_hex}`}
              >
                Aa
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 700 }}>{pair.pair_name}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  <span className="mono">{pair.foreground_hex}</span> on <span className="mono">{pair.background_hex}</span>
                  {pair.approved_usage ? ` · ${pair.approved_usage}` : ""}
                </div>
              </div>
              <span className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                {pair.contrast_ratio.toFixed(2)}:1
              </span>
              <span className={ratingClass(pair.wcag_rating)}>{pair.wcag_rating}</span>
            </div>
          ))}
        </div>
      </section>

      {/* 5. Dark Mode Tokens + Data Visualization Palette */}
      <section className="grid-2">
        <div className="panel">
          <div className="bb-section-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Moon size={15} />
              <span className="panel-title">Dark Mode Tokens</span>
            </div>
            <span className="muted" style={{ fontSize: 12 }}>Click token to copy</span>
          </div>

          {darkEntries.length > 0 ? (
            <div
              className="bb-dark-stage"
              style={{
                background: cs.dark_mode_tokens?.background || "#131A21",
                color: cs.dark_mode_tokens?.text_primary || "#FFFFFF",
              }}
            >
              {darkEntries.map(([name, hex]) => (
                <button
                  key={name}
                  type="button"
                  className="plain"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 10px",
                    borderRadius: 10,
                    background: "rgba(255,255,255,0.06)",
                    border: "1px solid rgba(255,255,255,0.12)",
                    color: "#FFFFFF",
                  }}
                  onClick={() => copyHex(hex)}
                >
                  <span
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 6,
                      background: hex,
                      border: "1px solid rgba(255,255,255,0.25)",
                      flex: "none",
                    }}
                  />
                  <span style={{ display: "flex", flexDirection: "column", minWidth: 0, textAlign: "left" }}>
                    <span className="ellipsis" style={{ fontSize: 11.5, fontWeight: 600 }}>
                      {name.replace(/_/g, " ")}
                    </span>
                    <span className="mono" style={{ fontSize: 10.5, opacity: 0.78 }}>
                      {hex}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="bb-empty">
              <span>No dark mode surface tokens configured yet. Generate tonal scales above to seed defaults.</span>
            </div>
          )}
        </div>

        <div className="panel">
          <div className="bb-section-head">
            <span className="panel-title">Data Visualization Palette</span>
            <span className="tag tag-neutral">{dataViz.length} series</span>
          </div>
          <div className="bb-section-sub">Ordered chart series colors for financial tables, KPIs, and decks.</div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {dataViz.map((hex, idx) => (
              <div
                key={`${hex}-${idx}`}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "5px 8px 5px 6px",
                  borderRadius: 999,
                  border: "1px solid var(--color-divider)",
                  background: "var(--color-neutral-200)",
                }}
              >
                <button
                  type="button"
                  className="plain"
                  title="Copy hex"
                  onClick={() => copyHex(hex)}
                  style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                >
                  <span
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: "50%",
                      background: hex,
                      border: "1px solid var(--color-divider)",
                    }}
                  />
                  <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                    {hex}
                  </span>
                </button>
                <button
                  type="button"
                  className="plain muted"
                  aria-label={`Remove ${hex}`}
                  onClick={() => void removeVizColor(idx)}
                  style={{ fontSize: 14, lineHeight: 1 }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: "auto" }}>
            <input
              type="color"
              value={isHex(newVizHex) ? newVizHex : "#0050D8"}
              onChange={(e) => setNewVizHex(e.target.value.toUpperCase())}
              style={{ width: 36, height: 34, border: "1px solid var(--color-divider)", borderRadius: 8, padding: 2, background: "transparent", cursor: "pointer" }}
            />
            <input
              className="input bb-input-rect mono"
              value={newVizHex}
              onChange={(e) => setNewVizHex(e.target.value.toUpperCase())}
              placeholder="#0050D8"
            />
            <button
              type="button"
              className="btn btn-dark btn-sm"
              disabled={saving || !isHex(newVizHex)}
              onClick={() => void addVizColor()}
            >
              <Plus size={13} /> Add
            </button>
          </div>
        </div>
      </section>

      {/* 6. Editable Color Rationing Rules */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <span className="panel-title">Color Rationing Rules</span>
            <div className="bb-section-sub">
              Strict surface area ratios and accent discipline enforced by DESIGN.md and the Vision Critic.
            </div>
          </div>
          <span className="tag tag-accent-2">{rationingRules.length} active</span>
        </div>

        <div className="divided">
          {rationingRules.map((rule, idx) => (
            <div className="rule-row" key={idx} style={{ alignItems: "center" }}>
              <span className="rule-kind">Color</span>
              <span style={{ flex: 1 }}>{rule}</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label="Remove color rule"
                disabled={saving}
                onClick={() => void removeRationingRule(idx)}
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
          {rationingRules.length === 0 && (
            <div className="muted" style={{ fontSize: 13, padding: "8px 0", borderTop: 0 }}>
              No color rationing rules yet (e.g., &quot;Reserve accent for at most one focal element per slide&quot;).
            </div>
          )}
        </div>

        <div style={{ display: "flex", gap: 8 }}>
          <input
            className="input bb-input-rect"
            value={newRule}
            placeholder="Add color rationing rule and press Enter…"
            onChange={(e) => setNewRule(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void addRationingRule();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-dark btn-sm"
            disabled={saving || !newRule.trim()}
            onClick={() => void addRationingRule()}
          >
            <Plus size={13} /> Add rule
          </button>
        </div>
      </section>
    </div>
  );
}
