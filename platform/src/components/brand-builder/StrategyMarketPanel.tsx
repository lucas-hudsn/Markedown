"use client";

import { Check, Pencil, Plus, Shield, Sparkles, Target, Trash2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import type {
  BrandV2Patch,
  BuyerPersona,
  CompetitorPositioning,
  MasterBrand,
  MessagingPillar,
} from "@/lib/types";

type SaveV2Patch = (v2Patch: BrandV2Patch, summary?: string, actor?: string) => Promise<MasterBrand | null>;

interface Props {
  brand: MasterBrand;
  onSaveV2Patch: SaveV2Patch;
  onAsk: (q: string) => void;
}

function slugId(raw: string, prefix: string): string {
  const clean = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return clean || `${prefix}-${Date.now()}`;
}

function ChipListField({
  label,
  items,
  placeholder,
  onChange,
}: {
  label: string;
  items: string[];
  placeholder: string;
  onChange: (next: string[]) => void;
}) {
  const [draft, setDraft] = useState("");

  const add = () => {
    const v = draft.trim();
    if (!v) return;
    if (!items.includes(v)) onChange([...items, v]);
    setDraft("");
  };

  return (
    <div className="field">
      <label>{label}</label>
      <div className="list-input" style={{ background: "var(--color-neutral-100)", borderRadius: 12, minHeight: 40 }}>
        {items.map((item, idx) => (
          <span className="pill" key={`${item}-${idx}`}>
            {item}
            <button
              type="button"
              className="plain"
              aria-label={`Remove ${item}`}
              onClick={() => onChange(items.filter((_, i) => i !== idx))}
            >
              ×
            </button>
          </span>
        ))}
        <input
          value={draft}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        {draft.trim() && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={add}>
            Add
          </button>
        )}
      </div>
    </div>
  );
}

const EMPTY_PERSONA: BuyerPersona = {
  persona_id: "",
  role_title: "",
  company_profile: "",
  pain_points: [],
  evaluation_metrics: [],
  objections: [],
};

const EMPTY_PILLAR: MessagingPillar = {
  pillar_id: "",
  title: "",
  value_claim: "",
  proof_points: [],
  example_metric: "",
};

const EMPTY_COMPETITOR: CompetitorPositioning = {
  competitor_or_status_quo: "",
  comparison_dimension: "",
  their_weakness: "",
  our_advantage: "",
  avoid_visual_cues: [],
};

