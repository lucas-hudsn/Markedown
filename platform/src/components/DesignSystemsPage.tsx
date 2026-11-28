"use client";

import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  FileText,
  Layers,
  Mail,
  Monitor,
  Printer,
  Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";
import { fontStack } from "@/lib/brand";
import type { DesignSystemIndex, DocumentDesignSystem, MasterBrand } from "@/lib/types";

interface Props {
  brand: MasterBrand;
  initialDocId?: string | null;
  onAsk: (q: string) => void;
}

function formatCssBlock(doc: DocumentDesignSystem): string {
  const lines = Object.entries(doc.css_variables).map(([k, v]) => `  ${k}: ${v};`);
  return `/* ${doc.brand.name} — ${doc.document.label} (${doc.document.page.format}) */\n:root {\n${lines.join("\n")}\n}`;
}

export function DesignSystemsPage({ brand, initialDocId, onAsk }: Props) {
  const [index, setIndex] = useState<DesignSystemIndex | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(initialDocId ?? null);
  const [doc, setDoc] = useState<DocumentDesignSystem | null>(null);
  const [loadingIndex, setLoadingIndex] = useState(true);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [showCss, setShowCss] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadingIndex(true);
    setIndex(null);
    setDoc(null);

    fetch(`/api/design-systems?brandId=${encodeURIComponent(brand.brand_id)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { index?: DesignSystemIndex | null; doc?: DocumentDesignSystem | null }) => {
        if (cancelled) return;
        const idx = data.index ?? null;
        setIndex(idx);
        const preferred =
          initialDocId && idx?.documents.some((d) => d.id === initialDocId)
            ? initialDocId
            : idx?.documents[0]?.id ?? null;
        setSelectedId(preferred);
        if (data.doc && data.doc.document.id === preferred) {
          setDoc(data.doc);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingIndex(false);
      });

    return () => {
      cancelled = true;
    };
  }, [brand.brand_id, initialDocId]);

  useEffect(() => {
    if (!selectedId) return;
    if (doc && doc.document.id === selectedId && doc.brand.id === brand.brand_id) return;
    let cancelled = false;
    setLoadingDoc(true);

    fetch(
      `/api/design-systems?brandId=${encodeURIComponent(brand.brand_id)}&docId=${encodeURIComponent(selectedId)}`,
      { cache: "no-store" },
    )
      .then((r) => r.json())
      .then((data: { doc?: DocumentDesignSystem }) => {
        if (!cancelled && data.doc) setDoc(data.doc);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingDoc(false);
      });

    return () => {
      cancelled = true;
    };
  }, [brand.brand_id, selectedId, doc]);

  const copyCss = async () => {
    if (!doc) return;
    try {
      await navigator.clipboard.writeText(formatCssBlock(doc));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard errors
    }
  };

  if (loadingIndex) {
    return (
      <div className="page" data-screen-label="Design systems">
        <section className="page-head">
          <div>
            <div className="sync-line">Per-document layout, typography, blocks &amp; CSS tokens</div>
            <h1>Design systems</h1>
          </div>
        </section>
        <div className="panel muted" style={{ fontSize: 13 }}>Loading design systems…</div>
      </div>
    );
  }

  if (!index || index.documents.length === 0) {
    return (
      <div className="page" data-screen-label="Design systems">
        <section className="page-head">
          <div>
            <div className="sync-line">Per-document layout, typography, blocks &amp; CSS tokens</div>
            <h1>Design systems</h1>
          </div>
        </section>
        <section className="panel" style={{ maxWidth: 620 }}>
          <div className="panel-title">No design-system files found</div>
          <p className="muted" style={{ fontSize: 14, margin: 0 }}>
            Run onboarding for {brand.identity.name} to generate per-document specs in{" "}
            <code className="mono">output/design-systems/</code>.
          </p>
        </section>
      </div>
    );
  }

  const page = doc?.document.page;
  const pageBg = doc?.colors.background?.value || "#FFFFFF";
  const pageText = doc?.colors.text?.value || "#252525";
  const sampleLine = brand.identity.tagline || `${brand.identity.name} — ${doc?.document.label ?? ""}`;

  return (
    <div className="page" data-screen-label="Design systems">
      <section className="page-head">
        <div>
          <div className="sync-line">
            {index.count} document systems · brand v{index.rule_set_version} · extracted from design-systems/*.json
          </div>
          <h1>Design systems</h1>
        </div>
        {doc && (
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setShowCss((s) => !s)}>
              <Code2 size={14} /> {showCss ? "Hide CSS" : "CSS tokens"}
            </button>
            <button
              type="button"
              className="btn btn-dark"
              onClick={() =>
                onAsk(
                  `Generate a complete on-brand HTML ${doc.document.label} following design-systems/${doc.document.id}.json.`,
                )
              }
            >
              <Sparkles size={14} /> Generate {doc.document.label.toLowerCase()}
            </button>
          </>
        )}
      </section>

      <div className="ds-layout">
        {/* Left selector list */}
        <aside className="panel ds-nav" aria-label="Document design systems">
          <div className="eyebrow" style={{ padding: "2px 6px 6px" }}>Documents ({index.documents.length})</div>
          {index.documents.map((item) => {
            const active = item.id === selectedId;
            return (
              <button
                key={item.id}
                type="button"
                className="plain ds-item"
                data-active={active}
                onClick={() => {
                  setSelectedId(item.id);
                  setShowCss(false);
                }}
              >
                <div className="ds-item-top">
                  <span className="ds-item-name ellipsis">{item.label}</span>
                  {item.drift_in_examples > 0 && (
                    <span className="tag tag-accent tag-sm">{item.drift_in_examples} drift</span>
                  )}
                </div>
                <div className="ds-item-meta">
                  <span>{item.format}</span>
                  <span>·</span>
                  <span>{item.medium}</span>
                  {item.has_example && (
                    <>
                      <span>·</span>
                      <span style={{ color: "var(--color-accent-2-700)", fontWeight: 600 }}>Example</span>
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </aside>

        {/* Right live spec sheet */}
        <div className="ds-detail">
          {loadingDoc || !doc ? (
            <div className="panel muted" style={{ fontSize: 13 }}>Loading specification…</div>
          ) : (
            <>
              {/* Format & geometry overview */}
              <section className="panel" style={{ gap: 14 }}>
                <div className="panel-head">
                  <div className="ds-doc-icon">
                    {doc.document.archetype.id === "email" ? (
                      <Mail size={18} />
                    ) : doc.document.medium === "screen" ? (
                      <Monitor size={18} />
                    ) : (
                      <Printer size={18} />
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <b style={{ fontSize: 17 }}>{doc.document.label}</b>
                      <span className="tag tag-neutral">{doc.document.archetype.label}</span>
                      {doc.status.ready && <span className="tag tag-accent-2">Ready</span>}
                      {doc.status.drift_in_examples > 0 && (
                        <span className="tag tag-accent">
                          {doc.status.drift_in_examples} drift in uploaded examples
                        </span>
                      )}
                    </div>
                    {doc.document.why && (
                      <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{doc.document.why}</div>
                    )}
                  </div>
                </div>

                {page && (
                  <div className="ds-specs">
                    <div className="ds-spec-box">
                      <div className="eyebrow">Format</div>
                      <b>{page.format}</b>
                      <span className="muted" style={{ fontSize: 11.5 }}>{page.orientation} · {doc.document.medium}</span>
                    </div>
                    <div className="ds-spec-box">
                      <div className="eyebrow">Dimensions</div>
                      <b className="mono" style={{ fontSize: 13 }}>
                        {page.width ?? "Auto"} × {page.height ?? "Auto"} {page.unit}
                      </b>
                      <span className="muted" style={{ fontSize: 11.5 }}>{page.columns} col grid</span>
                    </div>
                    <div className="ds-spec-box">
                      <div className="eyebrow">Margins ({page.unit})</div>
                      <b className="mono" style={{ fontSize: 13 }}>
                        {page.margins.top} / {page.margins.right} / {page.margins.bottom} / {page.margins.left}
                      </b>
                      <span className="muted" style={{ fontSize: 11.5 }}>Top · Right · Bottom · Left</span>
                    </div>
                    <div className="ds-spec-box">
                      <div className="eyebrow">Base body</div>
                      <b className="mono" style={{ fontSize: 13 }}>{doc.typography.body_size}</b>
                      <span className="muted" style={{ fontSize: 11.5 }}>Unit: {doc.typography.unit}</span>
                    </div>
                  </div>
                )}

                {showCss && (
                  <div className="ds-css-box">
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                      <span className="eyebrow">CSS custom properties</span>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={copyCss}>
                        {copied ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy CSS</>}
                      </button>
                    </div>
                    <pre className="json" style={{ maxHeight: 240 }}>{formatCssBlock(doc)}</pre>
                  </div>
                )}
              </section>

              {/* Visual block wireframes */}
              <section className="panel" style={{ gap: 14 }}>
                <div className="panel-head">
                  <Layers size={16} style={{ color: "var(--color-neutral-700)" }} />
                  <div className="panel-title">Document blocks</div>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {doc.blocks.length} components styled with live tokens &amp; WCAG contrast
                  </span>
                </div>
                <div className="ds-block-grid">
                  {doc.blocks.map((b) => {
                    const fill = b.colors.fill?.value || pageBg;
                    const fg = b.colors.text?.value || pageText;
                    const contrastInfo = b.contrast?.[0];
                    return (
                      <div className="ds-block-card" key={b.id}>
                        <div
                          className="ds-block-preview"
                          style={{
                            background: fill,
                            color: fg,
                            fontFamily: fontStack(b.typography.font),
                            fontWeight: b.typography.weight >= 500 ? 600 : 400,
                          }}
                        >
                          <div className="ds-block-top">
                            <span style={{ fontSize: 11, opacity: 0.72, fontFamily: "var(--font-body)", fontWeight: 600 }}>
                              {b.type_role} · {b.typography.size}
                            </span>
                            {b.required && (
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  padding: "2px 7px",
                                  borderRadius: 999,
                                  background: "rgba(128,128,128,0.22)",
                                  fontFamily: "var(--font-body)",
                                }}
                              >
                                Required
                              </span>
                            )}
                          </div>
                          <div className="ds-block-sample">{b.label}</div>
                          <div style={{ fontSize: 11, opacity: 0.78, fontFamily: "var(--font-body)" }}>
                            Holds: {b.holds.join(", ")}
                          </div>
                        </div>
                        <div className="ds-block-foot">
                          <span className="mono muted" style={{ fontSize: 11 }}>
                            {b.typography.font} · {fg}
                          </span>
                          {contrastInfo && (
                            <span className={`tag tag-sm ${contrastInfo.passes ? "tag-accent-2" : "tag-accent"}`}>
                              {contrastInfo.passes ? "✓" : "!"} {contrastInfo.ratio.toFixed(1)}:1
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Color roles + Type scale */}
              <section className="grid-2">
                <div className="panel" style={{ gap: 10 }}>
                  <div className="panel-title">Type scale ({doc.typography.unit})</div>
                  <div className="divided">
                    {Object.entries(doc.typography.roles).map(([role, t]) => (
                      <div className="ds-type-row" key={role}>
                        <span className="muted" style={{ fontSize: 12, fontWeight: 600, textTransform: "capitalize" }}>
                          {role}
                        </span>
                        <span
                          className="ellipsis"
                          style={{
                            fontFamily: fontStack(t.font),
                            fontSize: `clamp(12px, ${t.size}, 24px)`,
                            fontWeight: t.weight >= 500 ? 600 : 400,
                          }}
                        >
                          {sampleLine}
                        </span>
                        <span className="mono muted" style={{ fontSize: 11, textAlign: "right", whiteSpace: "nowrap" }}>
                          {t.font} · {t.size}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="panel" style={{ gap: 12 }}>
                  <div className="panel-title">Format guidance &amp; rules</div>
                  {doc.rules.format_guidance.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <div className="eyebrow">Layout guidance</div>
                      {doc.rules.format_guidance.map((g, i) => (
                        <div key={i} className="ds-rule-line">
                          <CheckCircle2 size={14} style={{ color: "var(--color-accent-2)", flex: "none", marginTop: 2 }} />
                          <span>{g}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {doc.rules.brand.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <div className="eyebrow">Active brand rules</div>
                      {doc.rules.brand.map((r) => (
                        <div key={r.id} className="ds-rule-line">
                          <FileText size={14} style={{ color: "var(--color-neutral-600)", flex: "none", marginTop: 2 }} />
                          <span>{r.statement}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {doc.status.notes && doc.status.notes.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <div className="eyebrow">Notes</div>
                      {doc.status.notes.map((n, i) => (
                        <div key={i} className="ds-rule-line muted">
                          <AlertTriangle size={14} style={{ color: "var(--color-neutral-500)", flex: "none", marginTop: 2 }} />
                          <span>{n}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              {/* Color mapping for this format */}
              <section className="panel" style={{ gap: 12 }}>
                <div className="panel-head">
                  <div className="panel-title">Color role mapping</div>
                  <span className="muted" style={{ fontSize: 12 }}>Includes computed accessible on-color pairs</span>
                </div>
                <div className="ds-color-grid">
                  {Object.entries(doc.colors).map(([role, tok]) => (
                    <div className="ds-color-chip" key={role}>
                      <span className="ds-color-swatch" style={{ background: tok.value }} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700 }}>{role}</div>
                        <div className="mono muted ellipsis" style={{ fontSize: 11 }}>
                          {tok.value} · {tok.name}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
