import {
  Bookmark,
  Check,
  ChevronRight,
  Download,
  Eye,
  Fingerprint,
  Globe,
  Hash,
  PenLine,
  Plus,
  RefreshCw,
  Sparkle,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { fieldType, fmt, fontStack, get, LABEL, labelFor, paletteName, ROLES, tagFor, type Health, type Pending } from "@/lib/brand";
import type { BrandV2Patch, MasterBrand } from "@/lib/types";
import { BrandAdvisorPanel } from "./brand-builder/BrandAdvisorPanel";
import { BrandBundleModal, type BrandBundleTab } from "./brand-builder/BrandBundleModal";
import { ColorSystemPanel } from "./brand-builder/ColorSystemPanel";
import { CompanyLegalPanel } from "./brand-builder/CompanyLegalPanel";
import { ReadinessPillarsBar, type BrandKitTabId } from "./brand-builder/ReadinessPillarsBar";
import { SpatialGrammarPanel } from "./brand-builder/SpatialGrammarPanel";
import { StrategyMarketPanel } from "./brand-builder/StrategyMarketPanel";
import { VoiceLocalePanel } from "./brand-builder/VoiceLocalePanel";
import type { OpenEditor } from "./Dashboard";
import { Th } from "./ArtifactsTable";
import { HealthBar } from "./HealthBar";
import { docIcon } from "./docIcon";
import { Icon } from "./Icon";
import { SyncLine } from "./Overview";
import { SourceViewer } from "./SourceViewer";

type SaveV2Patch = (v2Patch: BrandV2Patch, summary?: string, actor?: string) => Promise<MasterBrand | null>;
type RuleScopeKey = "presentation_rules" | "visual_edit_rules" | "document_rules" | "copywriting_rules";

interface Props {
  /** Published brand (field status comes from here). */
  brand: MasterBrand;
  /** Brand with unpublished drafts applied (values come from here). */
  view: MasterBrand;
  pending: Pending;
  health: Health;
  onEdit: OpenEditor;
  onStageEdit: (path: string, label: string, value: string | string[]) => void;
  onSaveV2Patch: SaveV2Patch;
  onOpenJson: () => void;
  onAsk: (q: string) => void;
  /** Path the side editor is open for; its tile is marked so panel and source read as one. */
  editingPath?: string | null;
}

const IDENTITY = ["identity.tagline", "identity.mission", "onboarding.vision", "identity.target_audience", "identity.tone_of_voice", "identity.keywords"];
const LAYOUT = [
  "visuals.layout_preferences.border_radius",
  "visuals.layout_preferences.style_archetype",
  "visuals.layout_preferences.density",
];
const LAYOUT_PRESETS: Record<string, string[]> = {
  "visuals.layout_preferences.border_radius": ["0px", "6px", "8px", "12px", "16px"],
  "visuals.layout_preferences.style_archetype": ["swiss-editorial-specimen", "editorial-warm", "minimal-technical", "bold-modern"],
  "visuals.layout_preferences.density": ["compact", "balanced", "spacious"],
};
const FONTS = ["visuals.typography.heading_font", "visuals.typography.body_font", "visuals.typography.mono_font"];

const VALID_TABS: BrandKitTabId[] = [
  "core",
  "strategy",
  "voice",
  "company",
  "colors",
  "spatial",
  "advisor",
  "rules",
];

const RULE_SCOPES: Array<{ key: RuleScopeKey; label: string; badge: string; placeholder: string }> = [
  {
    key: "presentation_rules",
    label: "Presentation & Slides",
    badge: "Slides",
    placeholder: "e.g. Ration accent color to at most one focal element per slide…",
  },
  {
    key: "visual_edit_rules",
    label: "Visual & Image AI",
    badge: "Visuals",
    placeholder: "e.g. Use high-key 5600K studio daylight on matte light surfaces…",
  },
  {
    key: "document_rules",
    label: "Documents & Print",
    badge: "Docs",
    placeholder: "e.g. Format A4 commercial offers to DIN 5008 Form B with full legal footer…",
  },
  {
    key: "copywriting_rules",
    label: "Copywriting & Voice",
    badge: "Copy",
    placeholder: "e.g. Replace hype superlatives with verifiable tolerances and lead times…",
  },
];

export function BrandKit({ brand, view, pending, health, onEdit, onStageEdit, onSaveV2Patch, onOpenJson, onAsk, editingPath }: Props) {
  const [activeTab, setActiveTab] = useState<BrandKitTabId>("core");
  const [inlinePath, setInlinePath] = useState<string | null>(null);
  const [inlineVal, setInlineVal] = useState<string | string[]>("");
  const [inlineInput, setInlineInput] = useState("");
  const [previewSourceIdx, setPreviewSourceIdx] = useState<number | null>(null);
  const [bundleModalTab, setBundleModalTab] = useState<BrandBundleTab | null>(null);
  const [bundleToast, setBundleToast] = useState<string | null>(null);

  // Rules (4 Scopes) tab state
  const [ruleDrafts, setRuleDrafts] = useState<Record<RuleScopeKey, string>>({
    presentation_rules: "",
    visual_edit_rules: "",
    document_rules: "",
    copywriting_rules: "",
  });
  const [avoidColorDraft, setAvoidColorDraft] = useState("");
  const [avoidFontDraft, setAvoidFontDraft] = useState("");
  const [ruleSaving, setRuleSaving] = useState(false);
  const [ruleToast, setRuleToast] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const param = new URLSearchParams(window.location.search).get("tab");
    if (param && (VALID_TABS as string[]).includes(param)) {
      setActiveTab(param as BrandKitTabId);
    }
  }, []);

  const selectTab = (tab: BrandKitTabId) => {
    setActiveTab(tab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (tab === "core") url.searchParams.delete("tab");
      else url.searchParams.set("tab", tab);
      window.history.replaceState({}, "", url.toString());
    }
  };

  const ob = view.onboarding;
  const tag = (p: string) => tagFor(brand, pending, p);
  const lp = view.learned_preferences;
  const withExample = ob.document_plan.filter((d) => d.has_example).length;
  const sampleHeading = brand.identity.tagline ?? `${brand.identity.name} in one line`;

  const totalRulesCount =
    lp.presentation_rules.length +
    lp.visual_edit_rules.length +
    (lp.document_rules?.length ?? 0) +
    (lp.copywriting_rules?.length ?? 0);

  const strategyCount =
    (view.identity.personas?.length ?? 0) +
    (view.identity.messaging_pillars?.length ?? 0) +
    (view.identity.competitor_positioning?.length ?? 0);

  const showRuleToast = (text: string) => {
    setRuleToast(text);
    window.setTimeout(() => setRuleToast((cur) => (cur === text ? null : cur)), 2500);
  };

  const addScopedRule = async (scope: RuleScopeKey) => {
    const val = ruleDrafts[scope].trim();
    if (!val) return;
    const current = [...(lp[scope] ?? [])];
    if (current.includes(val)) return;
    const next = [...current, val];
    setRuleDrafts((d) => ({ ...d, [scope]: "" }));
    setRuleSaving(true);
    const saved = await onSaveV2Patch(
      { learned_preferences: { [scope]: next } },
      `added rule to ${scope.replace(/_/g, " ")}.`,
    );
    setRuleSaving(false);
    if (saved) showRuleToast(`Added rule to ${scope.replace(/_/g, " ")}`);
  };

  const removeScopedRule = async (scope: RuleScopeKey, idx: number) => {
    const next = (lp[scope] ?? []).filter((_, i) => i !== idx);
    setRuleSaving(true);
    const saved = await onSaveV2Patch(
      { learned_preferences: { [scope]: next } },
      `removed rule from ${scope.replace(/_/g, " ")}.`,
    );
    setRuleSaving(false);
    if (saved) showRuleToast("Removed rule");
  };

  const addAvoidItem = async (kind: "colors" | "fonts", raw: string) => {
    const val = raw.trim();
    if (!val) return;
    const cur = ob.avoid[kind];
    if (cur.includes(val)) return;
    const nextAvoid = { ...ob.avoid, [kind]: [...cur, val] };
    if (kind === "colors") setAvoidColorDraft("");
    else setAvoidFontDraft("");
    setRuleSaving(true);
    const saved = await onSaveV2Patch(
      { onboarding: { avoid: nextAvoid } },
      `added "${val}" to avoid.${kind}.`,
    );
    setRuleSaving(false);
    if (saved) showRuleToast(`Added "${val}" to avoid list`);
  };

  const removeAvoidItem = async (kind: "colors" | "fonts", idx: number) => {
    const nextAvoid = { ...ob.avoid, [kind]: ob.avoid[kind].filter((_, i) => i !== idx) };
    setRuleSaving(true);
    const saved = await onSaveV2Patch(
      { onboarding: { avoid: nextAvoid } },
      `removed item from avoid.${kind}.`,
    );
    setRuleSaving(false);
    if (saved) showRuleToast("Updated avoid guardrails");
  };

  const startInline = (p: string) => {
    const type = fieldType(p);
    const cur = get(view, p);
    setInlinePath(p);
    setInlineInput("");
    if (type === "list") {
      setInlineVal([...((cur as string[] | undefined) ?? [])]);
    } else {
      setInlineVal(cur == null ? "" : String(cur));
    }
  };

  const commitInline = (p: string, override?: string) => {
    const type = fieldType(p);
    let finalVal: string | string[] = override !== undefined ? override : inlineVal;
    if (override === undefined && type === "list") {
      const base = Array.isArray(inlineVal) ? [...inlineVal] : [];
      const extra = inlineInput
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s && !base.includes(s));
      finalVal = [...base, ...extra];
    } else if (typeof finalVal === "string") {
      finalVal = finalVal.trim();
    }
    onStageEdit(p, labelFor(p), finalVal);
    setInlinePath(null);
    setInlineInput("");
  };

  const cancelInline = () => {
    setInlinePath(null);
    setInlineInput("");
  };

  const renderInlineRow = (p: string) => {
    const text = fmt(get(view, p));
    const miss = text === "Not found";
    const [cls, label] = tag(p);
    const isEditing = inlinePath === p;
    const isList = fieldType(p) === "list";
    const presets = LAYOUT_PRESETS[p];
    const fieldLabel = labelFor(p);

    if (isEditing) {
      const items = Array.isArray(inlineVal) ? inlineVal : [];
      return (
        <div className="field-row field-row-edit" key={p}>
          <span className="label">{fieldLabel}</span>
          <div className="inline-editor">
            {isList ? (
              <div className="list-input">
                {items.map((x, i) => (
                  <span className="pill" key={`${x}-${i}`}>
                    {x}
                    <button
                      type="button"
                      className="plain"
                      aria-label={`Remove ${x}`}
                      onClick={() => setInlineVal(items.filter((_, j) => j !== i))}
                    >
                      <Icon icon={X} size={12} />
                    </button>
                  </span>
                ))}
                <input
                  autoFocus
                  value={inlineInput}
                  placeholder="Type and press Enter"
                  onChange={(ev) => setInlineInput(ev.target.value)}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter" || ev.key === ",") {
                      ev.preventDefault();
                      const v = inlineInput.trim().replace(/,$/, "");
                      if (v && !items.includes(v)) {
                        setInlineVal([...items, v]);
                        setInlineInput("");
                      } else if (ev.key === "Enter" && !v) {
                        commitInline(p);
                      }
                    } else if (ev.key === "Escape") {
                      cancelInline();
                    }
                  }}
                />
              </div>
            ) : (
              <input
                autoFocus
                className="input inline-input"
                value={typeof inlineVal === "string" ? inlineVal : ""}
                placeholder={`Enter ${fieldLabel.toLowerCase()}…`}
                onChange={(ev) => setInlineVal(ev.target.value)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter") {
                    ev.preventDefault();
                    commitInline(p);
                  } else if (ev.key === "Escape") {
                    cancelInline();
                  }
                }}
              />
            )}
            {presets && (
              <div className="chips chips-tight">
                {presets.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    className="plain chip"
                    data-selected={inlineVal === opt}
                    onClick={() => commitInline(p, opt)}
                  >
                    {inlineVal === opt && <Icon icon={Check} size={12} />}
                    {opt}
                  </button>
                ))}
              </div>
            )}
            <div className="inline-actions">
              <button type="button" className="btn btn-accent btn-sm" onClick={() => commitInline(p)}>Save</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={cancelInline}>Cancel</button>
            </div>
          </div>
        </div>
      );
    }

    // one status anatomy in every row: the shared pill (with its 6px dot), then the row action on the content edge
    return (
      <div className="field-row" key={p}>
        <span className="label">{fieldLabel}</span>
        <span className="value" data-missing={miss}>{text}</span>
        <div className="row-actions">
          <span className={cls} data-status={label}>{label}</span>
          <button className={miss ? "btn btn-ghost btn-xs btn-fill" : "btn btn-ghost btn-xs"} onClick={() => startInline(p)}>
            <Icon icon={PenLine} size={12} />{miss ? "Fill in" : "Edit"}
          </button>
        </div>
      </div>
    );
  };

  const tabs: Array<{ id: BrandKitTabId; label: string; count?: number }> = [
    { id: "core", label: "Overview & Core" },
    { id: "strategy", label: "Strategy & ICP", count: strategyCount > 0 ? strategyCount : undefined },
    { id: "voice", label: "Voice & Locale" },
    { id: "company", label: "Company & Legal" },
    { id: "colors", label: "Color System" },
    { id: "spatial", label: "Spatial & Grammar" },
    { id: "advisor", label: "Brand Advisor" },
    { id: "rules", label: "Rules (4 Scopes)", count: totalRulesCount },
  ];

  return (
    <div className="page" data-screen-label="Brand kit">
      <section className="page-head">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <SyncLine brand={view} />
            {view.meta?.schema_version && (
              <span className="tag tag-neutral mono tag-sm">{view.meta.schema_version}</span>
            )}
          </div>
          <h1>Brand kit</h1>
        </div>
        <button className="btn btn-raised" onClick={onOpenJson}>View JSON</button>
        <button type="button" className="btn btn-raised" onClick={() => setBundleModalTab("export")}>
          <Icon icon={Download} size={14} /> Export Bundle
        </button>
        <button type="button" className="btn btn-raised" onClick={() => setBundleModalTab("import")}>
          <Icon icon={Upload} size={14} /> Import JSON
        </button>
        <button className="btn btn-raised" onClick={() => onAsk("Re-sync sources")}>
          <Icon icon={RefreshCw} size={14} /> Re-sync sources
        </button>
      </section>

      {bundleToast && (
        <div className="bb-bundle-toast-bar" role="status" aria-live="polite">
          <span className="bb-toast">
            <Check size={12} /> {bundleToast}
          </span>
        </div>
      )}

      {/* Studio Tabs */}
      <nav className="bb-tabs" role="tablist" aria-label="Brand identity studio sections">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            className="plain bb-tab"
            aria-selected={activeTab === t.id}
            onClick={() => selectTab(t.id)}
          >
            <span>{t.label}</span>
            {t.count !== undefined && <span className="bb-tab-count">{t.count}</span>}
          </button>
        ))}
      </nav>

      {/* TAB 1: Overview & Core */}
      {activeTab === "core" && (
        <div className="bb-stack">
          <ReadinessPillarsBar brand={view} onSelectTab={selectTab} onAsk={onAsk} />

          <section className="panel health-strip">
            <div className="health-strip-top">
              <div className="health-summary">
                <span className="panel-title">File health</span>
                <span className="health-pct">{health.pct}%</span>
                <span className="muted" style={{ fontSize: 13 }}>{health.found} of {health.total} fields have evidence</span>
              </div>
              {health.missing.length > 0 && (
                <button
                  className="btn btn-raised btn-sm health-fill"
                  onClick={() =>
                    onAsk(
                      `Fill in and save our ${health.missing.length} missing brand fields (${health.missing.map((m) => m.label).join(", ")}) directly to master_brand.json, and generate any missing visual assets.`,
                    )
                  }
                >
                  <Icon icon={Sparkle} size={14} /> Fill {health.missing.length} missing with Copilot
                </button>
              )}
            </div>
            <HealthBar health={health} height={4} />
            <div className="legend">
              {health.segs.map((g) => (
                <div key={g.label}>
                  <span className="dot" data-seg={g.label} />
                  {g.label} <b>{g.n}</b>
                </div>
              ))}
            </div>
          </section>

          <section className="stack">
            <div className="panel">
              <div className="panel-head">
                <div className="panel-title">Identity</div>
                {ob.sector && <span className="tag tag-neutral">{ob.sector.category} · {Math.round(ob.sector.confidence * 100)}%</span>}
              </div>
              {ob.summary && <p className="panel-note">{ob.summary}</p>}
              <div className="divided">
                {IDENTITY.map(renderInlineRow)}
              </div>
            </div>

            <div className="panel">
              <div className="panel-head">
                <div className="panel-title">Layout preferences</div>
                <span className="muted">Guides decks, pages &amp; generated visuals</span>
                <button type="button" className="btn btn-ghost btn-xs end" onClick={() => selectTab("spatial")}>
                  Spatial &amp; Grammar <Icon icon={ChevronRight} size={12} />
                </button>
              </div>
              <div className="divided">
                {LAYOUT.map(renderInlineRow)}
              </div>
            </div>
          </section>

          <section className="panel" style={{ gap: 16 }}>
            <div className="panel-head">
              <div className="panel-title">Colors</div>
              <span className="muted">Core roles feed every generator · click to edit</span>
              <button type="button" className="btn btn-ghost btn-xs end" onClick={() => selectTab("colors")}>
                Full Color System &amp; WCAG <Icon icon={ChevronRight} size={12} />
              </button>
            </div>
            <div className="role-grid">
              {ROLES.map(([k, label]) => {
                const p = `visuals.colors.${k}`;
                const hex = view.visuals.colors[k];
                const [cls, tagLabel] = tag(p);
                return (
                  <button className="plain role" key={k} data-editing={editingPath === p} onClick={() => onEdit(p)}>
                    <div className="role-swatch" data-empty={!hex} style={{ background: hex ?? "transparent" }}>
                      {!hex && <span className="role-add"><Icon icon={Plus} size={12} />Add</span>}
                    </div>
                    <div className="role-name" title={label}>
                      <b>{label}</b>
                    </div>
                    <div className="role-meta" title={`${hex ?? "—"} · ${paletteName(view, hex) ?? (hex ? "Custom" : "Not found")}`}>
                      <span>
                        <span className="mono">{hex ?? "—"}</span> · {paletteName(view, hex) ?? (hex ? "Custom" : "Not found")}
                      </span>
                    </div>
                    <span className={cls} data-status={tagLabel}>{tagLabel}</span>
                  </button>
                );
              })}
            </div>
            {ob.palette.length > 0 && (
              <div style={{ paddingTop: 16, borderTop: "1px solid var(--border-weak)", display: "flex", flexDirection: "column", gap: 12 }}>
                <div className="eyebrow">Full palette · {ob.palette.length} declared</div>
                <div className="palette-grid">
                  {ob.palette.map((c, i) => (
                    <button
                      className="plain swatch"
                      key={c.token}
                      title={c.token}
                      data-editing={editingPath === `onboarding.palette.${i}.value`}
                      onClick={() => onEdit(`onboarding.palette.${i}.value`, `${c.name} (${c.token})`)}
                    >
                      <div className="swatch-chip" data-draft={!!pending[`onboarding.palette.${i}.value`]} style={{ background: c.value }} />
                      <div className="swatch-name">{c.name}</div>
                      <div className="swatch-hex mono">{c.value}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="panel">
            <div className="panel-head">
              <div className="panel-title">Typography</div>
              <span className="muted">Previewed in fallback faces until font files are uploaded</span>
            </div>
            <div className="tile-grid">
              {FONTS.map((p) => {
                const text = fmt(get(view, p));
                const [cls, label] = tag(p);
                return (
                  <button className="plain tile" key={p} data-editing={editingPath === p} onClick={() => onEdit(p)}>
                    <div className="tile-head">
                      {LABEL[p]}
                      <span className={cls} data-status={label}>{label}</span>
                    </div>
                    <div className="tile-value" data-missing={text === "Not found"}>{text}</div>
                  </button>
                );
              })}
            </div>
            {ob.type_scale.length > 0 ? (
              <div className="divided">
                {ob.type_scale.map((t) => (
                  <div className="type-row" key={t.role}>
                    <span className="type-role">{t.role}</span>
                    <span
                      className="sample"
                      style={{ fontFamily: fontStack(t.font), fontSize: `min(${t.size}, 6vw)`, lineHeight: t.line_height, fontWeight: t.weight >= 500 ? 600 : 400 }}
                    >
                      {t.role === "Eyebrow" ? sampleHeading.toUpperCase() : t.role.startsWith("Body") ? (brand.onboarding.summary ?? sampleHeading) : sampleHeading}
                    </span>
                    <span className="meta">
                      {t.font} {t.weight} · {parseInt(t.size)}/{parseInt(t.line_height)}
                    </span>
                  </div>
                ))}
              </div>
            ) : Object.keys(view.visuals.typography.type_styles ?? {}).length > 0 ? (
              <div className="divided">
                {Object.entries(view.visuals.typography.type_styles ?? {}).slice(0, 8).map(([role, style]) => (
                  <div className="type-row" key={role}>
                    <span className="type-role mono">{role}</span>
                    <span
                      className="sample"
                      style={{
                        fontFamily: fontStack(style.font_family),
                        fontSize: `min(${style.font_size}, 4.5vw)`,
                        lineHeight: style.line_height ?? 1.3,
                        fontWeight: style.font_weight ?? 400,
                      }}
                    >
                      {role.includes("kicker") ? sampleHeading.toUpperCase() : sampleHeading}
                    </span>
                    <span className="meta">
                      {style.font_family} {style.font_weight ?? 400} · {style.font_size}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </section>

          <section className="panel panel-flush">
            <div className="panel-head">
              <div className="panel-title">Document plan</div>
              <span className="end muted">{withExample} of {ob.document_plan.length} have examples</span>
            </div>
            <div className="list-cells">
              {ob.document_plan.map((d) => (
                <Link className="plain list-row" key={d.id} href={`/design-systems?doc=${encodeURIComponent(d.id)}`}>
                  <Icon icon={docIcon(`${d.id} ${d.label}`)} size={14} />
                  <span className="list-row-main">
                    <b className="list-row-name">{d.label}</b>
                  </span>
                  <span className="meta" data-example={d.has_example}>
                    <span className="meta-text">{d.has_example ? "Example on file · View spec" : "View design system"}</span>
                    <Icon icon={ChevronRight} size={12} />
                  </span>
                </Link>
              ))}
            </div>
          </section>

          <section className="panel panel-flush">
            <div className="panel-head">
              <div className="panel-title">Sources</div>
              <span className="end muted">Click any source to preview</span>
            </div>
            <div className="table-wrap">
              <table className="table" style={{ minWidth: 640 }}>
                <thead>
                  <tr>
                    <Th icon={Globe}>Source</Th>
                    <Th icon={Tag}>Kind</Th>
                    <Th icon={Bookmark}>Labelled as</Th>
                    <Th icon={Hash} className="th-num">Pages</Th>
                    <Th icon={Fingerprint}>Checksum</Th>
                    <Th icon={Eye}>Preview</Th>
                  </tr>
                </thead>
                <tbody>
                  {ob.sources.map((s, idx) => (
                    <tr key={s.sha256} className="artifact-row" onClick={() => setPreviewSourceIdx(idx)}>
                      <td className="artifact-name">
                        {s.url ? (
                          <a href={s.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                            {s.name}
                          </a>
                        ) : (
                          <span className="record-name">{s.name}</span>
                        )}
                      </td>
                      <td><span className="tag tag-neutral">{s.kind.toUpperCase()}</span></td>
                      <td className="muted">{s.labelled_as}</td>
                      <td className="td-num">{s.pages}</td>
                      <td className="mono faint" style={{ fontSize: 12 }} title={s.sha256}>{s.sha256.slice(0, 8)}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          onClick={() => setPreviewSourceIdx(idx)}
                        >
                          <Icon icon={Eye} size={12} /> Preview
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: Strategy & ICP */}
      {activeTab === "strategy" && (
        <StrategyMarketPanel brand={view} onSaveV2Patch={onSaveV2Patch} onAsk={onAsk} />
      )}

      {/* TAB 3: Voice & Locale */}
      {activeTab === "voice" && (
        <VoiceLocalePanel brand={view} onSaveV2Patch={onSaveV2Patch} onAsk={onAsk} />
      )}

      {/* TAB 4: Company & Legal */}
      {activeTab === "company" && (
        <CompanyLegalPanel brand={view} onSaveV2Patch={onSaveV2Patch} onAsk={onAsk} />
      )}

      {/* TAB 5: Color System */}
      {activeTab === "colors" && (
        <ColorSystemPanel
          brand={brand}
          view={view}
          pending={pending}
          onEdit={onEdit}
          onSaveV2Patch={onSaveV2Patch}
          onAsk={onAsk}
        />
      )}

      {/* TAB 6: Spatial & Grammar */}
      {activeTab === "spatial" && (
        <SpatialGrammarPanel brand={view} onSaveV2Patch={onSaveV2Patch} onAsk={onAsk} />
      )}

      {/* TAB 7: Brand Advisor */}
      {activeTab === "advisor" && (
        <BrandAdvisorPanel brand={view} onSaveV2Patch={onSaveV2Patch} onAsk={onAsk} />
      )}

      {/* TAB 8: Rules (4 Scopes) */}
      {activeTab === "rules" && (
        <div className="bb-stack">
          {ruleToast && (
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <span className="bb-toast">
                <Check size={12} /> {ruleToast}
              </span>
            </div>
          )}

          <div className="grid-2">
            {RULE_SCOPES.map((scope) => {
              const items = lp[scope.key] ?? [];
              return (
                <section className="panel" key={scope.key} style={{ gap: 10 }}>
                  <div className="panel-head">
                    <div className="panel-title">{scope.label}</div>
                    <span className="tag tag-accent-2">{items.length}</span>
                  </div>
                  <div className="divided">
                    {items.map((r, i) => (
                      <div className="rule-row" key={i} style={{ alignItems: "center" }}>
                        <span className="rule-kind">{scope.badge}</span>
                        <span style={{ flex: 1 }}>{r}</span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label={`Remove rule ${i + 1}`}
                          disabled={ruleSaving}
                          onClick={() => void removeScopedRule(scope.key, i)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                    {items.length === 0 && (
                      <div className="muted" style={{ fontSize: 12.5, padding: "8px 0", borderTop: 0 }}>
                        No {scope.label.toLowerCase()} rules yet.
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 6, marginTop: "auto" }}>
                    <input
                      className="input bb-input-rect"
                      value={ruleDrafts[scope.key]}
                      placeholder={scope.placeholder}
                      onChange={(e) => setRuleDrafts((d) => ({ ...d, [scope.key]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void addScopedRule(scope.key);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-dark btn-sm"
                      disabled={ruleSaving || !ruleDrafts[scope.key].trim()}
                      onClick={() => void addScopedRule(scope.key)}
                    >
                      <Plus size={13} /> Add
                    </button>
                  </div>
                </section>
              );
            })}
          </div>

          <section className="panel">
            <div className="bb-section-head">
              <div>
                <span className="panel-title">Negative Constraints (Avoid Colors &amp; Fonts)</span>
                <div className="bb-section-sub">
                  Explicitly rejected hex codes and font families blocked across DESIGN.md and every generation agent.
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  onAsk(
                    `Review ${brand.identity.name}'s 4 rule scopes (presentation, visual_edit, document, copywriting) and avoid guardrails, and suggest any missing high-impact constraints.`,
                  )
                }
              >
                <Icon icon={Sparkle} size={14} /> Suggest guardrails with Copilot
              </button>
            </div>

            <div className="grid-2">
              <div className="field">
                <label>Avoid colors ({ob.avoid.colors.length})</label>
                <div className="chips" style={{ marginBottom: 8 }}>
                  {ob.avoid.colors.map((c, idx) => (
                    <span className="pill bb-pill-banned" key={`${c}-${idx}`}>
                      <span className="dot" style={{ width: 12, height: 12, background: c, border: "1px solid rgba(0,0,0,0.2)" }} />
                      <s>{c}</s>
                      <button
                        type="button"
                        className="plain"
                        onClick={() => void removeAvoidItem("colors", idx)}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  {ob.avoid.colors.length === 0 && <span className="muted" style={{ fontSize: 12.5 }}>None listed</span>}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    className="input bb-input-rect mono"
                    value={avoidColorDraft}
                    placeholder="e.g. #2F6BFF"
                    onChange={(e) => setAvoidColorDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void addAvoidItem("colors", avoidColorDraft);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={ruleSaving || !avoidColorDraft.trim()}
                    onClick={() => void addAvoidItem("colors", avoidColorDraft)}
                  >
                    Add
                  </button>
                </div>
              </div>

              <div className="field">
                <label>Avoid fonts ({ob.avoid.fonts.length})</label>
                <div className="chips" style={{ marginBottom: 8 }}>
                  {ob.avoid.fonts.map((f, idx) => (
                    <span className="pill bb-pill-banned" key={`${f}-${idx}`}>
                      <s>{f}</s>
                      <button
                        type="button"
                        className="plain"
                        onClick={() => void removeAvoidItem("fonts", idx)}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  {ob.avoid.fonts.length === 0 && <span className="muted" style={{ fontSize: 12.5 }}>None listed</span>}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    className="input bb-input-rect"
                    value={avoidFontDraft}
                    placeholder="e.g. Arial, Comic Sans"
                    onChange={(e) => setAvoidFontDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void addAvoidItem("fonts", avoidFontDraft);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={ruleSaving || !avoidFontDraft.trim()}
                    onClick={() => void addAvoidItem("fonts", avoidFontDraft)}
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {previewSourceIdx !== null && ob.sources[previewSourceIdx] && (
        <SourceViewer
          brand={view}
          sources={ob.sources}
          index={previewSourceIdx}
          onIndexChange={setPreviewSourceIdx}
          onClose={() => setPreviewSourceIdx(null)}
          onAsk={onAsk}
        />
      )}

      {bundleModalTab !== null && (
        <BrandBundleModal
          brand={view}
          initialTab={bundleModalTab}
          onClose={() => setBundleModalTab(null)}
          onSaveV2Patch={onSaveV2Patch}
          onImported={(_saved, summary) => {
            setBundleToast(summary);
            window.setTimeout(() => setBundleToast((cur) => (cur === summary ? null : cur)), 4500);
          }}
        />
      )}
    </div>
  );
}
