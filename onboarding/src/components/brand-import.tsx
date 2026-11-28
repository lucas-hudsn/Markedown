"use client";

// Step 0 of the onboarding, behind FEATURE_BRAND_IMPORT: a website address in, an editable brand draft out.
// Experiment (docs/experiments/firecrawl-branding.md). It talks to /api/brand-import only and never sees a key.

import { useEffect, useRef, useState } from "react";
import { toHex } from "@/lib/brandImport/colors";
import { contrastWarnings } from "@/lib/brandImport/normalize";
import type { BrandDraft, PublicBrandImportState } from "@/lib/brandImport/types";

type Phase = "importing" | "saving" | "uploading" | "skipping" | null;

const hostOf = (url: string | null | undefined) => {
  try {
    return new URL(/^https?:\/\//i.test(url ?? "") ? (url as string) : `https://${url}`).hostname.replace(/^www\./, "");
  } catch {
    return (url ?? "").trim();
  }
};
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "");
const family = (name: string | null, fallback: string) => (name ? `"${name.replace(/["\\]/g, "")}", ${fallback}` : fallback);

const COLOR_FIELDS: { key: Exclude<keyof BrandDraft["colors"], "semantic">; label: string }[] = [
  { key: "primary", label: "Primary" },
  { key: "secondary", label: "Secondary" },
  { key: "accent", label: "Accent" },
  { key: "background", label: "Background" },
  { key: "surface", label: "Surface" },
  { key: "text", label: "Text" },
  { key: "textMuted", label: "Muted text" },
  { key: "onPrimary", label: "Button text" },
];
const SEMANTIC_FIELDS: { key: keyof BrandDraft["colors"]["semantic"]; label: string }[] = [
  { key: "link", label: "Link" },
  { key: "success", label: "Success" },
  { key: "warning", label: "Warning" },
  { key: "error", label: "Error" },
];