export function StrategyMarketPanel({ brand, onSaveV2Patch, onAsk }: Props) {
  const [personas, setPersonas] = useState<BuyerPersona[]>(() => brand.identity.personas ?? []);
  const [pillars, setPillars] = useState<MessagingPillar[]>(() => brand.identity.messaging_pillars ?? []);
  const [competitors, setCompetitors] = useState<CompetitorPositioning[]>(
    () => brand.identity.competitor_positioning ?? [],
  );

  const [editingPersonaIdx, setEditingPersonaIdx] = useState<number | "new" | null>(null);
  const [personaDraft, setPersonaDraft] = useState<BuyerPersona>(EMPTY_PERSONA);

  const [editingPillarIdx, setEditingPillarIdx] = useState<number | "new" | null>(null);
  const [pillarDraft, setPillarDraft] = useState<MessagingPillar>(EMPTY_PILLAR);

  const [editingCompIdx, setEditingCompIdx] = useState<number | "new" | null>(null);
  const [compDraft, setCompDraft] = useState<CompetitorPositioning>(EMPTY_COMPETITOR);

  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);

  useEffect(() => {
    setPersonas(brand.identity.personas ?? []);
    setPillars(brand.identity.messaging_pillars ?? []);
    setCompetitors(brand.identity.competitor_positioning ?? []);
  }, [brand]);

  const showToast = (text: string, err = false) => {
    setToast({ text, err });
    window.setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 2800);
  };

  const persistSection = async (patch: BrandV2Patch, summary: string, successLabel: string) => {
    setSaving(true);
    const saved = await onSaveV2Patch(patch, summary);
    setSaving(false);
    if (saved) showToast(successLabel);
    else showToast("Could not persist update — try again.", true);
  };

  // --- Personas handlers
  const openNewPersona = () => {
    setPersonaDraft({ ...EMPTY_PERSONA });
    setEditingPersonaIdx("new");
  };
  const openEditPersona = (idx: number) => {
    setPersonaDraft(structuredClone(personas[idx]));
    setEditingPersonaIdx(idx);
  };
  const savePersona = async () => {
    const role = personaDraft.role_title.trim();
    if (!role) return;
    const item: BuyerPersona = {
      ...personaDraft,
      persona_id: personaDraft.persona_id.trim() || slugId(role, "persona"),
      role_title: role,
      company_profile: personaDraft.company_profile.trim(),
    };
    const next =
      editingPersonaIdx === "new"
        ? [...personas, item]
        : personas.map((p, i) => (i === editingPersonaIdx ? item : p));
    setPersonas(next);
    setEditingPersonaIdx(null);
    await persistSection(
      { identity: { personas: next } },
      `updated buyer personas (${next.length} defined).`,
      `Saved ${next.length} buyer persona${next.length === 1 ? "" : "s"}`,
    );
  };
  const deletePersona = async (idx: number) => {
    const next = personas.filter((_, i) => i !== idx);
    setPersonas(next);
    if (editingPersonaIdx === idx) setEditingPersonaIdx(null);
    await persistSection(
      { identity: { personas: next } },
      `removed buyer persona (${next.length} remaining).`,
      "Removed buyer persona",
    );
  };

  // --- Messaging Pillars handlers
  const openNewPillar = () => {
    setPillarDraft({ ...EMPTY_PILLAR });
    setEditingPillarIdx("new");
  };
  const openEditPillar = (idx: number) => {
    setPillarDraft(structuredClone(pillars[idx]));
    setEditingPillarIdx(idx);
  };
  const savePillar = async () => {
    const title = pillarDraft.title.trim();
    if (!title) return;
    const item: MessagingPillar = {
      ...pillarDraft,
      pillar_id: pillarDraft.pillar_id.trim() || slugId(title, "pillar"),
      title,
      value_claim: pillarDraft.value_claim.trim(),
      example_metric: pillarDraft.example_metric.trim(),
    };
    const next =
      editingPillarIdx === "new"
        ? [...pillars, item]
        : pillars.map((p, i) => (i === editingPillarIdx ? item : p));
    setPillars(next);
    setEditingPillarIdx(null);
    await persistSection(
      { identity: { messaging_pillars: next } },
      `updated messaging pillars (${next.length} defined).`,
      `Saved ${next.length} messaging pillar${next.length === 1 ? "" : "s"}`,
    );
  };
  const deletePillar = async (idx: number) => {
    const next = pillars.filter((_, i) => i !== idx);
    setPillars(next);
    if (editingPillarIdx === idx) setEditingPillarIdx(null);
    await persistSection(
      { identity: { messaging_pillars: next } },
      `removed messaging pillar (${next.length} remaining).`,
      "Removed messaging pillar",
    );
  };

  // --- Competitor Positioning handlers
  const openNewComp = () => {
    setCompDraft({ ...EMPTY_COMPETITOR });
    setEditingCompIdx("new");
  };
  const openEditComp = (idx: number) => {
    setCompDraft(structuredClone(competitors[idx]));
    setEditingCompIdx(idx);
  };
  const saveComp = async () => {
    const name = compDraft.competitor_or_status_quo.trim();
    if (!name) return;
    const item: CompetitorPositioning = {
      ...compDraft,
      competitor_or_status_quo: name,
      comparison_dimension: compDraft.comparison_dimension.trim(),
      their_weakness: compDraft.their_weakness.trim(),
      our_advantage: compDraft.our_advantage.trim(),
    };
    const next =
      editingCompIdx === "new"
        ? [...competitors, item]
        : competitors.map((c, i) => (i === editingCompIdx ? item : c));
    setCompetitors(next);
    setEditingCompIdx(null);
    await persistSection(
      { identity: { competitor_positioning: next } },
      `updated competitor positioning (${next.length} comparisons).`,
      `Saved ${next.length} competitive comparison${next.length === 1 ? "" : "s"}`,
    );
  };
  const deleteComp = async (idx: number) => {
    const next = competitors.filter((_, i) => i !== idx);
    setCompetitors(next);
    if (editingCompIdx === idx) setEditingCompIdx(null);
    await persistSection(
      { identity: { competitor_positioning: next } },
      `removed competitor comparison (${next.length} remaining).`,
      "Removed competitor comparison",
    );
  };

  return (
    <div className="bb-stack">
      {toast && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <span className={`bb-toast ${toast.err ? "bb-toast-err" : ""}`}>
            <Check size={12} /> {toast.text}
          </span>
        </div>
      )}

      {/* 1. Buyer Personas */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Users size={15} />
              <span className="panel-title">Buyer Personas</span>
              <span className="tag tag-neutral">{personas.length}</span>
            </div>
            <div className="bb-section-sub">
              Decision-makers, pain points, evaluation metrics, and objections that shape every deck and offer.
            </div>
          </div>
          <div className="bb-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                onAsk(
                  `Draft 2–3 concrete B2B buyer personas for ${brand.identity.name} (audience: ${brand.identity.target_audience ?? "infer from sources"}) including role_title, company_profile, pain_points, evaluation_metrics, and objections, and save them into identity.personas in master_brand.json.`,
                )
              }
            >
              <Sparkles size={13} /> Draft with Copilot
            </button>
            <button type="button" className="btn btn-dark btn-sm" onClick={openNewPersona} disabled={saving}>
              <Plus size={13} /> Add persona
            </button>
          </div>
        </div>

        {editingPersonaIdx !== null && (
          <div className="bb-card bb-card-white" style={{ gap: 12 }}>
            <div className="eyebrow">
              {editingPersonaIdx === "new" ? "New buyer persona" : "Edit buyer persona"}
            </div>
            <div className="bb-form-grid">
              <div className="field">
                <label>Role title *</label>
                <input
                  className="input bb-input-rect"
                  value={personaDraft.role_title}
                  placeholder="e.g. Head of Strategic Procurement"
                  onChange={(e) => setPersonaDraft({ ...personaDraft, role_title: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Company profile</label>
                <input
                  className="input bb-input-rect"
                  value={personaDraft.company_profile}
                  placeholder="e.g. Mid-market DACH OEMs (200–2,000 employees)"
                  onChange={(e) => setPersonaDraft({ ...personaDraft, company_profile: e.target.value })}
                />
              </div>
            </div>
            <ChipListField
              label="Pain points (Enter to add)"
              items={personaDraft.pain_points}
              placeholder="e.g. Unreliable delivery dates stalling assembly"
              onChange={(pain_points) => setPersonaDraft({ ...personaDraft, pain_points })}
            />
            <ChipListField
              label="Evaluation metrics (Enter to add)"
              items={personaDraft.evaluation_metrics}
              placeholder="e.g. On-time delivery ≥ 98%"
              onChange={(evaluation_metrics) => setPersonaDraft({ ...personaDraft, evaluation_metrics })}
            />
            <ChipListField
              label="Common objections (Enter to add)"
              items={personaDraft.objections}
              placeholder="e.g. Supplier switching risks incoming QA"
              onChange={(objections) => setPersonaDraft({ ...personaDraft, objections })}
            />
            <div className="inline-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setEditingPersonaIdx(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-dark btn-sm"
                disabled={saving || !personaDraft.role_title.trim()}
                onClick={() => void savePersona()}
              >
                {saving ? "Saving…" : "Save persona"}
              </button>
            </div>
          </div>
        )}

        {personas.length > 0 ? (
          <div className="bb-cards-grid">
            {personas.map((p, idx) => (
              <article className="bb-card" key={`${p.persona_id}-${idx}`}>
                <div className="bb-card-head">
                  <div>
                    <div className="bb-card-title">{p.role_title}</div>
                    {p.company_profile && (
                      <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                        {p.company_profile}
                      </div>
                    )}
                  </div>
                  <div className="bb-actions" style={{ gap: 2, flexWrap: "nowrap" }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Edit ${p.role_title}`}
                      onClick={() => openEditPersona(idx)}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Delete ${p.role_title}`}
                      onClick={() => void deletePersona(idx)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {p.pain_points.length > 0 && (
                  <div className="bb-sub-block">
                    <span className="eyebrow">Pain points</span>
                    <ul className="bb-bullet-list">
                      {p.pain_points.map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {p.evaluation_metrics.length > 0 && (
                  <div className="bb-sub-block">
                    <span className="eyebrow">Evaluation metrics</span>
                    <div className="chips">
                      {p.evaluation_metrics.map((m, i) => (
                        <span className="tag tag-accent-2" key={i}>
                          {m}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {p.objections.length > 0 && (
                  <div className="bb-sub-block">
                    <span className="eyebrow">Objections</span>
                    <ul className="bb-bullet-list">
                      {p.objections.map((o, i) => (
                        <li key={i}>{o}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="bb-empty">
            <span>No buyer personas defined yet. Add 2–3 key buyer roles to sharpen headlines and objection handling.</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={openNewPersona}>
              <Plus size={13} /> Create first persona
            </button>
          </div>
        )}
      </section>

      {/* 2. Messaging Pillars */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Target size={15} />
              <span className="panel-title">Messaging Pillars</span>
              <span className="tag tag-neutral">{pillars.length}</span>
            </div>
            <div className="bb-section-sub">
              Core value claims anchored in verifiable metrics and concrete proof points.
            </div>
          </div>
          <div className="bb-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                onAsk(
                  `Draft 3 crisp, evidence-backed messaging pillars for ${brand.identity.name} with title, value_claim, proof_points, and a concrete example_metric (zero marketing clichés), and save them into identity.messaging_pillars.`,
                )
              }
            >
              <Sparkles size={13} /> Draft with Copilot
            </button>
            <button type="button" className="btn btn-dark btn-sm" onClick={openNewPillar} disabled={saving}>
              <Plus size={13} /> Add pillar
            </button>
          </div>
        </div>

        {editingPillarIdx !== null && (
          <div className="bb-card bb-card-white" style={{ gap: 12 }}>
            <div className="eyebrow">
              {editingPillarIdx === "new" ? "New messaging pillar" : "Edit messaging pillar"}
            </div>
            <div className="bb-form-grid">
              <div className="field">
                <label>Pillar title *</label>
                <input
                  className="input bb-input-rect"
                  value={pillarDraft.title}
                  placeholder="e.g. Micron-Level CNC Repeatability"
                  onChange={(e) => setPillarDraft({ ...pillarDraft, title: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Headline metric</label>
                <input
                  className="input bb-input-rect"
                  value={pillarDraft.example_metric}
                  placeholder="e.g. ± 0.01 mm or 99.8% OTD"
                  onChange={(e) => setPillarDraft({ ...pillarDraft, example_metric: e.target.value })}
                />
              </div>
            </div>
            <div className="field">
              <label>Value claim</label>
              <textarea
                className="input bb-textarea"
                value={pillarDraft.value_claim}
                placeholder="One crisp sentence explaining the concrete customer outcome…"
                onChange={(e) => setPillarDraft({ ...pillarDraft, value_claim: e.target.value })}
              />
            </div>
            <ChipListField
              label="Verifiable proof points (Enter to add)"
              items={pillarDraft.proof_points}
              placeholder="e.g. Zeiss Contura 3D CMM first-article protocol on every lot"
              onChange={(proof_points) => setPillarDraft({ ...pillarDraft, proof_points })}
            />
            <div className="inline-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setEditingPillarIdx(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-dark btn-sm"
                disabled={saving || !pillarDraft.title.trim()}
                onClick={() => void savePillar()}
              >
                {saving ? "Saving…" : "Save pillar"}
              </button>
            </div>
          </div>
        )}

        {pillars.length > 0 ? (
          <div className="bb-cards-grid">
            {pillars.map((pl, idx) => (
              <article className="bb-card" key={`${pl.pillar_id}-${idx}`}>
                <div className="bb-card-head">
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <div className="bb-card-title">{pl.title}</div>
                    {pl.example_metric && (
                      <span className="tag tag-accent mono" style={{ alignSelf: "flex-start" }}>
                        {pl.example_metric}
                      </span>
                    )}
                  </div>
                  <div className="bb-actions" style={{ gap: 2, flexWrap: "nowrap" }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Edit ${pl.title}`}
                      onClick={() => openEditPillar(idx)}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Delete ${pl.title}`}
                      onClick={() => void deletePillar(idx)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
                {pl.value_claim && (
                  <p style={{ fontSize: 13, color: "var(--color-neutral-800)" }}>{pl.value_claim}</p>
                )}
                {pl.proof_points.length > 0 && (
                  <div className="bb-sub-block">
                    <span className="eyebrow">Proof points</span>
                    <ul className="bb-bullet-list">
                      {pl.proof_points.map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="bb-empty">
            <span>No messaging pillars configured yet. Add 3 proof-backed pillars for decks and battlecards.</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={openNewPillar}>
              <Plus size={13} /> Add first pillar
            </button>
          </div>
        )}
      </section>

      {/* 3. Competitor Positioning */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Shield size={15} />
              <span className="panel-title">Competitor Positioning</span>
              <span className="tag tag-neutral">{competitors.length}</span>
            </div>
            <div className="bb-section-sub">
              How {brand.identity.name} differentiates against competitors or status-quo alternatives — including visual cues to avoid.
            </div>
          </div>
          <div className="bb-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                onAsk(
                  `Draft 2–3 competitive positioning comparisons for ${brand.identity.name} (competitor_or_status_quo, comparison_dimension, their_weakness, our_advantage, avoid_visual_cues) and save them into identity.competitor_positioning.`,
                )
              }
            >
              <Sparkles size={13} /> Draft with Copilot
            </button>
            <button type="button" className="btn btn-dark btn-sm" onClick={openNewComp} disabled={saving}>
              <Plus size={13} /> Add comparison
            </button>
          </div>
        </div>

        {editingCompIdx !== null && (
          <div className="bb-card bb-card-white" style={{ gap: 12 }}>
            <div className="eyebrow">
              {editingCompIdx === "new" ? "New competitive comparison" : "Edit competitive comparison"}
            </div>
            <div className="bb-form-grid">
              <div className="field">
                <label>Competitor or status quo *</label>
                <input
                  className="input bb-input-rect"
                  value={compDraft.competitor_or_status_quo}
                  placeholder="e.g. Conventional Job Shops"
                  onChange={(e) => setCompDraft({ ...compDraft, competitor_or_status_quo: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Comparison dimension</label>
                <input
                  className="input bb-input-rect"
                  value={compDraft.comparison_dimension}
                  placeholder="e.g. Machining Tolerance & Metrology"
                  onChange={(e) => setCompDraft({ ...compDraft, comparison_dimension: e.target.value })}
                />
              </div>
            </div>
            <div className="bb-form-grid">
              <div className="field">
                <label>Their weakness</label>
                <textarea
                  className="input bb-textarea"
                  value={compDraft.their_weakness}
                  placeholder="Where the status quo breaks down for buyers…"
                  onChange={(e) => setCompDraft({ ...compDraft, their_weakness: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Our advantage</label>
                <textarea
                  className="input bb-textarea"
                  value={compDraft.our_advantage}
                  placeholder="Verifiable advantage we deliver instead…"
                  onChange={(e) => setCompDraft({ ...compDraft, our_advantage: e.target.value })}
                />
              </div>
            </div>
            <ChipListField
              label="Avoid visual cues (Enter to add)"
              items={compDraft.avoid_visual_cues}
              placeholder="e.g. neon blue glow, generic SaaS gradients, #2F6BFF"
              onChange={(avoid_visual_cues) => setCompDraft({ ...compDraft, avoid_visual_cues })}
            />
            <div className="inline-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setEditingCompIdx(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-dark btn-sm"
                disabled={saving || !compDraft.competitor_or_status_quo.trim()}
                onClick={() => void saveComp()}
              >
                {saving ? "Saving…" : "Save comparison"}
              </button>
            </div>
          </div>
        )}

        {competitors.length > 0 ? (
          <div className="bb-cards-grid">
            {competitors.map((c, idx) => (
              <article className="bb-card" key={`${c.competitor_or_status_quo}-${idx}`}>
                <div className="bb-card-head">
                  <div>
                    <div className="bb-card-title">{c.competitor_or_status_quo}</div>
                    {c.comparison_dimension && (
                      <span className="tag tag-neutral" style={{ marginTop: 4 }}>
                        {c.comparison_dimension}
                      </span>
                    )}
                  </div>
                  <div className="bb-actions" style={{ gap: 2, flexWrap: "nowrap" }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Edit ${c.competitor_or_status_quo}`}
                      onClick={() => openEditComp(idx)}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Delete ${c.competitor_or_status_quo}`}
                      onClick={() => void deleteComp(idx)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {c.their_weakness && (
                  <div className="bb-sub-block">
                    <span className="eyebrow">Their weakness</span>
                    <p style={{ fontSize: 12.5, color: "var(--color-neutral-800)" }}>{c.their_weakness}</p>
                  </div>
                )}

                {c.our_advantage && (
                  <div className="bb-sub-block">
                    <span className="eyebrow" style={{ color: "var(--color-accent-2-700)" }}>
                      Our advantage
                    </span>
                    <p style={{ fontSize: 12.5, color: "var(--color-text)", fontWeight: 500 }}>{c.our_advantage}</p>
                  </div>
                )}

                {c.avoid_visual_cues.length > 0 && (
                  <div className="bb-sub-block">
                    <span className="eyebrow">Avoid visual cues</span>
                    <div className="chips">
                      {c.avoid_visual_cues.map((cue, i) => (
                        <span className="tag tag-accent" key={i}>
                          <s>{cue}</s>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="bb-empty">
            <span>No competitive whitespace documented yet. Map status-quo weaknesses so copy stays sharp.</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={openNewComp}>
              <Plus size={13} /> Add comparison
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
