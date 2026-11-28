"use client";

import { Check, Globe, MessageSquareText, Plus, Sliders, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { BrandV2Patch, LocaleProfile, MasterBrand, SampleRewrite, VoiceProfile } from "@/lib/types";

type SaveV2Patch = (v2Patch: BrandV2Patch, summary?: string, actor?: string) => Promise<MasterBrand | null>;

interface Props {
  brand: MasterBrand;
  onSaveV2Patch: SaveV2Patch;
  onAsk: (q: string) => void;
}

const DEFAULT_VOICE: VoiceProfile = {
  formality: 3,
  technicality: 3,
  boldness: 3,
  warmth: 3,
  preferred_vocabulary: [],
  banned_phrases: [],
  grammar_and_mechanics: [],
  sample_rewrites: [],
};

const DEFAULT_LOCALE: LocaleProfile = {
  locale_code: "en-US",
  region_archetype: "us_saas_b2b",
  document_layout_standard: "iso_a4",
  measurement_system: "metric_general",
  currency_symbol: "€",
  salutation_register: "professional_first_name",
  persuasion_style: "roi_velocity_outcome",
  cultural_dont_phrases: [],
};

const AXES: Array<{
  key: "formality" | "technicality" | "boldness" | "warmth";
  label: string;
  low: string;
  high: string;
}> = [
  { key: "formality", label: "Formality", low: "1 · Conversational", high: "5 · Institutional" },
  { key: "technicality", label: "Technicality", low: "1 · Plain-language", high: "5 · Spec-driven" },
  { key: "boldness", label: "Boldness", low: "1 · Understated", high: "5 · Challenger" },
  { key: "warmth", label: "Warmth", low: "1 · Clinical", high: "5 · Human-first" },
];

const EMPTY_REWRITE: SampleRewrite = {
  context: "Slide headline",
  off_brand: "",
  on_brand: "",
  rationale: "",
};

export function VoiceLocalePanel({ brand, onSaveV2Patch, onAsk }: Props) {
  const [voice, setVoice] = useState<VoiceProfile>(() => ({
    ...DEFAULT_VOICE,
    ...(brand.identity.voice_profile ?? {}),
  }));
  const [locale, setLocale] = useState<LocaleProfile>(() => ({
    ...DEFAULT_LOCALE,
    ...(brand.identity.locale_profile ?? {}),
  }));

  const [prefInput, setPrefInput] = useState("");
  const [bannedInput, setBannedInput] = useState("");
  const [grammarInput, setGrammarInput] = useState("");
  const [culturalInput, setCulturalInput] = useState("");

  const [quickSnippet, setQuickSnippet] = useState("");
  const [addingRewrite, setAddingRewrite] = useState(false);
  const [rewriteDraft, setRewriteDraft] = useState<SampleRewrite>(EMPTY_REWRITE);

  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);

  useEffect(() => {
    setVoice({ ...DEFAULT_VOICE, ...(brand.identity.voice_profile ?? {}) });
    setLocale({ ...DEFAULT_LOCALE, ...(brand.identity.locale_profile ?? {}) });
  }, [brand]);

  const showToast = (text: string, err = false) => {
    setToast({ text, err });
    window.setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 2800);
  };

  const saveVoice = async (nextVoice = voice, summary = "updated voice profile calibration.") => {
    setSaving(true);
    const saved = await onSaveV2Patch({ identity: { voice_profile: nextVoice } }, summary);
    setSaving(false);
    if (saved) showToast("Saved voice profile");
    else showToast("Failed to save voice profile.", true);
  };

  const saveLocale = async (nextLocale = locale) => {
    setSaving(true);
    const saved = await onSaveV2Patch(
      { identity: { locale_profile: nextLocale } },
      `updated locale profile (${nextLocale.locale_code} · ${nextLocale.document_layout_standard}).`,
    );
    setSaving(false);
    if (saved) showToast("Saved locale & document standard");
    else showToast("Failed to save locale profile.", true);
  };

  const addChip = (field: "preferred_vocabulary" | "banned_phrases", raw: string, reset: () => void) => {
    const val = raw.trim();
    if (!val) return;
    if (!voice[field].includes(val)) {
      setVoice({ ...voice, [field]: [...voice[field], val] });
    }
    reset();
  };

  const addGrammarRule = () => {
    const val = grammarInput.trim();
    if (!val) return;
    setVoice({ ...voice, grammar_and_mechanics: [...voice.grammar_and_mechanics, val] });
    setGrammarInput("");
  };

  const addRewrite = async () => {
    if (!rewriteDraft.off_brand.trim() || !rewriteDraft.on_brand.trim()) return;
    const item: SampleRewrite = {
      context: rewriteDraft.context.trim() || "General copy",
      off_brand: rewriteDraft.off_brand.trim(),
      on_brand: rewriteDraft.on_brand.trim(),
      rationale: rewriteDraft.rationale.trim(),
    };
    const nextVoice = { ...voice, sample_rewrites: [...voice.sample_rewrites, item] };
    setVoice(nextVoice);
    setRewriteDraft(EMPTY_REWRITE);
    setAddingRewrite(false);
    await saveVoice(nextVoice, `added sample rewrite exemplar (${item.context}).`);
  };

  const removeRewrite = async (idx: number) => {
    const nextVoice = { ...voice, sample_rewrites: voice.sample_rewrites.filter((_, i) => i !== idx) };
    setVoice(nextVoice);
    await saveVoice(nextVoice, "removed sample rewrite exemplar.");
  };

  const addCulturalDont = () => {
    const val = culturalInput.trim();
    if (!val) return;
    if (!locale.cultural_dont_phrases.includes(val)) {
      setLocale({ ...locale, cultural_dont_phrases: [...locale.cultural_dont_phrases, val] });
    }
    setCulturalInput("");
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

      {/* 1. 4-Axis Voice Profile Sliders */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Sliders size={15} />
              <span className="panel-title">4-Axis Voice Profile</span>
            </div>
            <div className="bb-section-sub">
              Calibrate how {brand.identity.name} writes across slides, offers, and web copy.
            </div>
          </div>
          <div className="bb-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                onAsk(
                  `Calibrate the 4-axis voice profile (formality, technicality, boldness, warmth), preferred_vocabulary, banned_phrases, and grammar_and_mechanics for ${brand.identity.name} based on its tone (${brand.identity.tone_of_voice.join(", ") || "infer from sources"}) and audience, and save to identity.voice_profile.`,
                )
              }
            >
              <Sparkles size={13} /> Calibrate with Copilot
            </button>
            <button
              type="button"
              className="btn btn-dark btn-sm"
              disabled={saving}
              onClick={() => void saveVoice()}
            >
              {saving ? "Saving…" : "Save voice profile"}
            </button>
          </div>
        </div>

        <div className="bb-slider-grid">
          {AXES.map((axis) => (
            <div className="bb-slider-card" key={axis.key}>
              <div className="bb-slider-top">
                <b style={{ fontSize: 13.5 }}>{axis.label}</b>
                <span className="tag tag-neutral mono">{voice[axis.key]} / 5</span>
              </div>
              <input
                type="range"
                min={1}
                max={5}
                step={1}
                className="bb-range"
                aria-label={axis.label}
                value={voice[axis.key]}
                onChange={(e) => setVoice({ ...voice, [axis.key]: Number(e.target.value) })}
              />
              <div className="bb-slider-poles">
                <span>{axis.low}</span>
                <span>{axis.high}</span>
              </div>
            </div>
          ))}
        </div>

        <div className="grid-2" style={{ marginTop: 4 }}>
          {/* Preferred vocabulary */}
          <div className="field">
            <label>Preferred vocabulary ({voice.preferred_vocabulary.length})</label>
            <div className="list-input" style={{ background: "var(--color-neutral-200)", borderRadius: 12 }}>
              {voice.preferred_vocabulary.map((word, idx) => (
                <span className="pill" key={`${word}-${idx}`}>
                  {word}
                  <button
                    type="button"
                    className="plain"
                    aria-label={`Remove ${word}`}
                    onClick={() =>
                      setVoice({
                        ...voice,
                        preferred_vocabulary: voice.preferred_vocabulary.filter((_, i) => i !== idx),
                      })
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
              <input
                value={prefInput}
                placeholder="Add signature term and press Enter…"
                onChange={(e) => setPrefInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === ",") {
                    e.preventDefault();
                    addChip("preferred_vocabulary", prefInput.replace(/,$/, ""), () => setPrefInput(""));
                  }
                }}
              />
            </div>
          </div>

          {/* Banned phrases */}
          <div className="field">
            <label>Banned phrases &amp; clichés ({voice.banned_phrases.length})</label>
            <div className="list-input" style={{ background: "var(--color-neutral-200)", borderRadius: 12 }}>
              {voice.banned_phrases.map((word, idx) => (
                <span className="pill bb-pill-banned" key={`${word}-${idx}`}>
                  <s>{word}</s>
                  <button
                    type="button"
                    className="plain"
                    aria-label={`Remove ${word}`}
                    onClick={() =>
                      setVoice({
                        ...voice,
                        banned_phrases: voice.banned_phrases.filter((_, i) => i !== idx),
                      })
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
              <input
                value={bannedInput}
                placeholder="e.g. world-class, synergy, 10x…"
                onChange={(e) => setBannedInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === ",") {
                    e.preventDefault();
                    addChip("banned_phrases", bannedInput.replace(/,$/, ""), () => setBannedInput(""));
                  }
                }}
              />
            </div>
          </div>
        </div>

        {/* Grammar & mechanics */}
        <div className="bb-sub-block">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <span className="eyebrow">Grammar &amp; mechanics ({voice.grammar_and_mechanics.length})</span>
          </div>
          <div className="divided">
            {voice.grammar_and_mechanics.map((rule, idx) => (
              <div className="rule-row" key={idx} style={{ alignItems: "center" }}>
                <span style={{ flex: 1, fontSize: 13 }}>{rule}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label="Remove grammar rule"
                  onClick={() =>
                    setVoice({
                      ...voice,
                      grammar_and_mechanics: voice.grammar_and_mechanics.filter((_, i) => i !== idx),
                    })
                  }
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
            {voice.grammar_and_mechanics.length === 0 && (
              <div className="muted" style={{ fontSize: 12.5, padding: "6px 0", borderTop: 0 }}>
                No grammar or formatting mechanics yet (e.g., SI units, punctuation, active verbs).
              </div>
            )}
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
            <input
              className="input bb-input-rect"
              value={grammarInput}
              placeholder="Add rule (e.g. Avoid exclamation marks; separate SI units with a space)…"
              onChange={(e) => setGrammarInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addGrammarRule();
                }
              }}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!grammarInput.trim()}
              onClick={addGrammarRule}
            >
              <Plus size={13} /> Add
            </button>
          </div>
        </div>
      </section>

      {/* 2. Sample Rewrites & Interactive Copilot Rewriter */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <MessageSquareText size={15} />
              <span className="panel-title">Sample Rewrites</span>
              <span className="tag tag-neutral">{voice.sample_rewrites.length}</span>
            </div>
            <div className="bb-section-sub">
              Side-by-side off-brand vs. on-brand exemplars that anchor LLM copy generation.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-dark btn-sm"
            onClick={() => setAddingRewrite((v) => !v)}
          >
            <Plus size={13} /> {addingRewrite ? "Close editor" : "Add exemplar"}
          </button>
        </div>

        {/* Interactive Rewrite Copy with Copilot input */}
        <form
          className="composer"
          style={{ background: "var(--color-neutral-200)" }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!quickSnippet.trim()) return;
            onAsk(
              `Rewrite this off-brand copy for ${brand.identity.name} to match our calibrated voice profile (formality ${voice.formality}/5, technicality ${voice.technicality}/5, boldness ${voice.boldness}/5, warmth ${voice.warmth}/5${voice.banned_phrases.length ? `; avoid: ${voice.banned_phrases.slice(0, 6).join(", ")}` : ""}): "${quickSnippet.trim()}". Provide the on-brand rewrite, a 1-sentence rationale, and offer to save it into identity.voice_profile.sample_rewrites.`,
            );
            setQuickSnippet("");
          }}
        >
          <input
            className="input"
            value={quickSnippet}
            onChange={(e) => setQuickSnippet(e.target.value)}
            placeholder="Paste off-brand copy here to rewrite on-brand with Copilot…"
            aria-label="Off-brand snippet to rewrite"
          />
          <button type="submit" className="btn btn-primary btn-sm" disabled={!quickSnippet.trim()}>
            <Sparkles size={12} /> Rewrite Copy with Copilot
          </button>
        </form>

        {addingRewrite && (
          <div className="bb-card bb-card-white" style={{ gap: 10 }}>
            <div className="bb-form-grid">
              <div className="field">
                <label>Context</label>
                <input
                  className="input bb-input-rect"
                  value={rewriteDraft.context}
                  placeholder="e.g. Slide headline, Offer cover note"
                  onChange={(e) => setRewriteDraft({ ...rewriteDraft, context: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Rationale</label>
                <input
                  className="input bb-input-rect"
                  value={rewriteDraft.rationale}
                  placeholder="Why the on-brand version works better…"
                  onChange={(e) => setRewriteDraft({ ...rewriteDraft, rationale: e.target.value })}
                />
              </div>
            </div>
            <div className="bb-rewrite-grid">
              <div className="field">
                <label>Off-brand copy *</label>
                <textarea
                  className="input bb-textarea"
                  value={rewriteDraft.off_brand}
                  placeholder="e.g. Supercharge your workflow with world-class synergy!"
                  onChange={(e) => setRewriteDraft({ ...rewriteDraft, off_brand: e.target.value })}
                />
              </div>
              <div className="field">
                <label>On-brand rewrite *</label>
                <textarea
                  className="input bb-textarea"
                  value={rewriteDraft.on_brand}
                  placeholder="e.g. Drawing-true CNC assemblies delivered in 6 weeks EXW."
                  onChange={(e) => setRewriteDraft({ ...rewriteDraft, on_brand: e.target.value })}
                />
              </div>
            </div>
            <div className="inline-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAddingRewrite(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-dark btn-sm"
                disabled={saving || !rewriteDraft.off_brand.trim() || !rewriteDraft.on_brand.trim()}
                onClick={() => void addRewrite()}
              >
                {saving ? "Saving…" : "Save rewrite"}
              </button>
            </div>
          </div>
        )}

        {voice.sample_rewrites.length > 0 ? (
          <div className="bb-stack" style={{ gap: 12 }}>
            {voice.sample_rewrites.map((rw, idx) => (
              <div className="bb-card" key={idx} style={{ gap: 10 }}>
                <div className="bb-card-head">
                  <span className="tag tag-neutral">{rw.context}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-label={`Delete rewrite ${idx + 1}`}
                    onClick={() => void removeRewrite(idx)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                <div className="bb-rewrite-grid">
                  <div className="bb-rewrite-box bb-rewrite-off">
                    <span className="eyebrow" style={{ color: "var(--color-accent-800)" }}>
                      Off-brand
                    </span>
                    <span style={{ color: "var(--color-accent-800)" }}>{rw.off_brand}</span>
                  </div>
                  <div className="bb-rewrite-box bb-rewrite-on">
                    <span className="eyebrow" style={{ color: "var(--color-accent-2-800)" }}>
                      On-brand
                    </span>
                    <span style={{ fontWeight: 500 }}>{rw.on_brand}</span>
                  </div>
                </div>
                {rw.rationale && (
                  <div className="muted" style={{ fontSize: 12 }}>
                    <b>Why:</b> {rw.rationale}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="bb-empty">
            <span>No sample rewrites saved yet. Add 2–3 before/after pairs so generated slides match your exact register.</span>
          </div>
        )}
      </section>

      {/* 3. Locale & Document Standard */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Globe size={15} />
              <span className="panel-title">Locale &amp; Document Standard</span>
            </div>
            <div className="bb-section-sub">
              Regional paper standards (DIN 5008 / ISO A4 / US Letter), currency, salutations, and persuasion norms.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-dark btn-sm"
            disabled={saving}
            onClick={() => void saveLocale()}
          >
            {saving ? "Saving…" : "Save locale"}
          </button>
        </div>

        <div className="bb-form-grid">
          <div className="field">
            <label>Locale code</label>
            <input
              className="input bb-input-rect"
              value={locale.locale_code}
              placeholder="e.g. en-DE, de-DE, en-US"
              onChange={(e) => setLocale({ ...locale, locale_code: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Region archetype</label>
            <select
              className="input bb-input-rect"
              value={locale.region_archetype}
              onChange={(e) => setLocale({ ...locale, region_archetype: e.target.value })}
            >
              <option value="dach_industrial_b2b">DACH Industrial B2B</option>
              <option value="eu_enterprise_b2b">EU Enterprise B2B</option>
              <option value="us_saas_b2b">US SaaS / Tech B2B</option>
              <option value="global_velocity_b2c">Global Velocity B2C</option>
              <option value="nordic_minimal_b2b">Nordic Minimal B2B</option>
            </select>
          </div>
          <div className="field">
            <label>Document layout standard</label>
            <select
              className="input bb-input-rect"
              value={locale.document_layout_standard}
              onChange={(e) => setLocale({ ...locale, document_layout_standard: e.target.value })}
            >
              <option value="din_5008_form_b">DIN 5008 Form B (A4)</option>
              <option value="iso_a4">ISO 216 A4</option>
              <option value="us_letter">US Letter (8.5 × 11 in)</option>
            </select>
          </div>
          <div className="field">
            <label>Measurement system</label>
            <select
              className="input bb-input-rect"
              value={locale.measurement_system}
              onChange={(e) => setLocale({ ...locale, measurement_system: e.target.value })}
            >
              <option value="metric_si_strict">Metric SI (Strict)</option>
              <option value="metric_general">Metric (General)</option>
              <option value="imperial_us">Imperial (US)</option>
            </select>
          </div>
          <div className="field">
            <label>Currency symbol</label>
            <input
              className="input bb-input-rect"
              value={locale.currency_symbol}
              placeholder="€, $, £, CHF"
              onChange={(e) => setLocale({ ...locale, currency_symbol: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Salutation register</label>
            <select
              className="input bb-input-rect"
              value={locale.salutation_register}
              onChange={(e) => setLocale({ ...locale, salutation_register: e.target.value })}
            >
              <option value="formal_title_last_name">Formal (Dear Ms Last Name / Sie)</option>
              <option value="professional_first_name">Professional First Name</option>
              <option value="casual_direct">Casual Direct</option>
            </select>
          </div>
          <div className="field">
            <label>Persuasion style</label>
            <select
              className="input bb-input-rect"
              value={locale.persuasion_style}
              onChange={(e) => setLocale({ ...locale, persuasion_style: e.target.value })}
            >
              <option value="understated_engineering_proof">Understated Engineering Proof</option>
              <option value="roi_velocity_outcome">ROI &amp; Velocity Outcomes</option>
              <option value="editorial_storytelling">Editorial Storytelling</option>
              <option value="aspirational_lifestyle_outcome">Aspirational Lifestyle</option>
            </select>
          </div>
        </div>

        <div className="field">
          <label>Cultural don&apos;t phrases ({locale.cultural_dont_phrases.length})</label>
          <div className="list-input" style={{ background: "var(--color-neutral-200)", borderRadius: 12 }}>
            {locale.cultural_dont_phrases.map((phrase, idx) => (
              <span className="pill bb-pill-banned" key={`${phrase}-${idx}`}>
                <s>{phrase}</s>
                <button
                  type="button"
                  className="plain"
                  aria-label={`Remove ${phrase}`}
                  onClick={() =>
                    setLocale({
                      ...locale,
                      cultural_dont_phrases: locale.cultural_dont_phrases.filter((_, i) => i !== idx),
                    })
                  }
                >
                  ×
                </button>
              </span>
            ))}
            <input
              value={culturalInput}
              placeholder="e.g. crush your goals, no-brainer…"
              onChange={(e) => setCulturalInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === ",") {
                  e.preventDefault();
                  addCulturalDont();
                }
              }}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