export function BrandImportCard(props: {
  sessionId: string;
  state: PublicBrandImportState | null;
  /** "mock": the server answers from fixtures, not from the real website */
  mode: "mock" | "live";
  /** true while this step is still to be settled (the company card waits behind it) */
  open: boolean;
  onState: (state: PublicBrandImportState) => void;
}) {
  const s = props.state;
  const [url, setUrl] = useState("");
  const [phase, setPhase] = useState<Phase>(null);
  const [error, setError] = useState<string | null>(null);
  const [brand, setBrand] = useState<BrandDraft | null>(null);
  const [view, setView] = useState<"auto" | "input" | "review">("auto");
  const [logoBroken, setLogoBroken] = useState(false);
  const [shotBroken, setShotBroken] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // a new answer from the server replaces the values being edited
  const stamp = s?.updated_at ?? "";
  useEffect(() => {
    const next = s?.brand ?? s?.draft ?? null;
    setBrand(next ? structuredClone(next) : null);
    if (s?.source_url) setUrl(s.source_url.replace(/^https?:\/\//, "").replace(/\/$/, ""));
    setView("auto");
    setLogoBroken(false);
    setShotBroken(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);

  const busy = phase !== null;
  const screen =
    phase === "importing" ? "loading" : view === "input" ? "input" : view === "review" && brand ? "review" : !s ? "input" : s.status === "draft" && brand ? "review" : s.status === "saved" ? "saved" : s.status === "skipped" ? "skipped" : "input";

  async function call(path: string, body: unknown, working: Phase): Promise<boolean> {
    setPhase(working);
    setError(null);
    try {
      const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.state) throw new Error(data.error ?? "The server did not answer. Try again.");
      props.onState(data.state as PublicBrandImportState);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setPhase(null);
    }
  }

  const runImport = (force: boolean) => call("/api/brand-import", { sessionId: props.sessionId, url: url.trim(), force }, "importing");
  const save = () => call("/api/brand-import/save", { sessionId: props.sessionId, brand }, "saving");
  const skip = () => call("/api/brand-import/skip", { sessionId: props.sessionId }, "skipping");

  async function uploadLogo(file: File) {
    if (!brand) return;
    setPhase("uploading");
    setError(null);
    try {
      const form = new FormData();
      form.set("sessionId", props.sessionId);
      form.set("file", file);
      const res = await fetch("/api/brand-import/logo", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) throw new Error(data.error ?? "The logo could not be stored.");
      setBrand({ ...brand, assets: { ...brand.assets, logoUrl: data.url, logoSource: "upload" } });
      setLogoBroken(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPhase(null);
    }
  }

  const active = props.open || screen === "review" || screen === "loading" || (screen === "input" && view === "input");
  const sample = s?.draft?.meta.mock ?? false;

  return (
    <section className={`card bi ${active ? "now" : "past"}`} aria-label="Brand import">
      <header>
        <span className="num">0</span>
        <h2>Your brand, from your website</h2>
        <div className="card-aside">
          {props.mode === "mock" ? (
            <span className="status" title="FIRECRAWL_MOCK is on: the import answers with a built-in sample, not with the real website.">
              Sample data · mock mode
            </span>
          ) : (
            <span className="count">via Firecrawl</span>
          )}
        </div>
      </header>

      {error && (
        <div className="alert" role="alert">
          {error}
        </div>
      )}

      {screen === "input" && (
        <>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              if (url.trim() && !busy) void runImport(false);
            }}
          >
            <input className="grow" type="text" inputMode="url" autoComplete="url" placeholder="yourcompany.com" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Website address" />
            <button className="primary" disabled={busy || !url.trim()}>
              Import brand
            </button>
          </form>
          <p className="hint">
            We read your colours, fonts, logo and tone of voice from that page. Nothing is saved until you have checked it.{" "}
            {s?.status === "saved" || s?.status === "draft" ? (
              <button type="button" className="link" disabled={busy} onClick={() => setView("auto")}>
                Back
              </button>
            ) : (
              <button type="button" className="link" disabled={busy} onClick={() => (s?.status === "skipped" ? setView("auto") : void skip())}>
                Skip and set up manually
              </button>
            )}
          </p>
          {props.mode === "mock" && <p className="note">Mock mode is on: whatever address you type, you get a built-in sample brand. No Firecrawl credits are used.</p>}
        </>
      )}

      {screen === "loading" && (
        <div className="bi-loading" role="status">
          <span className="bi-spinner" aria-hidden />
          <div>
            <b>Analyzing your website, this takes up to a minute.</b>
            <p className="hint">Reading {hostOf(url)}: colours, fonts, logo and a screenshot.</p>
          </div>
        </div>
      )}

      {screen === "review" && brand && (
        <Review
          brand={brand}
          setBrand={setBrand}
          state={s}
          sample={sample}
          busy={busy}
          phase={phase}
          mode={props.mode}
          logoBroken={logoBroken}
          setLogoBroken={setLogoBroken}
          shotBroken={shotBroken}
          setShotBroken={setShotBroken}
          onPickLogo={() => fileRef.current?.click()}
          onSave={save}
          onReimport={() => runImport(true)}
          onSkip={() => (s?.status === "saved" ? (setBrand(structuredClone(s.brand ?? brand)), setView("auto")) : void skip())}
        />
      )}

      {screen === "saved" && s?.brand && (
        <div className="bi-saved">
          <div className="bi-dots" aria-hidden>
            {[...COLOR_FIELDS.map((f) => s.brand!.colors[f.key])].filter(Boolean).slice(0, 7).map((hex, i) => (
              <i key={`${i}-${hex}`} style={{ background: hex as string }} />
            ))}
          </div>
          <p>
            <b>{s.brand.meta.brandName ?? hostOf(s.source_url)}</b> · read from {hostOf(s.source_url)}
            {sample ? " (sample data)" : ""} · saved as brand profile, version {s.profile_version}
          </p>
          <div className="row">
            <button type="button" className="link" onClick={() => setView("review")}>
              Edit
            </button>
            <button type="button" className="link" onClick={() => setView("input")}>
              Import another site
            </button>
            {s.profile_id && (
              <>
                <a className="bi-link" href={`/api/brand/${s.profile_id}/tokens`} target="_blank" rel="noreferrer">
                  Design tokens (JSON)
                </a>
                <a className="bi-link" href={`/api/brand/${s.profile_id}/tokens?format=css`} target="_blank" rel="noreferrer">
                  CSS variables
                </a>
              </>
            )}
          </div>
        </div>
      )}

      {screen === "skipped" && (
        <p className="hint bi-skipped">
          Skipped: you set the brand up yourself in the steps below.{" "}
          <button type="button" className="link" onClick={() => setView("input")}>
            Import from your website after all
          </button>
        </p>
      )}

      <input
        ref={fileRef}
        type="file"
        hidden
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void uploadLogo(file);
        }}
      />
    </section>
  );
}

