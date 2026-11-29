"use client";

import { Check, Pencil, Plus, RotateCcw, Search, Sparkles, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { paletteName } from "@/lib/brand";
import type { ActivityEntry } from "@/lib/demo";
import {
  countFilteredRules,
  filterRulesByScopeAndQuery,
  updateRuleAtIndex,
  type RuleScopeKey,
} from "@/lib/memory-rules";
import type { BrandV2Patch, MasterBrand } from "@/lib/types";
import type { OpenEditor } from "./Dashboard";
import { TONE } from "./Overview";

type SaveV2Patch = (v2Patch: BrandV2Patch, summary?: string, actor?: string) => Promise<MasterBrand | null>;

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

export function MemoryPage({ brand, fileRuleCount, paused, onTogglePause, onSaveV2Patch, onAsk, activity }: Props) {
  const [scopeFilter, setScopeFilter] = useState<"all" | RuleScopeKey>("all");
  const [query, setQuery] = useState("");
  const [newScope, setNewScope] = useState<RuleScopeKey>("presentation_rules");
  const [newRuleText, setNewRuleText] = useState("");
  const [editing, setEditing] = useState<{ scope: RuleScopeKey; index: number } | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ msg: string; target: "add" | "rules" } | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);

  const ob = brand.onboarding;
  const lp = brand.learned_preferences;
  const presentationRules = lp.presentation_rules;
  const visualRules = lp.visual_edit_rules;
  const documentRules = lp.document_rules ?? [];
  const copyRules = lp.copywriting_rules ?? [];

  const scopeLists = useMemo<Record<RuleScopeKey, string[]>>(
    () => ({
      presentation_rules: presentationRules,
      visual_edit_rules: visualRules,
      document_rules: documentRules,
      copywriting_rules: copyRules,
    }),
    [presentationRules, visualRules, documentRules, copyRules],
  );

  useEffect(() => {
    setEditing(null);
    setEditDraft("");
    setEditError(null);
  }, [brand.brand_id]);

  useEffect(() => {
    if (editing && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editing]);

  const totalRules =
    presentationRules.length + visualRules.length + documentRules.length + copyRules.length;
  const pausedCount = presentationRules.filter((_, i) => paused[i]).length;
  const activeTotal = totalRules - pausedCount;

  const filteredByScope = useMemo(
    () => filterRulesByScopeAndQuery(scopeLists, { scopeFilter, query }),
    [scopeLists, scopeFilter, query],
  );
  const matchedCount = useMemo(() => countFilteredRules(filteredByScope), [filteredByScope]);
  const trimmedQuery = query.trim();
  const hasQuery = trimmedQuery.length > 0;

  const text = brand.visuals.colors.text_primary;
  const body = brand.visuals.typography.body_font;
  const kpis = [
    ["Active rules (4 scopes)", `${activeTotal} / ${totalRules}`],
    ["Avoid items", String(ob.avoid.colors.length + ob.avoid.fonts.length)],
    ["Confirmed fields", String(Object.values(ob.field_status).filter((s) => s === "confirmed").length)],
    ["Indexed sources", String(ob.sources.length)],
  ];

  const showToast = (msg: string, target: "add" | "rules" = "rules") => {
    setToast({ msg, target });
    window.setTimeout(() => setToast((cur) => (cur?.msg === msg && cur?.target === target ? null : cur)), 2600);
  };

  const startEdit = (scope: RuleScopeKey, index: number, currentText: string) => {
    setEditing({ scope, index });
    setEditDraft(currentText);
    setEditError(null);
  };

  const cancelEdit = () => {
    setEditing(null);
    setEditDraft("");
    setEditError(null);
  };

  const handleSaveEdit = async () => {
    if (!editing || saving) return;
    const { scope, index } = editing;
    const currentList = scopeLists[scope];
    const result = updateRuleAtIndex(currentList, index, editDraft);
    if (!result.ok) {
      setEditError(result.error);
      editInputRef.current?.focus();
      return;
    }

    if (result.next[index] === currentList[index]) {
      cancelEdit();
      return;
    }

    setSaving(true);
    setEditError(null);
    const saved = await onSaveV2Patch(
      { learned_preferences: { [scope]: result.next } },
      `updated rule in ${scope.replace(/_/g, " ")}.`,
    );
    setSaving(false);
    if (saved) {
      cancelEdit();
      const scopeLabel = SCOPES.find((s) => s.key === scope)?.short ?? scope;
      showToast(`Updated ${scopeLabel} rule`, "rules");
    } else {
      setEditError("Could not save rule changes. Try again.");
    }
  };

  const handleAddRule = async () => {
    const trimmed = newRuleText.trim();
    if (!trimmed) return;
    const current = [...scopeLists[newScope]];
    if (current.some((r) => r.trim().toLowerCase() === trimmed.toLowerCase())) {
      showToast("Rule already exists in this scope", "add");
      return;
    }
    const next = [...current, trimmed];
    setNewRuleText("");
    setSaving(true);
    const saved = await onSaveV2Patch(
      { learned_preferences: { [newScope]: next } },
      `added rule to ${newScope.replace(/_/g, " ")}.`,
    );
    setSaving(false);
    if (saved) showToast(`Saved rule to ${SCOPES.find((s) => s.key === newScope)?.short ?? newScope}`, "add");
  };

  const handleDeleteRule = async (scope: RuleScopeKey, idx: number) => {
    if (editing?.scope === scope) {
      cancelEdit();
    }
    const next = scopeLists[scope].filter((_, i) => i !== idx);
    setSaving(true);
    const saved = await onSaveV2Patch(
      { learned_preferences: { [scope]: next } },
      `removed rule from ${scope.replace(/_/g, " ")}.`,
    );
    setSaving(false);
    if (saved) showToast("Removed rule", "rules");
  };

  const baseVisibleScopes = scopeFilter === "all" ? SCOPES : SCOPES.filter((s) => s.key === scopeFilter);
  const visibleScopes = hasQuery
    ? baseVisibleScopes.filter((s) => filteredByScope[s.key].length > 0)
    : baseVisibleScopes;
  const activeScopeMeta = scopeFilter === "all" ? null : SCOPES.find((s) => s.key === scopeFilter) ?? null;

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
          {toast?.target === "add" && (
            <span className="bb-toast" role="status">
              <Check size={12} /> {toast.msg}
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
          <div>
            <div className="panel-title">Learned Rules (4 Scopes)</div>
            {hasQuery && (
              <div className="bb-section-sub">
                Showing {matchedCount} of {totalRules} rule{totalRules === 1 ? "" : "s"} matching “{trimmedQuery}”
              </div>
            )}
          </div>
          {toast?.target === "rules" && (
            <span className="bb-toast" role="status">
              <Check size={12} /> {toast.msg}
            </span>
          )}
        </div>

        <div className="memory-rules-toolbar" role="region" aria-label="Search and filter governance rules">
          <div className="memory-search-wrap">
            <Search size={14} className="memory-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="memory-search-input"
              aria-label="Search governance rules"
              placeholder="Search governance rules…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="plain memory-search-clear"
                aria-label="Clear search"
                onClick={() => setQuery("")}
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="seg memory-scope-seg" role="radiogroup" aria-label="Filter rule scopes">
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

        {hasQuery && matchedCount === 0 ? (
          <div className="memory-empty-state" role="status">
            <div className="memory-empty-ico" aria-hidden="true">
              <Search size={18} />
            </div>
            <div className="memory-empty-title">No matching governance rules</div>
            <p className="memory-empty-sub">
              {activeScopeMeta
                ? `No rules matched “${trimmedQuery}” in ${activeScopeMeta.label}.`
                : `No rules matched “${trimmedQuery}” across all 4 rule scopes.`}
            </p>
            <div className="memory-empty-actions">
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setQuery("")}>
                <RotateCcw size={13} aria-hidden="true" /> Clear search
              </button>
              {activeScopeMeta && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setScopeFilter("all")}
                >
                  Search all scopes
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="bb-stack" style={{ gap: 16 }}>
            {visibleScopes.map((scope) => {
              const matches = filteredByScope[scope.key];
              const fullCount = scopeLists[scope.key].length;
              return (
                <div key={scope.key} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className="eyebrow">{scope.label}</span>
                    <span className="tag tag-neutral tag-sm">
                      {hasQuery ? `${matches.length} / ${fullCount}` : fullCount}
                    </span>
                    <span className="faint" style={{ fontSize: 11.5 }}>{scope.desc}</span>
                  </div>
                  <div className="divided">
                    {matches.map(({ index, text: ruleText }) => {
                      const isPres = scope.key === "presentation_rules";
                      const off = isPres && !!paused[index];
                      const isEditing = editing?.scope === scope.key && editing.index === index;

                      if (isEditing) {
                        return (
                          <div className="memory-rule-editing" key={`${scope.key}-${index}`}>
                            <div className="memory-inline-row">
                              <input
                                ref={editInputRef}
                                type="text"
                                className="input memory-inline-input"
                                aria-label={`Edit ${scope.short} rule ${index + 1}`}
                                aria-invalid={editError ? true : undefined}
                                value={editDraft}
                                disabled={saving}
                                onChange={(e) => {
                                  setEditDraft(e.target.value);
                                  if (editError) setEditError(null);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    void handleSaveEdit();
                                  } else if (e.key === "Escape") {
                                    e.preventDefault();
                                    cancelEdit();
                                  }
                                }}
                              />
                              <div className="memory-inline-actions">
                                <button
                                  type="button"
                                  className="btn btn-dark btn-sm"
                                  disabled={saving}
                                  onClick={() => void handleSaveEdit()}
                                >
                                  <Check size={13} aria-hidden="true" /> {saving ? "Saving…" : "Save"}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  disabled={saving}
                                  onClick={cancelEdit}
                                >
                                  <X size={13} aria-hidden="true" /> Cancel
                                </button>
                              </div>
                            </div>
                            <div className="memory-inline-meta">
                              {editError ? (
                                <span className="memory-inline-error" role="alert">
                                  {editError}
                                </span>
                              ) : (
                                <span className="memory-inline-hint">
                                  Editing rule #{index + 1} in {scope.label} · Enter to save, Esc to cancel
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          className="memory-rule"
                          key={`${scope.key}-${index}`}
                          style={{ opacity: off ? 0.55 : 1 }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 600 }}>{ruleText}</div>
                            <div className="muted" style={{ fontSize: 12 }}>
                              {off ? "Paused — agents ignore this rule" : `Scope: ${scope.label}`}
                            </div>
                          </div>
                          <span className="tag tag-neutral">
                            {isPres ? (index < fileRuleCount ? "Onboarding" : "You") : scope.short}
                          </span>
                          {isPres ? (
                            <button
                              type="button"
                              className="plain switch"
                              role="switch"
                              aria-checked={!off}
                              aria-label={`${off ? "Resume" : "Pause"} presentation rule ${index + 1}`}
                              title={off ? "Resume" : "Pause"}
                              onClick={() => onTogglePause(index)}
                            >
                              <span />
                            </button>
                          ) : (
                            <span className="tag tag-accent-2 tag-sm">Active</span>
                          )}
                          <div className="memory-rule-actions">
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm memory-action-btn"
                              aria-label={`Edit ${scope.short} rule ${index + 1}`}
                              title="Edit rule"
                              disabled={saving}
                              onClick={() => startEdit(scope.key, index, ruleText)}
                            >
                              <Pencil size={13} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm memory-action-btn memory-action-delete"
                              aria-label={`Delete ${scope.short} rule ${index + 1}`}
                              title="Delete rule"
                              disabled={saving}
                              onClick={() => void handleDeleteRule(scope.key, index)}
                            >
                              <Trash2 size={13} aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    {!hasQuery && matches.length === 0 && (
                      <div className="muted" style={{ fontSize: 12.5, padding: "8px 0", borderTop: 0 }}>
                        No rules in {scope.label.toLowerCase()} yet.
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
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
