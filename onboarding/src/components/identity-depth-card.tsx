"use client";

import { useEffect, useId, useRef, useState } from "react";
import type {
  BrandCompanyProfile,
  BrandCompetitorPositioning,
  BrandCompletenessReport,
  BrandDensity,
  BrandEnrichment,
  BrandFlagshipOffering,
  BrandLegalMetadata,
  BrandMessagingPillar,
  BrandPersona,
  BrandStyleArchetype,
  BrandVoiceProfile,
  Session,
} from "@/lib/types";

type TabId = "voice" | "personas" | "pillars" | "competitors" | "company" | "offerings" | "rules";

const ARCHETYPES: Array<{ id: BrandStyleArchetype; label: string; desc: string }> = [
  { id: "swiss-editorial-specimen", label: "Swiss Editorial", desc: "0px geometry, flat planes, precision grids" },
  { id: "minimal-technical", label: "Minimal Technical", desc: "Crisp 8px cards, technical clarity" },
  { id: "editorial-warm", label: "Editorial Warm", desc: "Soft 14px frames, warm typography" },
  { id: "bold-modern", label: "Bold Modern", desc: "High-impact display contrast & energy" },
];

const DENSITIES: Array<{ id: BrandDensity; label: string }> = [
  { id: "airy", label: "Airy" },
  { id: "balanced", label: "Balanced" },
  { id: "compact", label: "Compact" },
];

const TABS: Array<{ id: TabId; label: string; pillar: string }> = [
  { id: "voice", label: "Voice & Story", pillar: "voice_messaging_proofs" },
  { id: "personas", label: "Personas", pillar: "target_market_icp" },
  { id: "pillars", label: "Messaging Pillars", pillar: "voice_messaging_proofs" },
  { id: "competitors", label: "Competitors", pillar: "target_market_icp" },
  { id: "company", label: "Company & Legal", pillar: "core_identity" },
  { id: "offerings", label: "Offerings", pillar: "core_identity" },
  { id: "rules", label: "4-Scope Rules", pillar: "guardrails_constraints" },
];

const DEFAULT_VOICE: BrandVoiceProfile = {
  formality: 4,
  technicality: 4,
  boldness: 3,
  warmth: 2,
  preferred_vocabulary: [],
  banned_phrases: ["synergy", "world-class", "cutting-edge", "seamlessly", "game-changer"],
  grammar_and_mechanics: [],
  sample_rewrites: [],
};

const splitList = (raw: string) =>
  raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);

const splitLines = (raw: string) =>
  raw
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

function DepthEmptyState(props: {
  eyebrow: string;
  title: string;
  description: string;
  addLabel: string;
  disabled: boolean;
  working: boolean;
  onAutoFill: () => void;
  onAddFirst: () => void;
}) {
  return (
    <div className="depth-empty">
      <span className="eyebrow">{props.eyebrow}</span>
      <h5>{props.title}</h5>
      <p>{props.description}</p>
      <div className="depth-empty-actions">
        <button type="button" className="primary" disabled={props.disabled} onClick={props.onAutoFill}>
          {props.working ? "Auto-filling with Gemini…" : "✦ Auto-fill with Gemini"}
        </button>
        <button type="button" disabled={props.disabled} onClick={props.onAddFirst}>
          {props.addLabel}
        </button>
      </div>
    </div>
  );
}

