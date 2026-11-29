"use client";

// master_brand.json for people who do not read JSON: the same file, laid out as a brand sheet.
// Every value says in plain words where it comes from (the file's own `onboarding.field_status`).
// The file itself is unchanged and one click away.

import { useEffect, useState } from "react";
import type { Session } from "@/lib/types";
import { Glyph } from "./icons";

type Palette = { token: string; name: string | null; value: string; status: string };
type MasterBrand = {
  brand_id: string;
  source_url: string | null;
  updated_at: string;
  identity: { name: string; tagline: string | null; mission: string | null; target_audience: string | null; tone_of_voice: string[]; keywords: string[] };
  visuals: {
    colors: Record<string, string | null>;
    typography: { heading_font: string | null; body_font: string | null; mono_font: string | null; scale: Record<string, string | null> };
    assets: { logo_light: string | null; logo_dark: string | null; favicon: string | null; hero_images: string[] };
    layout_preferences: { border_radius: string | null; style_archetype: string | null; density: string | null };
  };
  learned_preferences: { presentation_rules: string[]; visual_edit_rules: string[] };
  onboarding?: {
    summary?: string | null;
    vision?: string | null;
    values?: string | null;
    purpose?: string | null;
    tagline_candidates?: { text: string; source: string; front_page: boolean; read_as: string }[];
    voice_candidates?: { kind: string; words: string[]; quote: string; source: string }[];
    voice_hints?: { source: string; tone: string | null; energy: string | null; audience: string | null }[];
    sector?: { sector: string; family: string; category: string; confidence: number } | null;
    palette?: Palette[];
    field_status?: Record<string, string>;
    avoid?: { colors: string[]; fonts: string[] };
    open_questions?: number;
    parked_questions?: { question: string; options: string[] }[];
    rule_candidates?: { statement: string; about?: string; source?: string }[];
    // what the owner marked unsure under "Rules your guide states": listed for review, counted nowhere
    rules_to_review?: { statement: string }[];
    voice_to_review?: { kind: string; words: string[] }[];
    companions?: { contrast?: { pair: string; ratio: number; passes_aa: boolean }[] };
    shape?: { box_radius: string | null; button_radius: string | null; main_button: { fill: string | null; text: string | null } | null } | null;
    document_plan?: { id: string; label: string; has_example: boolean }[];
    sources?: { name: string; kind: string; url: string | null; pages: number; labelled_as: string | null }[];
    rule_set_version?: number;
  };
};

/** Where a value comes from, in words a brand owner uses. */
const WHERE: Record<string, string> = {
  confirmed: "confirmed by you",
  declared: "stated in writing in your sources",
  measured: "measured in your files and pages",
  social_profile: "counted in your Instagram pictures, approximate, not yet confirmed",
  css_variable: "named in your website's stylesheet",
  picked_by_model: "picked by the vision model, not yet confirmed",
  ai_synthesized: "synthesized by Gemini, review to confirm",
  guide_text: "in the words of your brand guide, not yet confirmed",
  brand_scan: "read by the scan of your website only, not yet confirmed",
  website_headline: "the headline of your front page, not yet confirmed",
  open_question: "waiting for your answer",
  derived: "worked out from your other values",
  palette_order: "the colour listed right after your primary",
  not_found: "not found yet",
};
const where = (status: string | undefined) => WHERE[status ?? ""] ?? (status ? status.replace(/_/g, " ") : "");

const COLOURS: [string, string, string][] = [
  ["primary", "Primary", "the colour people know you by"],
  ["secondary", "Secondary", "supports the primary"],
  ["accent", "Accent", "for the one thing that must stand out"],
  ["background", "Background", "the page"],
  ["surface", "Surface", "cards and panels on the page"],
  ["text_primary", "Text", "body text and headlines"],
  ["text_secondary", "Secondary text", "captions and notes"],
];

const font = (name: string | null) => (name ? `"${name.replace(/["\\]/g, "")}", sans-serif` : undefined);
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const kindOf: Record<string, string> = { web: "web page", pdf: "PDF", office: "Office file" };
const labelOf = (id: string | null) => (id === "brand-guideline" ? "brand guideline" : id === "website" ? "website" : id ? id.replace(/-/g, " ") : "not labelled");