// ------------------------------------------------------------------------------- review

function Review(props: {
  brand: BrandDraft;
  setBrand: (b: BrandDraft) => void;
  state: PublicBrandImportState | null;
  sample: boolean;
  busy: boolean;
  phase: Phase;
  mode: "mock" | "live";
  logoBroken: boolean;
  setLogoBroken: (v: boolean) => void;
  shotBroken: boolean;
  setShotBroken: (v: boolean) => void;
  onPickLogo: () => void;
  onSave: () => void;
  onReimport: () => void;
  onSkip: () => void;
}) {
  const { brand, setBrand, state: s } = props;
  const c = brand.colors;
  const t = brand.typography;
  const warnings = contrastWarnings(c); // recomputed while the owner edits
  const host = hostOf(s?.source_url);
  const saved = s?.status === "saved";

  const setColor = (key: (typeof COLOR_FIELDS)[number]["key"], value: string | null) => setBrand({ ...brand, colors: { ...c, [key]: value } });
  const setSemantic = (key: (typeof SEMANTIC_FIELDS)[number]["key"], value: string | null) => setBrand({ ...brand, colors: { ...c, semantic: { ...c.semantic, [key]: value } } });
  const setType = (patch: Partial<BrandDraft["typography"]>) => setBrand({ ...brand, typography: { ...t, ...patch } });
  const setVoice = (patch: Partial<BrandDraft["voice"]>) => setBrand({ ...brand, voice: { ...brand.voice, ...patch } });
  const setSpacing = (patch: Partial<BrandDraft["spacing"]>) => setBrand({ ...brand, spacing: { ...brand.spacing, ...patch } });

  const base = brand.spacing.baseUnit ?? 8;
  const radius = brand.spacing.radius ?? 8;
  const heading = family(t.headingFont ?? t.bodyFont, "var(--serif)");
  const body = family(t.bodyFont, "var(--sans)");
  const sizes = Object.entries(t.scale);
  const weights = Object.entries(t.weights).filter(([, v]) => v !== null);
  const logoNote: Record<string, string> = {
    favicon: "No logo was found, so this is the site's small browser icon. Replace it with the real logo.",
    ogImage: "No logo was found, so this is the site's share picture. Replace it with the real logo.",
    upload: "Your upload.",
  };

  return (
    <div className="bi-review">
      <p className="sub first">
        Read from <b>{host}</b>
        {s?.from_cache ? ` · stored copy from ${day(s.cached_at)}, no credit used` : ""}.
        {typeof brand.meta.providerConfidence?.overall === "number" ? ` Firecrawl rates its own reading at ${Math.round(brand.meta.providerConfidence.overall * 100)} %.` : ""} Check each value and change what is wrong. Empty fields were not found
        on the page.
      </p>
      {props.sample && (
        <p className="note">
          This is a built-in sample, not {host}: mock mode is on. To read real websites, add FIRECRAWL_API_KEY and set FIRECRAWL_MOCK=false in onboarding/.env.local, then restart.
        </p>
      )}

      <div className="bi-cols">
        <div>
          <h3>Colours</h3>
          <div className="bi-colors">
            {COLOR_FIELDS.map((f) => (
              <ColorField key={f.key} label={f.label} value={c[f.key]} onChange={(v) => setColor(f.key, v)} />
            ))}
          </div>
          {warnings.map((w) => (
            <p key={w.pair} className="note warn" role="status">
              <b>{w.label}</b> has a contrast of {w.ratio.toFixed(2)}:1 ({w.foreground} on {w.background}). Readable text needs at least 4.5:1. We have not changed anything: adjust it here if you want.
            </p>
          ))}
          <details className="bi-more">
            <summary>Link and status colours</summary>
            <div className="bi-colors">
              {SEMANTIC_FIELDS.map((f) => (
                <ColorField key={f.key} label={f.label} value={c.semantic[f.key]} onChange={(v) => setSemantic(f.key, v)} />
              ))}
            </div>
          </details>

          <h3>Fonts</h3>
          <FontField label="Headings" value={t.headingFont} fallback="var(--serif)" sample="Brand headline, set large" big weight={t.weights.bold ?? 700} onChange={(v) => setType({ headingFont: v, headingFromBody: false })} />
          {t.headingFromBody && <p className="hint">No separate heading font was found, so the body font stands in.</p>}
          <FontField label="Body text" value={t.bodyFont} fallback="var(--sans)" sample="Body text looks like this: a sentence long enough to judge the letter shapes." weight={t.weights.regular ?? 400} onChange={(v) => setType({ bodyFont: v })} />
          <FontField label="Code" value={t.monoFont} fallback="var(--mono)" sample="const brand = 0123456789;" weight={400} onChange={(v) => setType({ monoFont: v })} />
          <p className="hint">
            Each sample is set in the font itself when it is installed on this computer, otherwise in a stand-in.
            {sizes.length ? ` Sizes: ${sizes.map(([k, v]) => `${k} ${v}px`).join(", ")}.` : " Sizes: not detected."}
            {weights.length ? ` Weights: ${weights.map(([k, v]) => `${k} ${v}`).join(", ")}.` : " Weights: not detected."}
          </p>

          <h3>Tone of voice</h3>
          <div className="bi-fields">
            <TextField label="Tone" value={brand.voice.tone} onChange={(v) => setVoice({ tone: v })} />
            <TextField label="Energy" value={brand.voice.energy} onChange={(v) => setVoice({ energy: v })} />
            <TextField label="Audience" value={brand.voice.audience} wide onChange={(v) => setVoice({ audience: v })} />
          </div>
        </div>

        <div>
          <h3>Logo</h3>
          <div className="bi-logo">
            <div className="bi-logo-box" style={{ background: c.background ?? undefined }}>
              {brand.assets.logoUrl && !props.logoBroken ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={brand.assets.logoUrl} alt={`Logo of ${brand.meta.brandName ?? host}`} referrerPolicy="no-referrer" onError={() => props.setLogoBroken(true)} />
              ) : (
                <span>{brand.assets.logoUrl ? "The logo could not be loaded" : "not detected"}</span>
              )}
            </div>
            <div>
              <button type="button" onClick={props.onPickLogo} disabled={props.busy}>
                {props.phase === "uploading" ? "Uploading …" : brand.assets.logoUrl ? "Replace logo" : "Upload logo"}
              </button>
              <p className="hint">{logoNote[brand.assets.logoSource ?? ""] ?? "PNG, JPEG, WebP or SVG, up to 2 MB."}</p>
            </div>
          </div>

          <h3>Spacing and corners</h3>
          <div className="bi-fields">
            <NumberField label="Base unit (px)" value={brand.spacing.baseUnit} max={64} onChange={(v) => setSpacing({ baseUnit: v })} />
            <NumberField label="Corner radius (px)" value={brand.spacing.radius} max={9999} onChange={(v) => setSpacing({ radius: v })} />
          </div>
          <div className="bi-sample" style={{ background: c.background ?? "#FFFFFF", color: c.text ?? "#16171A", fontFamily: body, padding: base * 2 }}>
            <div className="bi-sample-card" style={{ background: c.surface ?? "transparent", borderRadius: Math.min(radius, 28), padding: base * 2, gap: base }}>
              <strong style={{ fontFamily: heading, fontWeight: t.weights.bold ?? 700 }}>Sample card</strong>
              <span style={{ color: c.textMuted ?? undefined }}>Spacing, corners and colours as they will be used.</span>
              <span className="bi-sample-btn" style={{ background: c.primary ?? "#16171A", color: c.onPrimary ?? "#FFFFFF", borderRadius: radius, padding: `${base}px ${base * 2}px` }}>
                Sample button
              </span>
            </div>
          </div>

          <h3>Page we read</h3>
          <figure className="bi-shot">
            {brand.assets.screenshotUrl && !props.shotBroken ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={brand.assets.screenshotUrl} alt={`Screenshot of ${host}`} referrerPolicy="no-referrer" onError={() => props.setShotBroken(true)} />
            ) : (
              <div className="bi-shot-empty">{brand.assets.screenshotUrl ? "The screenshot is no longer available (Firecrawl keeps it for 24 hours)." : "No screenshot came back."}</div>
            )}
            <figcaption>{s?.source_url}</figcaption>
          </figure>
        </div>
      </div>

      <div className="row bi-actions">
        <button type="button" className="primary" onClick={props.onSave} disabled={props.busy}>
          {props.phase === "saving" ? "Saving …" : saved ? "Save changes" : "Looks right, save"}
        </button>
        <button type="button" onClick={props.onReimport} disabled={props.busy}>
          Re-import
        </button>
        <button type="button" className="link" onClick={props.onSkip} disabled={props.busy}>
          {saved ? "Cancel" : s?.profile_id ? "Keep the saved profile" : "Skip and set up manually"}
        </button>
      </div>
      <p className="hint">Re-import reads the website again{props.mode === "live" ? " and uses one Firecrawl credit" : " (mock mode: the same sample again)"}. Your edits on this screen are replaced.</p>
    </div>
  );
}