export function IdentityDepthCard(props: {
  session: Session;
  busy: boolean;
  onUpdate: (session: Session, say?: string[]) => void;
}) {
  const { session, onUpdate } = props;
  const baseId = useId();
  const tabRefs = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});
  const [completeness, setCompleteness] = useState<BrandCompletenessReport | null>(null);
  const [draft, setDraft] = useState<BrandEnrichment>(session.enrichment ?? {});
  const [tab, setTab] = useState<TabId>("voice");
  const [working, setWorking] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setDraft(session.enrichment ?? {});
    setDirty(false);
  }, [session.id, session.enrichment]);

  useEffect(() => {
    let alive = true;
    fetch(`/api/enrich?sessionId=${encodeURIComponent(session.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { completeness?: BrandCompletenessReport } | null) => {
        if (alive && d?.completeness) setCompleteness(d.completeness);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [session.id, session.updated_at, session.rule_set_version]);

  const callEnrich = async (
    label: string,
    payload: { action: "synthesize" | "save" | "confirm"; pillar?: string; patch?: Partial<BrandEnrichment> },
  ) => {
    setWorking(label);
    setErr(null);
    setFeedback(null);
    try {
      const res = await fetch("/api/enrich", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.id, ...payload }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? res.statusText);
      if (data.completeness) setCompleteness(data.completeness as BrandCompletenessReport);
      if (data.session) {
        const nextSession = data.session as Session;
        setDraft(nextSession.enrichment ?? {});
        setDirty(false);
        onUpdate(nextSession, data.say as string[] | undefined);
      }
      if (payload.action === "save") setFeedback("Saved edits to master_brand.json.");
      else if (payload.action === "confirm") setFeedback("Confirmed brand depth sections.");
      else if (Array.isArray(data.say) && data.say[0]) setFeedback(String(data.say[0]));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setWorking(null);
    }
  };

  const patchLocal = (patch: Partial<BrandEnrichment>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  };

  const voice: BrandVoiceProfile = { ...DEFAULT_VOICE, ...(draft.voice_profile ?? {}) };
  const company: BrandCompanyProfile = {
    legal_name: session.company?.name ?? "",
    headquarters: "",
    brand_values: [],
    certifications: [],
    flagship_offerings: [],
    ...(draft.company_profile ?? {}),
  };
  const legal: BrandLegalMetadata = { ...(draft.legal ?? {}) };
  const personas: BrandPersona[] = draft.personas ?? [];
  const pillars: BrandMessagingPillar[] = draft.messaging_pillars ?? [];
  const competitors: BrandCompetitorPositioning[] = draft.competitor_positioning ?? [];
  const prov = draft.provenance ?? {};
  const unconfirmedCount = Object.values(prov).filter((v) => v === "ai_synthesized" || v === "derived").length;
  const activeTabMeta = TABS.find((t) => t.id === tab)!;
  const disabled = props.busy || !!working;
  const offerings = company.flagship_offerings ?? [];

  const tabCounts: Partial<Record<TabId, number>> = {
    personas: personas.length,
    pillars: pillars.length,
    competitors: competitors.length,
    offerings: offerings.length,
  };

  const tabButtonId = (id: TabId) => `${baseId}-tab-${id}`;
  const tabPanelId = (id: TabId) => `${baseId}-panel-${id}`;

  const selectTab = (nextId: TabId, moveFocus = false) => {
    setTab(nextId);
    if (moveFocus) {
      tabRefs.current[nextId]?.focus();
    }
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight") nextIndex = (index + 1) % TABS.length;
    else if (e.key === "ArrowLeft") nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = TABS.length - 1;
    if (nextIndex === null) return;
    e.preventDefault();
    selectTab(TABS[nextIndex].id, true);
  };

  const addPersona = () =>
    patchLocal({
      personas: [
        ...personas,
        {
          persona_id: `persona-${personas.length + 1}`,
          role_title: "",
          company_profile: "",
          pain_points: [],
          evaluation_metrics: [],
          objections: [],
        },
      ],
    });

  const addPillar = () =>
    patchLocal({
      messaging_pillars: [
        ...pillars,
        { pillar_id: `pillar-${pillars.length + 1}`, title: "", value_claim: "", proof_points: [], example_metric: "" },
      ],
    });

  const addCompetitor = () =>
    patchLocal({
      competitor_positioning: [
        ...competitors,
        { competitor_or_status_quo: "", comparison_dimension: "", their_weakness: "", our_advantage: "", avoid_visual_cues: [] },
      ],
    });

  const addOffering = () =>
    patchLocal({
      company_profile: {
        ...company,
        flagship_offerings: [
          ...offerings,
          { offering_id: `offering-${offerings.length + 1}`, name: "", key_specs: [] },
        ],
      },
    });

  const updatePersona = (idx: number, patch: Partial<BrandPersona>) => {
    const next = personas.map((p, i) => (i === idx ? { ...p, ...patch } : p));
    patchLocal({ personas: next });
  };
  const updatePillar = (idx: number, patch: Partial<BrandMessagingPillar>) => {
    const next = pillars.map((p, i) => (i === idx ? { ...p, ...patch } : p));
    patchLocal({ messaging_pillars: next });
  };
  const updateCompetitor = (idx: number, patch: Partial<BrandCompetitorPositioning>) => {
    const next = competitors.map((c, i) => (i === idx ? { ...c, ...patch } : c));
    patchLocal({ competitor_positioning: next });
  };
  const updateOffering = (idx: number, patch: Partial<BrandFlagshipOffering>) => {
    const next = (company.flagship_offerings ?? []).map((o, i) => (i === idx ? { ...o, ...patch } : o));
    patchLocal({ company_profile: { ...company, flagship_offerings: next } });
  };

  return (
    <section className={`card ${!session.enrichment && session.step === "done" ? "now" : "past"}`}>
      <header>
        <span className="num" aria-hidden>
          ◈
        </span>
        <h2>Identity &amp; Depth</h2>
        <div className="card-aside">
          {completeness ? (
            <span className={`depth-badge ${completeness.market_ready ? "ok" : "warn"}`}>
              {completeness.overall_score}% · {completeness.market_ready ? "Market Ready" : "Needs Depth"}
            </span>
          ) : (
            <span className="count">markedown.brand/v2.0</span>
          )}
        </div>
      </header>

      {/* 6-Pillar Live Completeness Meter */}
      {completeness && (
        <div className="depth-meter">
          <div className="depth-meter-top">
            <div>
              <strong>6-Pillar Brand Readiness</strong>
              <p className="hint" style={{ marginTop: 2 }}>
                Scenario: <code>{completeness.arrival_scenario}</code>
                {completeness.blocking_gaps.length > 0
                  ? ` · ${completeness.blocking_gaps.length} gap${completeness.blocking_gaps.length === 1 ? "" : "s"} to close`
                  : " · Ready for presentation & document generation"}
              </p>
            </div>
            <div className="depth-score-big">{completeness.overall_score}%</div>
          </div>
          <div className="depth-pillars">
            {completeness.pillars.map((p) => (
              <div className={`depth-pillar ${p.status}`} key={p.pillar_id} title={p.missing_signals.join("\n") || "Complete"}>
                <div className="depth-pillar-head">
                  <span>{p.label}</span>
                  <b>{p.score}%</b>
                </div>
                <div className="depth-bar">
                  <i style={{ width: `${p.score}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 1-click Gemini Synthesis & Confirm Controls */}
      <div className="row" style={{ marginTop: 14 }}>
        <button
          type="button"
          className="primary"
          disabled={disabled}
          onClick={() => callEnrich("Synthesizing deep brand profile with Gemini…", { action: "synthesize" })}
        >
          {working?.startsWith("Synthesizing") ? working : "✦ Synthesize Deep Brand Profile with Gemini"}
        </button>
        {dirty && (
          <button type="button" disabled={disabled} onClick={() => callEnrich("Saving edits…", { action: "save", patch: draft })}>
            Save changes
          </button>
        )}
        {unconfirmedCount > 0 && (
          <button type="button" disabled={disabled} onClick={() => callEnrich("Confirming all…", { action: "confirm", patch: dirty ? draft : undefined })}>
            Confirm all ({unconfirmedCount})
          </button>
        )}
      </div>
      <div role="alert" aria-atomic="true">
        {err && <div className="alert" style={{ marginTop: 10 }}>{err}</div>}
      </div>
      <div role="status" aria-live="polite" aria-atomic="true">
        {feedback && <p className="note" style={{ marginTop: 10 }}>{feedback}</p>}
      </div>

      {/* Tactile Style Archetype & Density Selector */}
      <div className="depth-section">
        <div className="depth-section-head">
          <h4>Style Archetype &amp; Density</h4>
          <div className="provider-toggle" role="radiogroup" aria-label="Layout density">
            {DENSITIES.map((d) => (
              <button
                key={d.id}
                type="button"
                role="radio"
                aria-checked={(draft.density ?? "balanced") === d.id}
                disabled={disabled}
                onClick={() => {
                  patchLocal({ density: d.id });
                  void callEnrich("Saving density…", { action: "save", patch: { density: d.id } });
                }}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
        <div className="depth-archetypes">
          {ARCHETYPES.map((a) => {
            const active = draft.style_archetype === a.id;
            return (
              <button
                key={a.id}
                type="button"
                aria-pressed={active}
                className={`depth-arch ${active ? "active" : ""}`}
                disabled={disabled}
                onClick={() => {
                  patchLocal({ style_archetype: a.id });
                  void callEnrich("Saving archetype…", { action: "save", patch: { style_archetype: a.id } });
                }}
              >
                <strong>{a.label}</strong>
                <span>{a.desc}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tabbed Deep Brand Drawers (WAI-ARIA Tabs Pattern with roving focus) */}
      <div className="depth-tabs" role="tablist" aria-label="Brand depth sections" aria-orientation="horizontal">
        {TABS.map((t, idx) => {
          const selected = tab === t.id;
          const itemCount = tabCounts[t.id];
          return (
            <button
              key={t.id}
              ref={(el) => {
                tabRefs.current[t.id] = el;
              }}
              id={tabButtonId(t.id)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={tabPanelId(t.id)}
              tabIndex={selected ? 0 : -1}
              className={`depth-tab ${selected ? "active" : ""}`}
              onClick={() => selectTab(t.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
            >
              <span>{t.label}</span>
              {typeof itemCount === "number" && itemCount > 0 && (
                <span className="depth-tab-count" aria-label={`${itemCount} ${itemCount === 1 ? "item" : "items"}`}>
                  {itemCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div
        id={tabPanelId(tab)}
        role="tabpanel"
        aria-labelledby={tabButtonId(tab)}
        tabIndex={0}
        className="depth-drawer"
      >
        <div className="depth-drawer-bar">
          <span className="count">
            {activeTabMeta.label}
            {prov[tab === "voice" ? "voice_profile" : tab === "pillars" ? "messaging_pillars" : tab === "competitors" ? "competitor_positioning" : tab === "company" ? "company_profile" : tab] && (
              <> · <em>{prov[tab === "voice" ? "voice_profile" : tab === "pillars" ? "messaging_pillars" : tab === "competitors" ? "competitor_positioning" : tab === "company" ? "company_profile" : tab]?.replace(/_/g, " ")}</em></>
            )}
          </span>
          <div style={{ display: "flex", gap: 10 }}>
            <button
              type="button"
              className="link"
              disabled={disabled}
              onClick={() =>
                callEnrich(`Regenerating ${activeTabMeta.label}…`, {
                  action: "synthesize",
                  pillar: activeTabMeta.pillar,
                })
              }
            >
              Regenerate pillar
            </button>
            <button
              type="button"
              className="link"
              disabled={disabled}
              onClick={() =>
                callEnrich(`Confirming ${activeTabMeta.label}…`, {
                  action: "confirm",
                  pillar: activeTabMeta.pillar,
                  patch: dirty ? draft : undefined,
                })
              }
            >
              Confirm pillar
            </button>
          </div>
        </div>

        {/* TAB 1: Voice & Story */}
        {tab === "voice" && (
          <div className="depth-grid">
            <div className="depth-field">
              <label>Tagline</label>
              <input
                value={draft.tagline ?? ""}
                placeholder="One line that captures what you stand for"
                onChange={(e) => patchLocal({ tagline: e.target.value })}
              />
            </div>
            <div className="depth-field">
              <label>Target Audience</label>
              <input
                value={draft.target_audience ?? ""}
                placeholder="Primary buyers & decision makers"
                onChange={(e) => patchLocal({ target_audience: e.target.value })}
              />
            </div>
            <div className="depth-field full">
              <label>Mission</label>
              <textarea
                rows={2}
                value={draft.mission ?? ""}
                placeholder="What your company builds or delivers and for whom"
                onChange={(e) => patchLocal({ mission: e.target.value })}
              />
            </div>

            <div className="depth-sliders full">
              {(
                [
                  ["formality", "Formality", "Conversational", "Institutional"],
                  ["technicality", "Technicality", "Plain Outcome", "Deep Spec"],
                  ["boldness", "Boldness", "Conservative", "Challenger"],
                  ["warmth", "Warmth", "Clinical", "Empathetic"],
                ] as const
              ).map(([axis, label, lo, hi]) => (
                <label className="depth-slider" key={axis}>
                  <span>
                    <b>{label}</b>
                    <em>{voice[axis]}/5</em>
                  </span>
                  <input
                    type="range"
                    min={1}
                    max={5}
                    step={1}
                    value={voice[axis]}
                    onChange={(e) =>
                      patchLocal({ voice_profile: { ...voice, [axis]: Number(e.target.value) } })
                    }
                  />
                  <small>
                    <i>{lo}</i>
                    <i>{hi}</i>
                  </small>
                </label>
              ))}
            </div>

            <div className="depth-field">
              <label>Tone of Voice (comma-separated)</label>
              <input
                value={(draft.tone_of_voice ?? []).join(", ")}
                placeholder="authoritative, concise, engineering-led"
                onChange={(e) => patchLocal({ tone_of_voice: splitList(e.target.value) })}
              />
            </div>
            <div className="depth-field">
              <label>Preferred Vocabulary (comma-separated)</label>
              <input
                value={(voice.preferred_vocabulary ?? []).join(", ")}
                placeholder="domain terms to favor"
                onChange={(e) =>
                  patchLocal({ voice_profile: { ...voice, preferred_vocabulary: splitList(e.target.value) } })
                }
              />
            </div>
            <div className="depth-field full">
              <label>Banned Phrases (comma-separated)</label>
              <input
                value={(voice.banned_phrases ?? []).join(", ")}
                placeholder="synergy, world-class, cutting-edge"
                onChange={(e) =>
                  patchLocal({ voice_profile: { ...voice, banned_phrases: splitList(e.target.value) } })
                }
              />
            </div>

            {voice.sample_rewrites.length > 0 && (
              <div className="depth-field full">
                <label>Sample Rewrites</label>
                <div className="depth-list">
                  {voice.sample_rewrites.map((rw, idx) => (
                    <div className="depth-item" key={idx}>
                      <strong>{rw.context || `Rewrite ${idx + 1}`}</strong>
                      <p className="hint bad" style={{ marginTop: 4 }}>Off-brand: {rw.off_brand}</p>
                      <p style={{ marginTop: 2 }}>On-brand: <b>{rw.on_brand}</b></p>
                      {rw.rationale && <p className="hint" style={{ marginTop: 2 }}>{rw.rationale}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: Personas */}
        {tab === "personas" && (
          <div className="depth-list">
            {personas.length === 0 ? (
              <DepthEmptyState
                eyebrow="Target market & ICP"
                title="No buyer personas yet"
                description="Capture the decision-makers, company profiles, pain points, and buying criteria that presentations and proposals need to address."
                addLabel="+ Add first persona"
                disabled={disabled}
                working={Boolean(working)}
                onAutoFill={() =>
                  callEnrich("Auto-filling Personas with Gemini…", {
                    action: "synthesize",
                    pillar: "target_market_icp",
                  })
                }
                onAddFirst={addPersona}
              />
            ) : (
              <>
                {personas.map((p, i) => (
                  <div className="depth-item" key={p.persona_id || i}>
                    <div className="depth-grid">
                      <div className="depth-field">
                        <label>Role Title</label>
                        <input value={p.role_title} onChange={(e) => updatePersona(i, { role_title: e.target.value })} />
                      </div>
                      <div className="depth-field">
                        <label>Company Profile</label>
                        <input value={p.company_profile} onChange={(e) => updatePersona(i, { company_profile: e.target.value })} />
                      </div>
                      <div className="depth-field">
                        <label>Pain Points (one per line)</label>
                        <textarea rows={2} value={p.pain_points.join("\n")} onChange={(e) => updatePersona(i, { pain_points: splitLines(e.target.value) })} />
                      </div>
                      <div className="depth-field">
                        <label>Evaluation Metrics (one per line)</label>
                        <textarea rows={2} value={p.evaluation_metrics.join("\n")} onChange={(e) => updatePersona(i, { evaluation_metrics: splitLines(e.target.value) })} />
                      </div>
                    </div>
                    <div className="row end" style={{ marginTop: 6 }}>
                      <button
                        type="button"
                        className="link"
                        onClick={() => patchLocal({ personas: personas.filter((_, idx) => idx !== i) })}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
                <button type="button" onClick={addPersona}>
                  + Add Persona
                </button>
              </>
            )}
          </div>
        )}

        {/* TAB 3: Messaging Pillars */}
        {tab === "pillars" && (
          <div className="depth-list">
            {pillars.length === 0 ? (
              <DepthEmptyState
                eyebrow="Voice, messaging & proofs"
                title="No messaging pillars yet"
                description="Store your core value claims, headline metrics, and verifiable proof points so every slide and one-pager stays grounded."
                addLabel="+ Add first pillar"
                disabled={disabled}
                working={Boolean(working)}
                onAutoFill={() =>
                  callEnrich("Auto-filling Messaging Pillars with Gemini…", {
                    action: "synthesize",
                    pillar: "voice_messaging_proofs",
                  })
                }
                onAddFirst={addPillar}
              />
            ) : (
              <>
                {pillars.map((p, i) => (
                  <div className="depth-item" key={p.pillar_id || i}>
                    <div className="depth-grid">
                      <div className="depth-field">
                        <label>Pillar Title</label>
                        <input value={p.title} onChange={(e) => updatePillar(i, { title: e.target.value })} />
                      </div>
                      <div className="depth-field">
                        <label>Headline Metric</label>
                        <input value={p.example_metric ?? ""} placeholder="e.g. ± 0.01 mm or 6 Weeks" onChange={(e) => updatePillar(i, { example_metric: e.target.value })} />
                      </div>
                      <div className="depth-field full">
                        <label>Value Claim</label>
                        <input value={p.value_claim} onChange={(e) => updatePillar(i, { value_claim: e.target.value })} />
                      </div>
                      <div className="depth-field full">
                        <label>Proof Points (one per line)</label>
                        <textarea rows={2} value={p.proof_points.join("\n")} onChange={(e) => updatePillar(i, { proof_points: splitLines(e.target.value) })} />
                      </div>
                    </div>
                    <div className="row end" style={{ marginTop: 6 }}>
                      <button type="button" className="link" onClick={() => patchLocal({ messaging_pillars: pillars.filter((_, idx) => idx !== i) })}>
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
                <button type="button" onClick={addPillar}>
                  + Add Messaging Pillar
                </button>
              </>
            )}
          </div>
        )}

        {/* TAB 4: Competitors */}
        {tab === "competitors" && (
          <div className="depth-list">
            {competitors.length === 0 ? (
              <DepthEmptyState
                eyebrow="Competitive positioning"
                title="No competitor positioning yet"
                description="Contrast key alternatives or the status quo against your concrete advantages for comparison slides, battlecards, and executive briefs."
                addLabel="+ Add first competitor"
                disabled={disabled}
                working={Boolean(working)}
                onAutoFill={() =>
                  callEnrich("Auto-filling Competitors with Gemini…", {
                    action: "synthesize",
                    pillar: "target_market_icp",
                  })
                }
                onAddFirst={addCompetitor}
              />
            ) : (
              <>
                {competitors.map((c, i) => (
                  <div className="depth-item" key={i}>
                    <div className="depth-grid">
                      <div className="depth-field">
                        <label>Competitor or Status Quo</label>
                        <input value={c.competitor_or_status_quo} onChange={(e) => updateCompetitor(i, { competitor_or_status_quo: e.target.value })} />
                      </div>
                      <div className="depth-field">
                        <label>Comparison Dimension</label>
                        <input value={c.comparison_dimension} onChange={(e) => updateCompetitor(i, { comparison_dimension: e.target.value })} />
                      </div>
                      <div className="depth-field">
                        <label>Their Weakness</label>
                        <textarea rows={2} value={c.their_weakness} onChange={(e) => updateCompetitor(i, { their_weakness: e.target.value })} />
                      </div>
                      <div className="depth-field">
                        <label>Our Advantage</label>
                        <textarea rows={2} value={c.our_advantage} onChange={(e) => updateCompetitor(i, { our_advantage: e.target.value })} />
                      </div>
                    </div>
                    <div className="row end" style={{ marginTop: 6 }}>
                      <button type="button" className="link" onClick={() => patchLocal({ competitor_positioning: competitors.filter((_, idx) => idx !== i) })}>
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
                <button type="button" onClick={addCompetitor}>
                  + Add Comparison Row
                </button>
              </>
            )}
          </div>
        )}

        {/* TAB 5: Company & Legal Imprint */}
        {tab === "company" && (
          <div className="depth-grid">
            <div className="depth-field">
              <label>Legal Name</label>
              <input value={company.legal_name} onChange={(e) => patchLocal({ company_profile: { ...company, legal_name: e.target.value } })} />
            </div>
            <div className="depth-field">
              <label>Headquarters</label>
              <input value={company.headquarters} onChange={(e) => patchLocal({ company_profile: { ...company, headquarters: e.target.value } })} />
            </div>
            <div className="depth-field">
              <label>Brand Archetype</label>
              <input value={company.brand_archetype ?? ""} onChange={(e) => patchLocal({ company_profile: { ...company, brand_archetype: e.target.value } })} />
            </div>
            <div className="depth-field">
              <label>Founded Year</label>
              <input
                type="number"
                value={company.founded_year ?? ""}
                placeholder="e.g. 1987"
                onChange={(e) =>
                  patchLocal({
                    company_profile: { ...company, founded_year: e.target.value ? Number(e.target.value) : null },
                  })
                }
              />
            </div>
            <div className="depth-field full">
              <label>Short Boilerplate</label>
              <textarea rows={2} value={company.boilerplate_short ?? ""} onChange={(e) => patchLocal({ company_profile: { ...company, boilerplate_short: e.target.value } })} />
            </div>
            <div className="depth-field">
              <label>Street Address</label>
              <input value={legal.street_address ?? ""} onChange={(e) => patchLocal({ legal: { ...legal, street_address: e.target.value } })} />
            </div>
            <div className="depth-field">
              <label>Postal Code &amp; City</label>
              <div style={{ display: "flex", gap: 6 }}>
                <input style={{ width: 92 }} placeholder="PLZ" value={legal.postal_code ?? ""} onChange={(e) => patchLocal({ legal: { ...legal, postal_code: e.target.value } })} />
                <input style={{ flex: 1 }} placeholder="City" value={legal.city ?? ""} onChange={(e) => patchLocal({ legal: { ...legal, city: e.target.value } })} />
              </div>
            </div>
            <div className="depth-field">
              <label>Commercial Register (HRB)</label>
              <input value={legal.commercial_register ?? ""} onChange={(e) => patchLocal({ legal: { ...legal, commercial_register: e.target.value } })} />
            </div>
            <div className="depth-field">
              <label>VAT ID (USt-IdNr.)</label>
              <input value={legal.vat_id ?? ""} onChange={(e) => patchLocal({ legal: { ...legal, vat_id: e.target.value } })} />
            </div>
            <div className="depth-field">
              <label>Sales Email</label>
              <input value={legal.email_sales ?? ""} onChange={(e) => patchLocal({ legal: { ...legal, email_sales: e.target.value } })} />
            </div>
            <div className="depth-field">
              <label>Phone</label>
              <input value={legal.phone ?? ""} onChange={(e) => patchLocal({ legal: { ...legal, phone: e.target.value } })} />
            </div>
          </div>
        )}

        {/* TAB 6: Flagship Offerings */}
        {tab === "offerings" && (
          <div className="depth-list">
            {offerings.length === 0 ? (
              <DepthEmptyState
                eyebrow="Catalog & specifications"
                title="No flagship offerings yet"
                description="Add hero products or services with SKU references, key specs, lead times, and reference pricing for offers and datasheets."
                addLabel="+ Add first offering"
                disabled={disabled}
                working={Boolean(working)}
                onAutoFill={() =>
                  callEnrich("Auto-filling Flagship Offerings with Gemini…", {
                    action: "synthesize",
                    pillar: "core_identity",
                  })
                }
                onAddFirst={addOffering}
              />
            ) : (
              <>
                {offerings.map((o, i) => (
                  <div className="depth-item" key={o.offering_id || i}>
                    <div className="depth-grid">
                      <div className="depth-field">
                        <label>Offering Name</label>
                        <input value={o.name} onChange={(e) => updateOffering(i, { name: e.target.value })} />
                      </div>
                      <div className="depth-field">
                        <label>SKU / Drawing / Reference</label>
                        <input value={o.drawing_or_sku ?? ""} onChange={(e) => updateOffering(i, { drawing_or_sku: e.target.value })} />
                      </div>
                      <div className="depth-field">
                        <label>Typical Lead Time</label>
                        <input value={o.typical_lead_time ?? ""} onChange={(e) => updateOffering(i, { typical_lead_time: e.target.value })} />
                      </div>
                      <div className="depth-field">
                        <label>Reference Price</label>
                        <input value={o.reference_unit_price ?? ""} onChange={(e) => updateOffering(i, { reference_unit_price: e.target.value })} />
                      </div>
                      <div className="depth-field full">
                        <label>Key Specifications (one per line)</label>
                        <textarea rows={2} value={o.key_specs.join("\n")} onChange={(e) => updateOffering(i, { key_specs: splitLines(e.target.value) })} />
                      </div>
                    </div>
                    <div className="row end" style={{ marginTop: 6 }}>
                      <button
                        type="button"
                        className="link"
                        onClick={() =>
                          patchLocal({
                            company_profile: {
                              ...company,
                              flagship_offerings: offerings.filter((_, idx) => idx !== i),
                            },
                          })
                        }
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
                <button type="button" onClick={addOffering}>
                  + Add Flagship Offering
                </button>
              </>
            )}
          </div>
        )}

        {/* TAB 7: 4-Scope Rules */}
        {tab === "rules" && (
          <div className="depth-grid">
            <div className="depth-field full">
              <label>Document Rules (A4 print, offers, invoices — one per line)</label>
              <textarea
                rows={3}
                value={(draft.document_rules ?? []).join("\n")}
                placeholder="Format all A4 offers and invoices to DIN 5008 Form B..."
                onChange={(e) => patchLocal({ document_rules: splitLines(e.target.value) })}
              />
            </div>
            <div className="depth-field full">
              <label>Copywriting Rules (tone, register, lint bans — one per line)</label>
              <textarea
                rows={3}
                value={(draft.copywriting_rules ?? []).join("\n")}
                placeholder="Eliminate hype superlatives and anchor claims in verifiable specs..."
                onChange={(e) => patchLocal({ copywriting_rules: splitLines(e.target.value) })}
              />
            </div>
            <div className="depth-field full">
              <label>Visual Edit Rules (photography lighting, imagery guardrails — one per line)</label>
              <textarea
                rows={3}
                value={(draft.visual_edit_rules ?? []).join("\n")}
                placeholder="Use high-key studio daylight; never composite glowing overlays..."
                onChange={(e) => patchLocal({ visual_edit_rules: splitLines(e.target.value) })}
              />
            </div>
          </div>
        )}

        {dirty && (
          <div className="row end" style={{ marginTop: 14 }}>
            <button type="button" className="primary" disabled={disabled} onClick={() => callEnrich("Saving edits…", { action: "save", patch: draft })}>
              Save &amp; Confirm Edits
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
