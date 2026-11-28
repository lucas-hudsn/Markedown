import { fmt, fontStack, get, LABEL, paletteName, ROLES, syncedLabel, tagFor, type Health, type Pending } from "@/lib/brand";
import type { MasterBrand } from "@/lib/types";
import type { OpenEditor } from "./Dashboard";
import { HealthBar } from "./HealthBar";

interface Props {
  /** Published brand (field status comes from here). */
  brand: MasterBrand;
  /** Brand with unpublished drafts applied (values come from here). */
  view: MasterBrand;
  pending: Pending;
  health: Health;
  onEdit: OpenEditor;
  onOpenJson: () => void;
  onAsk: (q: string) => void;
}

const IDENTITY = ["identity.tagline", "identity.mission", "onboarding.vision", "identity.target_audience", "identity.tone_of_voice", "identity.keywords"];
const FONTS = ["visuals.typography.heading_font", "visuals.typography.body_font", "visuals.typography.mono_font"];

export function BrandKit({ brand, view, pending, health, onEdit, onOpenJson, onAsk }: Props) {
  const ob = view.onboarding;
  const tag = (p: string) => tagFor(brand, pending, p);
  const rules = view.learned_preferences.presentation_rules;
  const withExample = ob.document_plan.filter((d) => d.has_example).length;
  const sampleHeading = brand.identity.tagline ?? `${brand.identity.name} in one line`;

  return (
    <div className="page" data-screen-label="Brand kit">
      <section className="page-head" style={{ marginBottom: "var(--space-2)" }}>
        <div>
          <div className="sync-line">{syncedLabel(view)}</div>
          <h1>Brand kit</h1>
        </div>
        <button className="btn btn-secondary" onClick={onOpenJson}>View JSON</button>
        <button className="btn btn-secondary" onClick={() => onAsk("Re-sync sources")}>Re-sync sources</button>
      </section>

      <section className="grid-2">
        <div className="panel" style={{ gap: 6 }}>
          <div className="panel-head" style={{ marginBottom: 6 }}>
            <div className="panel-title">Identity</div>
            {ob.sector && <span className="tag tag-neutral">{ob.sector.category} · {Math.round(ob.sector.confidence * 100)}%</span>}
          </div>
          {ob.summary && <p style={{ margin: "0 0 8px", fontSize: 13, color: "var(--color-neutral-800)", textWrap: "pretty" }}>{ob.summary}</p>}
          <div className="divided">
            {IDENTITY.map((p) => {
              const text = fmt(get(view, p));
              const miss = text === "Not found";
              const [cls, label] = tag(p);
              return (
                <div className="field-row" key={p}>
                  <span className="label">{LABEL[p]}</span>
                  <span className="value" data-missing={miss}>{text}</span>
                  <div className="row-actions">
                    <span className={cls}>{label}</span>
                    <button className="btn btn-ghost btn-sm" onClick={() => onEdit(p)}>{miss ? "Fill in" : "Edit"}</button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="panel">
          <div className="panel-title">File health</div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
            <div style={{ fontSize: 44, fontWeight: 700, letterSpacing: "-.03em", lineHeight: 1 }}>{health.pct}%</div>
            <div className="muted" style={{ fontSize: 13 }}>{health.found} of {health.total} fields have evidence</div>
          </div>
          <HealthBar health={health} height={8} />
          <div className="legend">
            {health.segs.map((g) => (
              <div key={g.label}>
                <span className="dot" style={{ background: g.color }} />
                {g.label} <b>{g.n}</b>
              </div>
            ))}
          </div>
          <div className="eyebrow" style={{ marginTop: 4 }}>Missing — no evidence found</div>
          <div className="divided">
            {health.missing.map((m) => (
              <div className="missing-row" key={m.key}>
                <span style={{ fontWeight: 600, flex: 1 }}>{m.label}</span>
                <span className="path mono">{m.key}</span>
                <button className="btn btn-secondary btn-sm" onClick={() => onEdit(m.target)}>Fill in</button>
              </div>
            ))}
            {!health.missing.length && (
              <div style={{ fontSize: 13, color: "var(--color-accent-2-700)", fontWeight: 600, padding: "8px 0", borderTop: 0 }}>Every field has a value.</div>
            )}
          </div>
        </div>
      </section>

      <section className="panel" style={{ gap: 18 }}>
        <div className="panel-head">
          <div className="panel-title">Colors</div>
          <span className="muted" style={{ fontSize: 12 }}>Core roles feed every generator · click to edit</span>
        </div>
        <div className="role-grid">
          {ROLES.map(([k, label]) => {
            const p = `visuals.colors.${k}`;
            const hex = view.visuals.colors[k];
            const [cls, tagLabel] = tag(p);
            return (
              <button className="plain role" key={k} onClick={() => onEdit(p)}>
                <div className="role-swatch" data-empty={!hex} style={{ background: hex ?? "transparent" }}>{hex ? "" : "Add"}</div>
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
        <div style={{ paddingTop: 14, borderTop: "1px solid var(--color-divider)", display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="eyebrow">Full palette · {ob.palette.length} declared</div>
          <div className="palette-grid">
            {ob.palette.map((c, i) => (
              <button className="plain swatch" key={c.token} title={c.token} onClick={() => onEdit(`onboarding.palette.${i}.value`, `${c.name} (${c.token})`)}>
                <div className="swatch-chip" data-draft={!!pending[`onboarding.palette.${i}.value`]} style={{ background: c.value }} />
                <div className="swatch-name">{c.name}</div>
                <div className="swatch-hex mono">{c.value}</div>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div className="panel-title">Typography</div>
          <span className="muted" style={{ fontSize: 12 }}>Previewed in fallback faces until font files are uploaded</span>
        </div>
        <div className="tile-grid">
          {FONTS.map((p) => {
            const text = fmt(get(view, p));
            const [cls, label] = tag(p);
            return (
              <button className="plain tile" key={p} onClick={() => onEdit(p)}>
                <div className="tile-head">
                  {LABEL[p]}
                  <span className={`${cls} tag-sm`}>{label}</span>
                </div>
                <div style={{ fontSize: 16, fontWeight: 700, color: text === "Not found" ? "var(--color-neutral-500)" : "var(--color-text)" }}>{text}</div>
              </button>
            );
          })}
        </div>
        <div className="divided">
          {ob.type_scale.map((t) => (
            <div className="type-row" key={t.role}>
              <span style={{ fontSize: 12, fontWeight: 600 }} className="muted">{t.role}</span>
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

      <section className="grid-2">
        <div className="panel" style={{ gap: 10 }}>
          <div className="panel-head">
            <div className="panel-title">Rules</div>
            <span className="tag tag-accent-2">Qontext</span>
            <button className="btn btn-ghost end" onClick={() => onEdit(`learned_preferences.presentation_rules.${rules.length}`, "New rule", "")}>
              Add rule
            </button>
          </div>
          <div className="divided">
            {rules.map((r, i) => (
              <div className="rule-row" key={i}>
                <span className="rule-kind">Slides</span>
                <span style={{ flex: 1 }}>{r}</span>
                <button className="btn btn-ghost btn-sm" onClick={() => onEdit(`learned_preferences.presentation_rules.${i}`, `Rule ${i + 1}`)}>Edit</button>
              </div>
            ))}
            {(ob.avoid.colors.length > 0 || ob.avoid.fonts.length > 0) && (
              <div className="avoid">
                <span className="rule-kind" style={{ width: "auto" }}>Avoid</span>
                {ob.avoid.colors.map((a) => (
                  <span key={a} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span className="dot" style={{ width: 16, height: 16, background: a }} />
                    <s>{a}</s>
                  </span>
                ))}
                {ob.avoid.fonts.map((a) => <s key={a}>{a}</s>)}
              </div>
            )}
          </div>
        </div>

        <div className="panel" style={{ gap: 10 }}>
          <div className="panel-head">
            <div className="panel-title">Document plan</div>
            <span className="end muted" style={{ fontSize: 12 }}>{withExample} of {ob.document_plan.length} have examples</span>
          </div>
          <div className="docs-grid">
            {ob.document_plan.map((d) => (
              <button className="plain tile" key={d.id} onClick={() => onAsk(`Generate a ${d.label.toLowerCase()}`)}>
                <b>{d.label}</b>
                <span style={{ fontSize: 11, fontWeight: 600, color: d.has_example ? "var(--color-accent-2-700)" : "var(--color-neutral-700)" }}>
                  {d.has_example ? "Example on file" : "Generate from brand"}
                </span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="panel panel-flush">
        <div className="panel-head"><div className="panel-title">Sources</div></div>
        <div className="table-wrap">
          <table className="table" style={{ minWidth: 560 }}>
            <thead>
              <tr><th>Source</th><th>Kind</th><th>Labelled as</th><th>Pages</th><th>Checksum</th></tr>
            </thead>
            <tbody>
              {ob.sources.map((s) => (
                <tr key={s.sha256}>
                  <td style={{ fontWeight: 600 }}>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.name}</a> : s.name}</td>
                  <td><span className="tag tag-neutral">{s.kind.toUpperCase()}</span></td>
                  <td className="muted">{s.labelled_as}</td>
                  <td style={{ fontVariantNumeric: "tabular-nums" }}>{s.pages}</td>
                  <td className="mono faint" style={{ fontSize: 12 }} title={s.sha256}>{s.sha256.slice(0, 8)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