export function BrandSheet({ session }: { session: Session }) {
  const [brand, setBrand] = useState<MasterBrand | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`/api/master-brand?sessionId=${encodeURIComponent(session.id)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: MasterBrand) => alive && (setBrand(d), setFailed(false)))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [session.id, session.updated_at]);

  if (failed) return <p className="note warn">The brand file could not be loaded.</p>;
  if (!brand) return <p className="hint">Reading your brand file …</p>;

  const o = brand.onboarding ?? {};
  const status = o.field_status ?? {};
  const named = (hex: string | null) => (hex ? (o.palette ?? []).find((p) => p.value === hex)?.name : null) ?? null;
  const colours = COLOURS.map(([key, label, use]) => ({ key, label, use, value: brand.visuals.colors[key] ?? null, status: status[`visuals.colors.${key}`] }));
  const ty = brand.visuals.typography;
  const scale = Object.entries(ty.scale).filter((e): e is [string, string] => !!e[1]);
  const id = brand.identity;
  const counts = Object.values(status).reduce<Record<string, number>>((n, s) => ((n[s] = (n[s] ?? 0) + 1), n), {});
  const foundElsewhere = Object.entries(counts).filter(([s]) => s !== "confirmed" && s !== "not_found").reduce((n, [, c]) => n + c, 0);
  const contrast = o.companions?.contrast ?? [];
  const failing = contrast.filter((x) => !x.passes_aa);

  const story: [string, string | null, string | undefined, string][] = [
    ["Tagline", id.tagline, status["identity.tagline"], "One line that says what you stand for."],
    ["Mission", id.mission, status["identity.mission"], "Why the company exists."],
    ["Who you speak to", id.target_audience, status["identity.target_audience"], "The people your documents are written for."],
    ["Vision", o.vision ?? null, undefined, "Where the company wants to be."],
    ["Purpose", o.purpose ?? null, status["onboarding.purpose"], "What the company is there for."],
    ["Values", o.values ?? null, status["onboarding.values"], "What the company holds itself to."],
  ];
  const waitingVoice = o.voice_candidates ?? [];
  const otherHeadlines = (o.tagline_candidates ?? []).filter((h) => h.front_page);
  const hints = o.voice_hints ?? [];

  return (
    <div className="sheet">
      <header className="sheet-head">
        {brand.visuals.assets.logo_light && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="sheet-logo" src={brand.visuals.assets.logo_light} alt={`Logo of ${id.name}`} />
        )}
        <div>
          <h3>{id.name}</h3>
          {o.summary && <p>{o.summary}</p>}
          <p className="sheet-meta">
            {o.sector ? `${o.sector.category} · ${o.sector.sector} · ` : ""}
            updated {when(brand.updated_at)}
          </p>
        </div>
      </header>

      <p className="sheet-glance">
        <b>{counts.confirmed ?? 0}</b> values confirmed by you · <b>{foundElsewhere}</b> found in your sources and not yet confirmed · <b>{counts.not_found ?? 0}</b> not found yet
        {(o.open_questions ?? 0) > 0 && (
          <>
            {" "}
            · <b>{o.open_questions}</b> {o.open_questions === 1 ? "question" : "questions"} waiting for you
          </>
        )}
      </p>

      <section>
        <h4>Colours</h4>
        <div className="sheet-colors">
          {colours.map((c) => (
            <div className={`sheet-color ${c.value ? "" : "missing"}`} key={c.key}>
              <i style={{ background: c.value ?? undefined }} />
              <div>
                <b>{c.label}</b>
                {c.value ? (
                  <>
                    <span className="sheet-value">
                      {named(c.value) ? `${named(c.value)} · ` : ""}
                      <code>{c.value}</code>
                    </span>
                    <span className={`sheet-where ${c.status ?? ""}`}>{where(c.status)}</span>
                  </>
                ) : (
                  <span className="sheet-where not_found">not found yet · {c.use}</span>
                )}
              </div>
            </div>
          ))}
        </div>
        {(o.avoid?.colors.length ?? 0) > 0 && (
          <p className="sheet-avoid">
            <b>Do not use:</b>{" "}
            {o.avoid!.colors.map((hex) => (
              <span key={hex}>
                <i style={{ background: hex }} />
                <code>{hex}</code>
              </span>
            ))}
            <em>colours you decided against</em>
          </p>
        )}
        {contrast.length > 0 && (
          <p className={`hint ${failing.length ? "bad" : ""}`}>
            {failing.length
              ? `Hard to read: ${failing.map((x) => `${x.pair.replace(/_/g, " ")} (${x.ratio}:1)`).join(", ")}. Readable text needs 4.5:1.`
              : `All ${contrast.length} text and background pairs are readable (at least 4.5:1).`}
          </p>
        )}
      </section>

      <section>
        <h4>Typefaces</h4>
        <div className="sheet-type">
          {(
            [
              ["Headings", ty.heading_font, status["visuals.typography.heading_font"], id.name, true],
              ["Body text", ty.body_font, status["visuals.typography.body_font"], "The quick brown fox jumps over the lazy dog. 0123456789", false],
              ["Code and numbers", ty.mono_font, status["visuals.typography.mono_font"], "INV-2026-0042 · 1.234,50 EUR", false],
            ] as [string, string | null, string | undefined, string, boolean][]
          ).map(([label, name, st, sample, big]) => (
            <div className={`sheet-font ${name ? "" : "missing"}`} key={label}>
              <span className="sheet-label">{label}</span>
              {name ? (
                <>
                  <p className={big ? "big" : ""} style={{ fontFamily: font(name) }}>
                    {sample}
                  </p>
                  <span className="sheet-value">{name}</span>
                  <span className={`sheet-where ${st ?? ""}`}>{where(st)}</span>
                </>
              ) : (
                <span className="sheet-where not_found">not found yet</span>
              )}
            </div>
          ))}
        </div>
        <p className="hint">
          {scale.length ? `Sizes found: ${scale.map(([k, v]) => `${k === "h1" ? "main headline" : k === "h2" ? "sub-headline" : k} ${v}`).join(" · ")}.` : "No sizes found yet."}
          {(o.avoid?.fonts.length ?? 0) > 0 && ` Do not use: ${o.avoid!.fonts.join(", ")}.`}
        </p>
      </section>

      <section>
        <h4>Voice and story</h4>
        <dl className="sheet-story">
          {story.map(([label, value, st, hint]) => (
            <div key={label} className={value ? "" : "missing"}>
              <dt>{label}</dt>
              <dd>
                {value ?? <em>not found yet · {hint}</em>}
                {value && st && <span className={`sheet-where ${st}`}>{where(st)}</span>}
              </dd>
            </div>
          ))}
          <div className={id.tone_of_voice.length ? "" : "missing"}>
            <dt>Tone of voice</dt>
            <dd>{id.tone_of_voice.length ? id.tone_of_voice.map((x) => <span className="sheet-chip" key={x}>{x}</span>) : <em>not found yet · how you sound: for example plain, warm, precise</em>}</dd>
          </div>
          <div className={id.keywords.length ? "" : "missing"}>
            <dt>Words you use</dt>
            <dd>{id.keywords.length ? id.keywords.map((x) => <span className="sheet-chip" key={x}>{x}</span>) : <em>not found yet · the words that belong to your brand</em>}</dd>
          </div>
        </dl>
        {waitingVoice.length > 0 && (
          <p className="note">
            <b>Waiting for your yes:</b>{" "}
            {waitingVoice.map((v) => (v.kind === "tone" ? `the tone ${v.words.map((w) => `“${w}”`).join(", ")}` : "a sentence about who you speak to")).join(" · ")}. Found in {[...new Set(waitingVoice.map((v) => v.source))].join(", ")}; confirm them
            under &ldquo;Rules your guide states&rdquo;.
          </p>
        )}
        {(o.voice_to_review?.length ?? 0) > 0 && (
          <p className="hint">
            Marked unsure, not part of your voice: {o.voice_to_review!.map((v) => (v.kind === "tone" ? `the tone ${v.words.map((w) => `“${w}”`).join(", ")}` : "a sentence about who you speak to")).join(" · ")}. Decide
            under &ldquo;Rules your guide states&rdquo; whenever you can.
          </p>
        )}
        {!id.tagline && otherHeadlines.length > 0 && (
          <p className="hint">
            Not taken as your tagline: {otherHeadlines.map((h) => `“${h.text}” (${h.read_as === "unknown" ? "not checked" : `reads as ${h.read_as === "news" ? "news" : h.read_as === "offer" ? "an offer" : "something else"}`})`).join(" · ")}.
          </p>
        )}
        {hints.length > 0 && (
          <p className="hint">
            Firecrawl&rsquo;s guess from your front page, used nowhere: {hints.map((h) => [h.tone && `tone ${h.tone}`, h.energy && `energy ${h.energy}`, h.audience && `audience ${h.audience}`].filter(Boolean).join(", ")).join(" · ")}.
          </p>
        )}
        <p className="hint">These come from what your own sources say in their own words. A guide or a story page that describes your voice, or you telling the guide, fills what is empty.</p>
      </section>

      <section>
        <h4>Rules</h4>
        {brand.learned_preferences.presentation_rules.length ? (
          <ul className="sheet-rules">
            {brand.learned_preferences.presentation_rules.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        ) : (
          <p className="hint">No rule is confirmed yet. Rules appear here once you answer a question or confirm what a guide states.</p>
        )}
        {(o.rule_candidates?.length ?? 0) > 0 && (
          <p className="hint">
            {o.rule_candidates!.length} more {o.rule_candidates!.length === 1 ? "rule" : "rules"} found in your brand guide {o.rule_candidates!.length === 1 ? "waits" : "wait"} for your OK.
          </p>
        )}
        {(o.rules_to_review?.length ?? 0) > 0 && (
          <p className="hint">
            Marked unsure by you: {o.rules_to_review!.length} {o.rules_to_review!.length === 1 ? "sentence" : "sentences"} from your brand guide. Kept for review, not counted as {o.rules_to_review!.length === 1 ? "a rule" : "rules"}.
          </p>
        )}
        {(o.shape?.button_radius || o.shape?.box_radius || brand.visuals.layout_preferences.border_radius) && (
          <p className="hint">
            Shapes on your website: {[o.shape?.button_radius && `buttons ${o.shape.button_radius === "pill" ? "fully rounded" : `rounded by ${o.shape.button_radius}`}`, (o.shape?.box_radius ?? brand.visuals.layout_preferences.border_radius) && `boxes rounded by ${o.shape?.box_radius ?? brand.visuals.layout_preferences.border_radius}`].filter(Boolean).join(" · ")}.
          </p>
        )}
      </section>

      <section className="sheet-two">
        <div>
          <h4>Documents on your plan</h4>
          <p className="sheet-chips">
            {(o.document_plan ?? []).map((d) => (
              <span className={`sheet-chip ${d.has_example ? "has" : ""}`} key={d.id} title={d.has_example ? "You showed an example of this document" : "No example of this document yet"}>
                {d.label}
                {d.has_example ? (
                  <>
                    {" "}
                    <Glyph char="✓" />
                  </>
                ) : (
                  ""
                )}
              </span>
            ))}
          </p>
          <p className="hint">
            <Glyph char="✓" /> means you showed an example of it.
          </p>
        </div>
        <div>
          <h4>Where this comes from</h4>
          <ul className="sheet-sources">
            {(o.sources ?? []).map((s) => (
              <li key={`${s.name}-${s.kind}`}>
                {s.url ? (
                  <a href={s.url} target="_blank" rel="noreferrer">
                    {s.name}
                  </a>
                ) : (
                  s.name
                )}
                <em>
                  {kindOf[s.kind] ?? s.kind}
                  {s.kind !== "web" ? `, ${s.pages} ${s.pages === 1 ? "page" : "pages"}` : ""} · read as {labelOf(s.labelled_as)}
                </em>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
