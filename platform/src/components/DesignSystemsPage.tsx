"use client";

import {
  Braces,
  Check,
  CircleAlert,
  CircleCheck,
  Copy,
  FilePlus2,
  FileText,
  Info,
  Layers,
  LayoutTemplate,
} from "lucide-react";
import { useEffect, useState } from "react";
import { fontStack } from "@/lib/brand";
import type { DesignSystemIndex, DocumentDesignSystem, MasterBrand } from "@/lib/types";
import { highlightCode } from "./Dialogs";
import { docIcon } from "./docIcon";
import { Icon } from "./Icon";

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
            <h1>Design systems</h1>
            <div className="page-sub">Per-document layout, typography, blocks &amp; CSS tokens</div>
          </div>
        </section>
        <div className="ds-layout" aria-busy="true">
          <aside className="panel ds-nav">
            <span className="loading-line ds-loading-label"><span className="thinking-spinner" aria-hidden="true" />Loading design systems…</span>
            {Array.from({ length: 10 }, (_, i) => (
              <div className="ds-skel-item" key={i} aria-hidden="true">
                <span className="skeleton" style={{ height: 12, width: `${70 - (i % 3) * 12}%` }} />
                <span className="skeleton" style={{ height: 10, width: "38%" }} />
              </div>
            ))}
          </aside>
          <div className="ds-detail" aria-busy="true">
            <DetailSkeleton />
          </div>
        </div>
      </div>
    );
  }

  if (!index || index.documents.length === 0) {
    return (
      <div className="page" data-screen-label="Design systems">
        <section className="page-head">
          <div>
            <h1>Design systems</h1>
            <div className="page-sub">Per-document layout, typography, blocks &amp; CSS tokens</div>
          </div>
        </section>
        <section className="empty">
          <span className="empty-icon"><Icon icon={Layers} size={16} /></span>
          <div className="empty-title">No design-system files found</div>
          <p className="empty-text">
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
          <div className="sync-line" title="Extracted from design-systems/*.json">
            {index.count} document systems · brand v{index.rule_set_version}
          </div>
          <h1>Design systems</h1>
        </div>
        {doc && (
          <>
            <button type="button" className="btn btn-raised" onClick={() => setShowCss((s) => !s)}>
              <Icon icon={Braces} size={14} /> {showCss ? "Hide CSS" : "CSS tokens"}
            </button>
            <button
              type="button"
              className="btn btn-accent"
              onClick={() =>
                onAsk(
                  `Generate a complete on-brand HTML ${doc.document.label} following design-systems/${doc.document.id}.json.`,
                )
              }
            >
              <Icon icon={FilePlus2} size={14} /> Generate {doc.document.label.toLowerCase()}
            </button>
          </>
        )}
      </section>

      <div className="ds-layout">
        {/* Left selector list */}
        <aside className="panel ds-nav" aria-label="Document design systems">
          <div className="eyebrow eyebrow-count">Documents <span className="count">{index.documents.length}</span></div>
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
                  <Icon icon={docIcon(`${item.id} ${item.label}`)} size={14} className="ds-item-icon" />
                  <span className="ds-item-name ellipsis" title={item.label}>{item.label}</span>
                </div>
                <div className="ds-item-meta">
                  <span>{item.format}</span>
                  <span>·</span>
                  <span>{item.medium}</span>
                  {item.has_example && (
                    <>
                      <span>·</span>
                      <span className="ds-example">Example</span>
                    </>
                  )}
                  {/* drift is meta, never a pill in the title row: the name always gets the full width */}
                  {item.drift_in_examples > 0 && (
                    <>
                      <span>·</span>
                      <span className="ds-drift">{item.drift_in_examples} drift</span>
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
            <DetailSkeleton label="Loading specification…" />
          ) : (
            <>
              {/* Format & geometry overview */}
              <section className="panel" style={{ gap: 14 }}>
                <div className="panel-head">
                  {/* the same glyph per document type as Brand kit › Document plan and the list on the left */}
                  <div className="ds-doc-icon">
                    <Icon icon={docIcon(`${doc.document.id} ${doc.document.label}`)} size={14} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="modal-title-row">
                      <b className="modal-title">{doc.document.label}</b>
                      <span className="tag tag-neutral">{doc.document.archetype.label}</span>
                      {doc.status.ready && <span className="tag tag-accent-2">Ready</span>}
                      {doc.status.drift_in_examples > 0 && (
                        <span className="tag tag-accent">
                          {doc.status.drift_in_examples} drift in uploaded examples
                        </span>
                      )}
                    </div>
                    {doc.document.why && (
                      <div className="muted ds-doc-why">{doc.document.why}</div>
                    )}
                  </div>
                </div>

                {page && (
                  <div className="ds-specs">
                    <div className="ds-spec-box">
                      <div className="eyebrow">Format</div>
                      <b>{page.format}</b>
                      <span className="muted ds-spec-sub">{page.orientation} · {doc.document.medium}</span>
                    </div>
                    <div className="ds-spec-box">
                      <div className="eyebrow">Dimensions</div>
                      <b>
                        {page.width ?? "Auto"} × {page.height ?? "Auto"} {page.unit}
                      </b>
                      <span className="muted ds-spec-sub">{page.columns} col grid</span>
                    </div>
                    <div className="ds-spec-box">
                      <div className="eyebrow">Margins ({page.unit})</div>
                      <b>
                        {page.margins.top} / {page.margins.right} / {page.margins.bottom} / {page.margins.left}
                      </b>
                      <span className="muted ds-spec-sub">Top · Right · Bottom · Left</span>
                    </div>
                    <div className="ds-spec-box">
                      <div className="eyebrow">Base body</div>
                      <b>{doc.typography.body_size}</b>
                      <span className="muted ds-spec-sub">Unit: {doc.typography.unit}</span>
                    </div>
                  </div>
                )}

                {showCss && (
                  <div className="ds-css-box">
                    <div className="code">
                      <div className="code-header">
                        <span>CSS custom properties</span>
                        <button type="button" className="btn btn-ghost btn-xs" onClick={copyCss}>
                          {copied ? <><Icon icon={Check} size={12} /> Copied</> : <><Icon icon={Copy} size={12} /> Copy CSS</>}
                        </button>
                      </div>
                      <pre className="json" style={{ maxHeight: 240 }}>{highlightCode(formatCssBlock(doc), "css")}</pre>
                    </div>
                  </div>
                )}
              </section>

              {/* Visual block wireframes */}
              <section className="panel" style={{ gap: 14 }}>
                <div className="panel-head">
                  <Icon icon={LayoutTemplate} size={16} />
                  <div className="panel-title">Document blocks</div>
                  <span className="muted">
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
                          <span className="ds-block-token ellipsis" title={`${b.typography.font} · ${fg}`}>
                            {b.typography.font} · <span className="mono">{fg}</span>
                          </span>
                          {contrastInfo && (
                            <span className={`tag tag-sm ${contrastInfo.passes ? "tag-accent-2" : "tag-red"}`}>
                              <Icon icon={contrastInfo.passes ? Check : CircleAlert} size={12} />
                              {contrastInfo.ratio.toFixed(1)}:1
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Color roles + Type scale */}
              <section className="grid-2 grid-2-top">
                <div className="panel" style={{ gap: 10 }}>
                  <div className="panel-head"><div className="panel-title">Type scale ({doc.typography.unit})</div></div>
                  <div className="divided">
                    {Object.entries(doc.typography.roles).map(([role, t]) => (
                      <div className="ds-type-row" key={role}>
                        <span className="muted ds-type-role">
                          {role}
                        </span>
                        <span
                          className="ds-type-sample"
                          style={{
                            fontFamily: fontStack(t.font),
                            fontSize: `clamp(12px, ${t.size}, 24px)`,
                            fontWeight: t.weight >= 500 ? 600 : 400,
                          }}
                        >
                          {sampleLine}
                        </span>
                        <span className="mono ds-type-meta">
                          {t.font} · {t.size}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="panel" style={{ gap: 12 }}>
                  <div className="panel-head"><div className="panel-title">Format guidance &amp; rules</div></div>
                  {doc.rules.format_guidance.length > 0 && (
                    <div className="ds-rule-group">
                      <div className="eyebrow">Layout guidance</div>
                      {doc.rules.format_guidance.map((g, i) => (
                        <div key={i} className="ds-rule-line">
                          <Icon icon={CircleCheck} size={14} className="finding-ok" />
                          <span>{g}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {doc.rules.brand.length > 0 && (
                    <div className="ds-rule-group">
                      <div className="eyebrow">Active brand rules</div>
                      {doc.rules.brand.map((r) => (
                        <div key={r.id} className="ds-rule-line">
                          <Icon icon={FileText} size={14} style={{ color: "var(--text-4)" }} />
                          <span>{r.statement}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {doc.status.notes && doc.status.notes.length > 0 && (
                    <div className="ds-rule-group">
                      <div className="eyebrow">Notes</div>
                      {doc.status.notes.map((n, i) => (
                        <div key={i} className="ds-rule-line muted">
                          <Icon icon={Info} size={14} style={{ color: "var(--text-4)" }} />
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
                  <span className="muted">Includes computed accessible on-color pairs</span>
                </div>
                <div className="ds-color-grid">
                  {Object.entries(doc.colors).map(([role, tok]) => (
                    <div className="ds-color-chip" key={role}>
                      <span className="ds-color-swatch" style={{ background: tok.value }} />
                      <div style={{ minWidth: 0 }}>
                        <div className="ds-color-role">{role}</div>
                        <div className="ellipsis ds-mono-sm" title={tok.name ? `${tok.value} · ${tok.name}` : tok.value}>
                          <span className="mono">{tok.value}</span>
                          {tok.name && <span className="ds-color-name"> · {tok.name}</span>}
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

/** Skeleton of the spec sheet: the header card and a 3-column block grid, so nothing jumps when it loads. */
function DetailSkeleton({ label }: { label?: string }) {
  return (
    <>
      <section className="panel" style={{ gap: 14, minHeight: 150 }}>
        {label && <span className="loading-line"><span className="thinking-spinner" aria-hidden="true" />{label}</span>}
        <span className="skeleton" style={{ height: 14, width: "32%" }} aria-hidden="true" />
        <span className="skeleton" style={{ height: 10, width: "54%" }} aria-hidden="true" />
        <span className="skeleton" style={{ height: 64, width: "100%", borderRadius: 10 }} aria-hidden="true" />
      </section>
      <section className="panel" style={{ gap: 14 }} aria-hidden="true">
        <span className="skeleton" style={{ height: 14, width: "40%" }} />
        <div className="ds-block-grid">
          {Array.from({ length: 6 }, (_, i) => (
            <span className="skeleton ds-skel-card" key={i} />
          ))}
        </div>
      </section>
    </>
  );
}
