import { ArrowUpRight, Ban, BookOpen, Bookmark, Check, ChevronRight, Eye, Fingerprint, FolderOpen, Globe, Hash, PenLine, Plus, RefreshCw, Sparkle, Tag, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { fieldType, fmt, fontStack, get, LABEL, labelFor, paletteName, ROLES, tagFor, type Health, type Pending } from "@/lib/brand";
import { PAGE_TO_ROUTE } from "@/lib/routes";
import type { MasterBrand } from "@/lib/types";
import type { OpenEditor } from "./Dashboard";
import { Th } from "./ArtifactsTable";
import { HealthBar } from "./HealthBar";
import { docIcon } from "./docIcon";
import { Icon } from "./Icon";
import { EmptyGlyph } from "./Illustrations";
import { SyncLine } from "./Overview";
import { humanLabel, kindLabel, SourceViewer } from "./SourceViewer";

interface Props {
  /** Published brand (field status comes from here). */
  brand: MasterBrand;
  /** Brand with unpublished drafts applied (values come from here). */
  view: MasterBrand;
  pending: Pending;
  health: Health;
  onEdit: OpenEditor;
  onStageEdit: (path: string, label: string, value: string | string[]) => void;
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
  "visuals.layout_preferences.style_archetype": ["minimal-technical", "bold-editorial", "corporate-modern", "warm-human"],
  "visuals.layout_preferences.density": ["compact", "balanced", "spacious"],
};
const FONTS = ["visuals.typography.heading_font", "visuals.typography.body_font", "visuals.typography.mono_font"];


export function BrandKit({ brand, view, pending, health, onEdit, onStageEdit, onOpenJson, onAsk, editingPath }: Props) {
  const [inlinePath, setInlinePath] = useState<string | null>(null);
  const [inlineVal, setInlineVal] = useState<string | string[]>("");
  const [inlineInput, setInlineInput] = useState("");
  const [previewSourceIdx, setPreviewSourceIdx] = useState<number | null>(null);

  const ob = view.onboarding;
  const tag = (p: string) => tagFor(brand, pending, p);
  const rules = view.learned_preferences.presentation_rules;
  const withExample = ob.document_plan.filter((d) => d.has_example).length;
  const sampleHeading = brand.identity.tagline ?? `${brand.identity.name} in one line`;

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
              <button type="button" className="btn btn-ghost btn-sm" onClick={cancelInline}>Cancel</button>
              <button type="button" className="btn btn-accent btn-sm" onClick={() => commitInline(p)}>Save</button>
            </div>
          </div>
        </div>
      );
    }

    // one status anatomy in every row: the shared pill (with its 6px dot), right-aligned on the content edge;
    // the row action appears to its left on hover
    return (
      <div className="field-row" key={p}>
        <span className="label">{fieldLabel}</span>
        <span className="value" data-missing={miss}>{text}</span>
        <div className="row-actions">
          <button className={miss ? "btn btn-ghost btn-xs btn-fill row-reveal" : "btn btn-ghost btn-xs row-reveal"} onClick={() => startInline(p)}>
            <Icon icon={PenLine} size={12} />{miss ? "Fill in" : "Edit"}
          </button>
          <span className={cls} data-status={label}>{label}</span>
        </div>
      </div>
    );
  };

  return (
    <div className="page" data-screen-label="Brand kit">
      <section className="page-head">
        <div>
          <SyncLine brand={view} health={health} />
          <h1>Brand kit</h1>
        </div>
        <button className="btn btn-raised" onClick={onOpenJson}>View JSON</button>
        <button className="btn btn-raised" onClick={() => onAsk("Re-sync sources")}>
          <Icon icon={RefreshCw} size={14} /> Re-sync sources
        </button>
      </section>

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
              aria-label={`Fill ${health.missing.length} missing with Copilot`}
              onClick={() =>
                onAsk(
                  `Fill in and save our ${health.missing.length} missing brand fields (${health.missing.map((m) => m.label).join(", ")}) directly to master_brand.json, and generate any missing visual assets.`,
                )
              }
            >
              <Icon icon={Sparkle} size={14} /> <span className="btn-label">Fill {health.missing.length} missing with Copilot</span>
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
            {ob.sector && (
              <span className="tag tag-neutral" title={`Industry · ${Math.round(ob.sector.confidence * 100)}% confidence`}>
                {ob.sector.category}
              </span>
            )}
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
        </div>
        <div className="role-grid">
          {ROLES.map(([k, label]) => {
            const p = `visuals.colors.${k}`;
            const hex = view.visuals.colors[k];
            const [cls, tagLabel] = tag(p);
            return (
              <button className="plain role" key={k} data-editing={editingPath === p} onClick={() => onEdit(p)}>
                <div className="role-swatch" data-empty={!hex} style={{ background: hex ?? "transparent" }}>
                  {hex ? (
                    <span className={`${cls} tag-sm`} data-status={tagLabel}>{tagLabel}</span>
                  ) : (
                    <span className="role-add"><Icon icon={Plus} size={12} />Add</span>
                  )}
                </div>
                <div className="role-name" title={label}>
                  <b>{label}</b>
                </div>
                <div className="role-meta" title={hex ? `${hex} · ${paletteName(view, hex) ?? "Custom"}` : undefined}>
                  {hex ? (
                    <span>
                      <span className="mono">{hex}</span> · {paletteName(view, hex) ?? "Custom"}
                    </span>
                  ) : (
                    <span className="role-missing">Not found</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
        <div style={{ paddingTop: 16, borderTop: "1px solid var(--border-weak)", display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="eyebrow">Full palette · {ob.palette.length} declared</div>
          <div className="palette-grid">
            {ob.palette.map((c, i) => {
              const named = !!c.name && c.name.toLowerCase() !== c.value.toLowerCase();
              return (
                <button className="plain swatch" key={c.token} title={c.token} data-named={named} data-editing={editingPath === `onboarding.palette.${i}.value`} onClick={() => onEdit(`onboarding.palette.${i}.value`, `${c.name} (${c.token})`)}>
                  <div className="swatch-chip" data-draft={!!pending[`onboarding.palette.${i}.value`]} style={{ background: c.value }} />
                  {/* an unnamed colour has no name line: its hex is the label */}
                  {named && <div className="swatch-name">{c.name}</div>}
                  <div className="swatch-hex mono">{c.value}</div>
                </button>
              );
            })}
          </div>
        </div>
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
            const miss = text === "Not found";
            // an empty font reads like an empty colour role: a dashed "+ Add" slot, the role and "Not found" under it
            if (miss) {
              return (
                <button className="plain tile tile-empty" key={p} data-empty="true" data-editing={editingPath === p} onClick={() => onEdit(p)}>
                  <span className="tile-slot"><span className="role-add"><Icon icon={Plus} size={12} />Add</span></span>
                  <span className="tile-role">{LABEL[p]}</span>
                  <span className="tile-missing">Not found</span>
                </button>
              );
            }
            return (
              <button className="plain tile" key={p} data-editing={editingPath === p} onClick={() => onEdit(p)}>
                <div className="tile-head">
                  {LABEL[p]}
                  <span className={cls} data-status={label}>{label}</span>
                </div>
                <div className="tile-value">{text}</div>
              </button>
            );
          })}
        </div>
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
      </section>

      <section className="stack">
        <div className="panel">
          <div className="panel-head">
            <div className="panel-title">Rules</div>
            <Link href={PAGE_TO_ROUTE.Memory} className="plain tag tag-neutral tag-link">
              Memory <Icon icon={ArrowUpRight} size={10} />
            </Link>
            <button className="btn btn-ghost btn-xs end" onClick={() => onEdit(`learned_preferences.presentation_rules.${rules.length}`, "New rule", "")}>
              <Icon icon={Plus} size={12} />Add rule
            </button>
          </div>
          {rules.length > 0 && <div className="eyebrow rules-kicker">Slides</div>}
          <div className="divided">
            {rules.map((r, i) => (
              <div className="rule-row" key={i}>
                <span className="rule-kind">Slides</span>
                <span className="rule-text">{r}</span>
                <button className="btn btn-ghost btn-xs row-reveal" onClick={() => onEdit(`learned_preferences.presentation_rules.${i}`, `Rule ${i + 1}`)}>
                  <Icon icon={PenLine} size={12} />Edit
                </button>
              </div>
            ))}
            {(ob.avoid.colors.length > 0 || ob.avoid.fonts.length > 0) && (
              <div className="avoid">
                <span className="rule-kind rule-kind-avoid">Avoid</span>
                <span className="avoid-items">
                  {[...new Set(ob.avoid.colors)].map((a, i) => (
                    <span key={`${a}-${i}`} className="avoid-swatch">
                      <span className="dot" style={{ width: 14, height: 14, borderRadius: 4, background: a }} />
                      <span className="mono">{a}</span>
                    </span>
                  ))}
                  {[...new Set(ob.avoid.fonts)].map((a, i) => (
                    <span key={`${a}-${i}`} className="avoid-item">
                      <Icon icon={Ban} size={12} className="avoid-icon" />
                      {a}
                    </span>
                  ))}
                </span>
              </div>
            )}
            {!rules.length && !ob.avoid.colors.length && !ob.avoid.fonts.length && (
              <div className="empty-line rules-empty"><EmptyGlyph icon={BookOpen} />No rules yet</div>
            )}
          </div>
        </div>

        <div className="panel panel-flush">
          <div className="panel-head">
            <div className="panel-title">Document plan</div>
            <span className="end muted">{withExample} of {ob.document_plan.length} have examples</span>
          </div>
          {/* bordered grid (spec 4.7): hairline cells, each a whole-row link; the link words show on hover only */}
          <div className="list-cells">
            {ob.document_plan.map((d) => (
              <Link className="plain list-row" key={d.id} href={`/design-systems?doc=${encodeURIComponent(d.id)}`}>
                <Icon icon={docIcon(`${d.id} ${d.label}`)} size={14} />
                <span className="list-row-main">
                  <span className="list-row-name">{d.label}</span>
                  {d.has_example && <span className="tag tag-accent-2">Example on file</span>}
                </span>
                <span className="meta">
                  <span className="meta-text">{d.has_example ? "View spec" : "View design system"}</span>
                  <Icon icon={ChevronRight} size={12} />
                </span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="panel panel-flush">
        <div className="panel-head">
          <div className="panel-title">Sources</div>
          <span className="end muted">Click any source to preview</span>
        </div>
        <div className="table-wrap">
          <table className="table table-fixed">
            <colgroup>
              <col />
              <col className="col-mid" style={{ width: 104 }} />
              <col className="col-wide" style={{ width: 220 }} />
              <col className="col-mid" style={{ width: 96 }} />
              <col className="col-wide" style={{ width: 136 }} />
              <col className="col-act" />
            </colgroup>
            <thead>
              <tr>
                <Th icon={Globe}>Source</Th>
                <Th icon={Tag} className="col-mid">Kind</Th>
                <Th icon={Bookmark} className="col-wide">Labelled as</Th>
                <Th icon={Hash} className="col-mid th-num">Pages</Th>
                <Th icon={Fingerprint} className="col-wide">Checksum</Th>
                <th className="cell-icon"><span className="sr-only">Preview</span></th>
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
                  <td className="col-mid"><span className="tag tag-neutral">{kindLabel(s.kind)}</span></td>
                  <td className="col-wide"><span className="tag tag-blue" title={s.labelled_as}>{humanLabel(s.labelled_as)}</span></td>
                  <td className="col-mid td-num">{s.pages}</td>
                  <td className="mono faint col-wide" style={{ fontSize: 12 }} title={s.sha256}>{s.sha256.slice(0, 8)}</td>
                  <td className="cell-icon" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="plain row-icon row-reveal"
                      title={`Preview ${s.name}`}
                      onClick={() => setPreviewSourceIdx(idx)}
                    >
                      <Icon icon={Eye} size={14} />
                      <span className="sr-only">Preview</span>
                    </button>
                  </td>
                </tr>
              ))}
              {!ob.sources.length && (
                <tr className="empty-row"><td colSpan={6}><div className="empty-line"><EmptyGlyph icon={FolderOpen} />No sources yet</div></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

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
    </div>
  );
}
