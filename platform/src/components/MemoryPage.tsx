import { Check, Plus, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { paletteName } from "@/lib/brand";
import type { ActivityEntry } from "@/lib/demo";
import type { BrandV2Patch, MasterBrand } from "@/lib/types";
import type { OpenEditor } from "./Dashboard";
import { TONE } from "./Overview";

type SaveV2Patch = (v2Patch: BrandV2Patch, summary?: string, actor?: string) => Promise<MasterBrand | null>;
type RuleScopeKey = "presentation_rules" | "visual_edit_rules" | "document_rules" | "copywriting_rules";

const SCOPES: Array<{ key: RuleScopeKey; short: string; label: string; desc: string }> = [
  { key: "presentation_rules", short: "Presentation", label: "Presentation & Slides", desc: "Slide layouts, color rationing & visual hierarchy" },
  { key: "visual_edit_rules", short: "Visual Edit", label: "Visual & Image AI", desc: "Photography lighting, Nano Banana edits & framing" },
  { key: "document_rules", short: "Documents", label: "Documents & Print", desc: "DIN 5008 / A4 offers, invoices & legal footers" },
  { key: "copywriting_rules", short: "Copywriting", label: "Copywriting & Voice", desc: "Register, terminology & banned clichés" },
];

interface Props {
  brand: MasterBrand;
  /** Rules with an index below this came in the brand file; the rest were added on the platform. */
  fileRuleCount: number;
  paused: Record<number, boolean>;
  onTogglePause: (i: number) => void;
  onEdit: OpenEditor;
  onSaveV2Patch: SaveV2Patch;
  onAsk: (q: string) => void;
  activity: ActivityEntry[];
}

export function MemoryPage({ brand, fileRuleCount, paused, onTogglePause, onEdit, onSaveV2Patch, onAsk, activity }: Props) {
  const [scopeFilter, setScopeFilter] = useState<"all" | RuleScopeKey>("all");
  const [newScope, setNewScope] = useState<RuleScopeKey>("presentation_rules");
  const [newRuleText, setNewRuleText] = useState("");
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const ob = brand.onboarding;
  const lp = brand.learned_preferences;
  const presentationRules = lp.presentation_rules;
  const visualRules = lp.visual_edit_rules;
  const documentRules = lp.document_rules ?? [];
  const copyRules = lp.copywriting_rules ?? [];

  const scopeLists: Record<RuleScopeKey, string[]> = {
    presentation_rules: presentationRules,
    visual_edit_rules: visualRules,
    document_rules: documentRules,
    copywriting_rules: copyRules,
  };

  const totalRules =
    presentationRules.length + visualRules.length + documentRules.length + copyRules.length;
  const pausedCount = presentationRules.filter((_, i) => paused[i]).length;
  const activeTotal = totalRules - pausedCount;

  const text = brand.visuals.colors.text_primary;
  const body = brand.visuals.typography.body_font;
  const kpis = [
    ["Active rules (4 scopes)", `${activeTotal} / ${totalRules}`],
    ["Avoid items", String(ob.avoid.colors.length + ob.avoid.fonts.length)],
    ["Confirmed fields", String(Object.values(ob.field_status).filter((s) => s === "confirmed").length)],
    ["Indexed sources", String(ob.sources.length)],
  ];

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2600);
  };

  const handleAddRule = async () => {
    const trimmed = newRuleText.trim();
    if (!trimmed) return;
    const current = [...scopeLists[newScope]];
    if (current.includes(trimmed)) return;
    const next = [...current, trimmed];
    setNewRuleText("");
    setSaving(true);
    const saved = await onSaveV2Patch(
      { learned_preferences: { [newScope]: next } },
      `added rule to ${newScope.replace(/_/g, " ")}.`,
    );
    setSaving(false);
    if (saved) showToast(`Saved rule to ${SCOPES.find((s) => s.key === newScope)?.short ?? newScope}`);
  };

  const handleDeleteRule = async (scope: RuleScopeKey, idx: number) => {
    const next = scopeLists[scope].filter((_, i) => i !== idx);
    setSaving(true);
    const saved = await onSaveV2Patch(
      { learned_preferences: { [scope]: next } },
      `removed rule from ${scope.replace(/_/g, " ")}.`,
    );
    setSaving(false);
    if (saved) showToast("Removed rule");
  };

  const visibleScopes = scopeFilter === "all" ? SCOPES : SCOPES.filter((s) => s.key === scopeFilter);

  return (
    <div className="page" data-screen-label="Memory">
      <section className="page-head">
        <div>
          <div className="sync-line">What every agent remembers about {brand.identity.name} · synced with master_brand.json &amp; Qontext</div>
          <h1>Memory</h1>
        </div>
        <button
          className="btn btn-secondary"
          onClick={() =>
            onAsk(
              `Audit all 4 rule scopes (presentation, visual_edit, document, copywriting) for ${brand.identity.name} and recommend any missing governance rules based on our brand identity.`,
            )
          }
        >
          <Sparkles size={13} /> Audit rules with Copilot
        </button>
      </section>

      <section className="kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
        {kpis.map(([label, value]) => (
          <div className="kpi" key={label} style={{ padding: "16px 20px" }}>
            <div className="eyebrow">{label}</div>
            <div className="kpi-value" style={{ fontSize: 26 }}>{value}</div>
          </div>
        ))}
      </section>

      {/* Quick Add Rule Bar across all 4 scopes */}
      <section className="panel" style={{ gap: 12 }}>
        <div className="bb-section-head">
          <div>
            <span className="panel-title">Add Governance Rule</span>
            <div className="bb-section-sub">Persist directly into any of the 4 learned_preferences rule scopes.</div>
          </div>
          {toast && (
            <span className="bb-toast">
              <Check size={12} /> {toast}
            </span>
          )}
        </div>
        <form
          style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
          onSubmit={(e) => {
            e.preventDefault();
            void handleAddRule();
          }}
        >
          <select
            className="input bb-input-rect"
            style={{ width: "auto", minWidth: 185 }}
            aria-label="Rule scope"
            value={newScope}
            onChange={(e) => setNewScope(e.target.value as RuleScopeKey)}
          >
            {SCOPES.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
          <input
            className="input bb-input-rect"
            style={{ flex: "1 1 280px" }}
            value={newRuleText}
            onChange={(e) => setNewRuleText(e.target.value)}
            placeholder="Write a crisp, enforceable rule for generation agents…"
            aria-label="New rule statement"
          />
          <button type="submit" className="btn btn-dark" disabled={saving || !newRuleText.trim()}>
            <Plus size={14} /> {saving ? "Saving…" : "Add rule"}
          </button>
        </form>
      </section>

      {/* 4-Scope Rules Manager */}
      <section className="panel" style={{ gap: 14 }}>
        <div className="bb-section-head">
          <div className="panel-title">Learned Rules (4 Scopes)</div>
          <div className="seg" role="radiogroup" aria-label="Filter rule scopes">
            <button
              type="button"
              role="radio"
              className="plain seg-opt"
              style={{ fontSize: 12, padding: "5px 12px" }}
              aria-checked={scopeFilter === "all"}
              onClick={() => setScopeFilter("all")}
            >
              All ({totalRules})
            </button>
            {SCOPES.map((s) => (
              <button
                key={s.key}
                type="button"
                role="radio"
                className="plain seg-opt"
                style={{ fontSize: 12, padding: "5px 12px" }}
                aria-checked={scopeFilter === s.key}
                onClick={() => setScopeFilter(s.key)}
              >
                {s.short} ({scopeLists[s.key].length})
              </button>
            ))}
          </div>
        </div>

        <div className="bb-stack" style={{ gap: 16 }}>
          {visibleScopes.map((scope) => {
            const list = scopeLists[scope.key];
            return (
              <div key={scope.key} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="eyebrow">{scope.label}</span>
                  <span className="tag tag-neutral tag-sm">{list.length}</span>
                  <span className="faint" style={{ fontSize: 11.5 }}>{scope.desc}</span>
                </div>
                <div className="divided">
                  {list.map((r, i) => {
                    const isPres = scope.key === "presentation_rules";
                    const off = isPres && !!paused[i];
                    return (
                      <div
                        className="memory-rule"
                        key={`${scope.key}-${i}`}
                        style={{ opacity: off ? 0.55 : 1 }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 600 }}>{r}</div>
                          <div className="muted" style={{ fontSize: 12 }}>
                            {off ? "Paused — agents ignore this rule" : `Scope: ${scope.label}`}
                          </div>
                        </div>
                        <span className="tag tag-neutral">
                          {isPres ? (i < fileRuleCount ? "Onboarding" : "You") : scope.short}
                        </span>
                        {isPres ? (
                          <button
                            className="plain switch"
                            role="switch"
                            aria-checked={!off}
                            title={off ? "Resume" : "Pause"}
                            onClick={() => onTogglePause(i)}
                          >
                            <span />
                          </button>
                        ) : (
                          <span className="tag tag-accent-2 tag-sm">Active</span>
                        )}
                        <div style={{ display: "flex", gap: 4 }}>
                          {isPres && (
                            <button
                              className="btn btn-ghost btn-sm"
                              onClick={() => onEdit(`learned_preferences.presentation_rules.${i}`, `Rule ${i + 1}`)}
                            >
                              Edit
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            aria-label={`Delete ${scope.short} rule ${i + 1}`}
                            disabled={saving}
                            onClick={() => void handleDeleteRule(scope.key, i)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {list.length === 0 && (
                    <div className="muted" style={{ fontSize: 12.5, padding: "8px 0", borderTop: 0 }}>
                      No rules in {scope.label.toLowerCase()} yet.
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="grid-2">
        <div className="panel" style={{ gap: 10 }}>
          <div className="panel-title">Avoid</div>
          <div className="divided">
            {[...new Set(ob.avoid.colors)].map((c, i) => (
              <div className="avoid-row" key={`${c}-${i}`}>
                <span className="dot" style={{ width: 18, height: 18, background: c }} />
                <b>{c}</b>
                <span className="muted" style={{ marginLeft: "auto" }}>Color{text ? ` · use ${paletteName(brand, text) ?? "text color"} ${text}` : ""}</span>
              </div>
            ))}
            {[...new Set(ob.avoid.fonts)].map((f, i) => (
              <div className="avoid-row" key={`${f}-${i}`}>
                <b>{f}</b>
                <span className="muted" style={{ marginLeft: "auto" }}>Font{body ? ` · use ${body}` : ""}</span>
              </div>
            ))}
            {!ob.avoid.colors.length && !ob.avoid.fonts.length && <div className="muted" style={{ fontSize: 13, borderTop: 0 }}>Nothing on the avoid list.</div>}
          </div>
        </div>

        <div className="panel" style={{ gap: 4 }}>
          <div className="panel-title" style={{ marginBottom: 6 }}>Recent learning &amp; Qontext sync</div>
          {activity.map((e, i) => (
            <div className="activity-row" key={i}>
              <span className="time">{e.time}</span>
              <span className="dot" style={{ background: TONE[e.tone] }} />
              <div><b>{e.agent}</b> <span style={{ color: "var(--color-neutral-800)" }}>{e.text}</span></div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