// ------------------------------------------------------------------------------- fields

function ColorField(props: { label: string; value: string | null; onChange: (v: string | null) => void }) {
  const [typed, setTyped] = useState(props.value ?? "");
  useEffect(() => setTyped(props.value ?? ""), [props.value]);
  // a typed value counts once it is a colour; anything else snaps back
  const commit = () => {
    const raw = typed.trim();
    if (!raw) return props.onChange(null);
    const hex = toHex(/^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(raw) ? `#${raw}` : raw);
    if (hex) props.onChange(hex);
    setTyped(hex ?? props.value ?? "");
  };
  return (
    <div className={`bi-color ${props.value ? "" : "missing"}`}>
      <span className="bi-swatch" style={{ background: props.value ?? undefined }}>
        <input type="color" value={(props.value ?? "#ffffff").toLowerCase()} onChange={(e) => props.onChange(e.target.value.toUpperCase())} aria-label={`${props.label}: pick a colour`} />
      </span>
      <span className="bi-label">{props.label}</span>
      <input
        className="bi-hex"
        value={typed}
        placeholder="not detected"
        spellCheck={false}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), commit())}
        aria-label={`${props.label}: hex value`}
      />
    </div>
  );
}

function FontField(props: { label: string; value: string | null; fallback: string; sample: string; big?: boolean; weight: number; onChange: (v: string | null) => void }) {
  return (
    <div className="bi-font">
      <div className="bi-font-head">
        <span className="bi-label">{props.label}</span>
        <input value={props.value ?? ""} placeholder="not detected" spellCheck={false} onChange={(e) => props.onChange(e.target.value.slice(0, 80) || null)} aria-label={`${props.label} font`} />
      </div>
      <p className={`bi-font-sample ${props.big ? "big" : ""}`} style={{ fontFamily: family(props.value, props.fallback), fontWeight: props.weight }}>
        {props.sample}
      </p>
    </div>
  );
}

function TextField(props: { label: string; value: string | null; wide?: boolean; onChange: (v: string | null) => void }) {
  return (
    <label className={`bi-field ${props.wide ? "wide" : ""}`}>
      <span className="bi-label">{props.label}</span>
      <input value={props.value ?? ""} placeholder="not detected" onChange={(e) => props.onChange(e.target.value.slice(0, 400) || null)} />
    </label>
  );
}

function NumberField(props: { label: string; value: number | null; max: number; onChange: (v: number | null) => void }) {
  return (
    <label className="bi-field">
      <span className="bi-label">{props.label}</span>
      <input
        type="number"
        min={0}
        max={props.max}
        step={1}
        value={props.value ?? ""}
        placeholder="not detected"
        onChange={(e) => {
          const n = Number(e.target.value);
          props.onChange(e.target.value === "" || !Number.isFinite(n) ? null : Math.min(props.max, Math.max(0, n)));
        }}
      />
    </label>
  );
}
