"use client";

// What Firecrawl's brand scan took from the company's website, shown under that source in "Your files and pages".
// A preview only: the values count through the evidence like any other source's, and nothing here is confirmed.

import { useState } from "react";
import { contrastWarnings } from "@/lib/brandImport/normalize";
import type { BrandDraft } from "@/lib/brandImport/types";

const family = (name: string | null, fallback: string) => (name ? `"${name.replace(/["\\]/g, "")}", ${fallback}` : fallback);

const COLOURS: { key: Exclude<keyof BrandDraft["colors"], "semantic">; label: string; role?: boolean }[] = [
  { key: "primary", label: "Primary", role: true },
  { key: "secondary", label: "Secondary", role: true },
  { key: "accent", label: "Accent", role: true },
  { key: "background", label: "Background" },
  { key: "surface", label: "Surface" },
  { key: "text", label: "Text" },
  { key: "textMuted", label: "Muted text" },
  { key: "onPrimary", label: "Button text" },
];

export function BrandScanPreview({ scan, site }: { scan: BrandDraft; site: string }) {
  const [logoBroken, setLogoBroken] = useState(false);
  const c = scan.colors;
  const t = scan.typography;
  const found = COLOURS.filter((f) => c[f.key]);
  const missing = COLOURS.filter((f) => !c[f.key]).map((f) => f.label.toLowerCase());
  const extra = Object.entries(c.semantic).filter((e): e is [string, string] => !!e[1]);
  const warnings = contrastWarnings(c);
  const base = scan.spacing.baseUnit ?? 8;
  const radius = scan.spacing.radius ?? 8;
  const heading = family(t.headingFont ?? t.bodyFont, "var(--serif)");
  const body = family(t.bodyFont, "var(--sans)");
  const sizes = Object.entries(t.scale);
  const weights = Object.entries(t.weights).filter(([, v]) => v !== null);
  const sure = scan.meta.providerConfidence?.overall;
  const voice = [scan.voice.tone && ["Tone", scan.voice.tone], scan.voice.energy && ["Energy", scan.voice.energy], scan.voice.audience && ["Audience", scan.voice.audience]].filter(Boolean) as [string, string][];

  return (
    <div className="scan" aria-label={`What Firecrawl took from ${site}`}>
      <div className="scan-head">
        <h4>What Firecrawl took from {site}</h4>
        <span>
          {scan.meta.mock ? "recorded answer · " : ""}
          {typeof sure === "number" ? `Firecrawl rates its own reading at ${Math.round(sure * 100)} %` : "no confidence given"}
        </span>
      </div>

      <div className="scan-grid">
        <section>
          <h5>Colours</h5>
          <div className="scan-colors">
            {found.map((f) => (
              <div className="scan-color" key={f.key}>
                <i style={{ background: c[f.key]! }} />
                <b>{f.label}</b>
                <code>{c[f.key]}</code>
              </div>
            ))}
            {extra.map(([k, v]) => (
              <div className="scan-color" key={k}>
                <i style={{ background: v }} />
                <b>{k[0].toUpperCase() + k.slice(1)}</b>
                <code>{v}</code>
              </div>
            ))}
          </div>
          {missing.length > 0 && <p className="hint">Not found on the page: {missing.join(", ")}.</p>}
          {warnings.map((w) => (
            <p key={w.pair} className="note warn">
              <b>{w.label}</b>: contrast {w.ratio.toFixed(2)}:1 ({w.foreground} on {w.background}). Readable text needs 4.5:1.
            </p>
          ))}
        </section>

        <section>
          <h5>Typefaces</h5>
          {t.headingFont || t.bodyFont ? (
            <>
              <p className="scan-specimen big" style={{ fontFamily: heading, fontWeight: t.weights.bold ?? 700 }}>
                {scan.meta.brandName ?? "Brand headline"}
              </p>
              <p className="scan-specimen" style={{ fontFamily: body, fontWeight: t.weights.regular ?? 400 }}>
                Body text looks like this, long enough to judge the letter shapes.
              </p>
              <dl className="facts">
                <dt>Headings</dt>
                <dd className={t.headingFont ? undefined : "nf"}>{t.headingFont ?? "not found"}{t.headingFromBody ? " (no separate heading font: the body font stands in)" : ""}</dd>
                <dt>Body</dt>
                <dd className={t.bodyFont ? undefined : "nf"}>{t.bodyFont ?? "not found"}</dd>
                <dt>Code</dt>
                <dd className={t.monoFont ? undefined : "nf"}>{t.monoFont ?? "not found"}</dd>
                <dt>Sizes</dt>
                <dd className={sizes.length ? undefined : "nf"}>{sizes.length ? sizes.map(([k, v]) => `${k} ${v}px`).join(" · ") : "not found"}</dd>
                <dt>Weights</dt>
                <dd className={weights.length ? undefined : "nf"}>{weights.length ? weights.map(([k, v]) => `${k} ${v}`).join(" · ") : "not found"}</dd>
              </dl>
            </>
          ) : (
            <p className="hint">No typeface found on the page.</p>
          )}
        </section>

        <section>
          <h5>Logo and shapes</h5>
          <div className="scan-logo" style={{ background: c.background ?? undefined }}>
            {scan.assets.logoUrl && !logoBroken ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={scan.assets.logoUrl} alt={`Logo of ${scan.meta.brandName ?? site}`} referrerPolicy="no-referrer" onError={() => setLogoBroken(true)} />
            ) : (
              <span>{scan.assets.logoUrl ? "The logo could not be loaded" : "no logo found"}</span>
            )}
          </div>
          {(scan.assets.logoSource === "favicon" || scan.assets.logoSource === "ogImage") && (
            <p className="hint">No logo was found: this is the site&rsquo;s {scan.assets.logoSource === "favicon" ? "browser icon" : "share picture"}.</p>
          )}
          <div className="scan-sample" style={{ background: c.background ?? "#FFFFFF", color: c.text ?? "#16171A", fontFamily: body, padding: base * 2 }}>
            <div style={{ background: c.surface ?? "transparent", borderRadius: Math.min(radius, 28), padding: base * 2, gap: base }}>
              <strong style={{ fontFamily: heading, fontWeight: t.weights.bold ?? 700 }}>Sample card</strong>
              <span style={{ color: c.textMuted ?? undefined }}>Corners, spacing and colours together.</span>
              <span className="scan-btn" style={{ background: c.primary ?? "#16171A", color: c.onPrimary ?? "#FFFFFF", borderRadius: radius, padding: `${base}px ${base * 2}px` }}>
                Sample button
              </span>
            </div>
          </div>
          <dl className="facts">
            <dt>Corners</dt>
            <dd className={scan.spacing.radius !== null ? undefined : "nf"}>{scan.spacing.radius !== null ? `${scan.spacing.radius}px` : "not found"}</dd>
            <dt>Base unit</dt>
            <dd className={scan.spacing.baseUnit !== null ? undefined : "nf"}>{scan.spacing.baseUnit !== null ? `${scan.spacing.baseUnit}px` : "not found"}</dd>
            <dt>Scheme</dt>
            <dd className={scan.colorScheme ? undefined : "nf"}>{scan.colorScheme ?? "not found"}</dd>
          </dl>
        </section>

        <section>
          <h5>Voice, as Firecrawl hears it</h5>
          {voice.length ? (
            <dl className="facts">
              {voice.map(([k, v]) => (
                <span key={k} style={{ display: "contents" }}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </span>
              ))}
            </dl>
          ) : (
            <p className="hint">Nothing about the voice came back.</p>
          )}
          <p className="hint">A model&rsquo;s guess from the page, not your brand&rsquo;s own words. It is shown here and used nowhere else.</p>
        </section>
      </div>

      <p className="hint scan-foot">
        How this counts: like any page of your site. The colours and typefaces are evidence next to your files; &ldquo;primary&rdquo;, &ldquo;secondary&rdquo; and &ldquo;accent&rdquo; are
        Firecrawl&rsquo;s suggestion for the roles and carry no weight of their own. Nothing here is confirmed until you confirm it.
      </p>
    </div>
  );
}
