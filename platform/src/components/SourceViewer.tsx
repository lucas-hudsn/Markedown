"use client";

import { ChevronLeft, ChevronRight, Download, ExternalLink, FileText, Globe, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { fmtDay, fmtTime, isHex } from "@/lib/brand";
import type { BrandSource, MasterBrand } from "@/lib/types";

interface SourcePreviewData {
  source: BrandSource;
  fileUrl: string | null;
  remoteUrl: string | null;
  originNote: string | null;
  uploadedAt: string | null;
  labels: Array<{ page: number; doc_type: string; confidence: number | null; note: string }>;
  colors: Array<{ value: string; role: string; count: number; salience: number }>;
  fonts: Array<{ value: string; role: string; count: number; salience: number }>;
  samples: Array<{
    page: number;
    location: string;
    kind: string;
    role: string;
    value: string;
    sample: string | null;
    detail: string | null;
  }>;
  coveredDocs: string[];
  totalEvidence: number;
}

interface Props {
  brand: MasterBrand;
  sources: BrandSource[];
  index: number;
  onIndexChange: (next: number) => void;
  onClose: () => void;
  onAsk: (q: string) => void;
}

export function SourceViewer({ brand, sources, index, onIndexChange, onClose, onAsk }: Props) {
  const source = sources[index];
  const [data, setData] = useState<SourcePreviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"document" | "extracted">("document");

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
      else if (ev.key === "ArrowLeft" && index > 0) onIndexChange(index - 1);
      else if (ev.key === "ArrowRight" && index < sources.length - 1) onIndexChange(index + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, onClose, onIndexChange, sources.length]);

  useEffect(() => {
    if (!source) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    setData(null);

    const url = `/api/sources?brandId=${encodeURIComponent(brand.brand_id)}&sha256=${encodeURIComponent(source.sha256)}`;
    fetch(url, { signal: ctrl.signal })
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as SourcePreviewData & { error?: string };
        if (!res.ok) throw new Error(json.error || `Failed to load source (${res.status})`);
        setData(json);
        setViewMode(json.fileUrl ? "document" : "extracted");
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Failed to load source preview");
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });

    return () => ctrl.abort();
  }, [brand.brand_id, source]);

  if (!source) return null;

  const isWeb = source.kind.toLowerCase() === "web";
  const avoidColors = new Set(brand.onboarding.avoid.colors.map((c) => c.toLowerCase()));
  const avoidFonts = new Set(brand.onboarding.avoid.fonts.map((f) => f.toLowerCase()));
  const canEmbedLive = Boolean(data?.fileUrl || (isWeb && source.url));
  const showEmbed = viewMode === "document" && canEmbedLive;

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog artifact-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="artifact-modal-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {isWeb ? <Globe size={16} /> : <FileText size={16} />}
              <b style={{ fontSize: 16 }} className="ellipsis">{source.name}</b>
              <span className="tag tag-neutral">{source.kind.toUpperCase()}</span>
              <span className="tag tag-neutral">{source.labelled_as}</span>
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              {source.pages} {source.pages === 1 ? "page" : "pages"} · SHA-256 <span className="mono">{source.sha256.slice(0, 8)}</span>
              {data?.uploadedAt ? ` · Indexed ${fmtDay(data.uploadedAt)}, ${fmtTime(data.uploadedAt)} UTC` : ""}
            </div>
          </div>

          {data?.fileUrl && (
            <a href={data.fileUrl} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
              <Download size={14} /> Open PDF
            </a>
          )}
          {data?.remoteUrl && (
            <a href={data.remoteUrl} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm">
              <ExternalLink size={14} /> {isWeb ? "Open page" : "Original PDF"}
            </a>
          )}
          <button
            type="button"
            className="btn btn-dark btn-sm"
            onClick={() => {
              onClose();
              onAsk(`Inspect source “${source.name}” and summarize what colors, fonts, and rules came from it.`);
            }}
          >
            <Sparkles size={14} /> Ask Copilot
          </button>
          <button type="button" className="btn btn-secondary btn-icon" aria-label="Close source preview" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="artifact-modal-body">
          <div className="artifact-stage-col">
            {canEmbedLive && (
              <div className="source-mode-bar">
                <div className="html-tabs" role="tablist" aria-label="Preview mode">
                  <button
                    type="button"
                    role="tab"
                    className="plain html-tab"
                    aria-selected={viewMode === "document"}
                    onClick={() => setViewMode("document")}
                  >
                    {data?.fileUrl ? "PDF document" : "Live page"}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className="plain html-tab"
                    aria-selected={viewMode === "extracted"}
                    onClick={() => setViewMode("extracted")}
                  >
                    Extracted evidence ({data?.totalEvidence ?? 0})
                  </button>
                </div>
                {viewMode === "document" && isWeb && source.url && (
                  <span className="muted" style={{ fontSize: 11.5 }}>
                    Some websites block framing — switch to Extracted evidence or open externally.
                  </span>
                )}
              </div>
            )}

            <div className="artifact-frame-shell">
              {loading ? (
                <div style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13 }} className="muted">
                  <span className="thinking-spinner" /> Loading source preview…
                </div>
              ) : error ? (
                <div className="warn" style={{ margin: 16 }}>{error}</div>
              ) : showEmbed ? (
                <iframe
                  title={source.name}
                  src={data?.fileUrl || source.url || ""}
                  className="artifact-iframe"
                />
              ) : (
                <div className="source-stage-scroll">
                  <div className="source-sheet">
                    {!data?.fileUrl && !isWeb && (
                      <div className="finding-card">
                        <FileText size={14} style={{ color: "var(--color-accent)", flex: "none", marginTop: 2 }} />
                        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                          <b>Extracted document preview</b>
                          <span className="muted">
                            {data?.originNote
                              ? data.originNote
                              : "The original PDF binary is not stored in this workspace — showing onboarding page labels and measured specimens."}
                          </span>
                          {data?.remoteUrl && (
                            <a href={data.remoteUrl} target="_blank" rel="noreferrer" style={{ fontWeight: 600 }}>
                              Open original PDF from source URL ↗
                            </a>
                          )}
                        </div>
                      </div>
                    )}

                    {data && data.labels.length > 0 && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        <div className="eyebrow">Page classifications</div>
                        {data.labels.map((l) => (
                          <div key={`${l.page}-${l.doc_type}`} className="source-page-card">
                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <span className="tag tag-neutral">Page {l.page}</span>
                              <span className="tag tag-accent-2">{l.doc_type}</span>
                              {l.confidence !== null && (
                                <span className="muted" style={{ fontSize: 11.5 }}>
                                  {Math.round(l.confidence * 100)}% confidence
                                </span>
                              )}
                            </div>
                            {l.note && <p style={{ fontSize: 13, color: "var(--color-text)" }}>{l.note}</p>}
                          </div>
                        ))}
                      </div>
                    )}

                    {data && data.samples.length > 0 ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                        <div className="eyebrow">
                          Measured specimens ({data.samples.length} of {data.totalEvidence})
                        </div>
                        <div className="divided">
                          {data.samples.map((item, i) => (
                            <div key={`${item.location}-${item.kind}-${i}`} className="source-sample-row">
                              <span className="tag tag-neutral tag-sm">{item.location}</span>
                              <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
                                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 12.5 }}>
                                  {item.kind === "color" && isHex(item.value) && (
                                    <span className="dot" style={{ width: 10, height: 10, background: item.value, border: "1px solid var(--color-divider)" }} />
                                  )}
                                  <b className={item.kind === "color" ? "mono" : undefined}>{item.value}</b>
                                  {item.role && <span className="muted">· {item.role}</span>}
                                  {item.detail && <span className="faint">({item.detail})</span>}
                                </div>
                                {item.sample && (
                                  <div className="muted ellipsis" style={{ fontSize: 12.5 }}>
                                    “{item.sample}”
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="muted" style={{ fontSize: 13 }}>No extracted specimens recorded for this source.</div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {sources.length > 1 && (
              <div className="artifact-pager">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={index === 0}
                  onClick={() => onIndexChange(index - 1)}
                >
                  <ChevronLeft size={14} /> Prev
                </button>
                <span className="muted" style={{ fontSize: 12, fontWeight: 600 }}>
                  Source {index + 1} of {sources.length}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={index === sources.length - 1}
                  onClick={() => onIndexChange(index + 1)}
                >
                  Next <ChevronRight size={14} />
                </button>
              </div>
            )}
          </div>

          <aside className="artifact-meta-col">
            <div>
              <div className="eyebrow">Source metadata</div>
              <div className="source-meta-list">
                <div><span className="muted">Kind</span><b>{source.kind.toUpperCase()}</b></div>
                <div><span className="muted">Labelled as</span><b>{source.labelled_as}</b></div>
                <div><span className="muted">Pages</span><b>{source.pages}</b></div>
                <div><span className="muted">Evidence</span><b>{data?.totalEvidence ?? "—"}</b></div>
                <div><span className="muted">Checksum</span><span className="mono" title={source.sha256}>{source.sha256.slice(0, 12)}</span></div>
              </div>
            </div>

            {data && data.coveredDocs.length > 0 && (
              <div>
                <div className="eyebrow" style={{ marginBottom: 8 }}>Covers document plan</div>
                <div className="chips" style={{ gap: 6 }}>
                  {data.coveredDocs.map((doc) => (
                    <span key={doc} className="tag tag-accent-2">{doc}</span>
                  ))}
                </div>
              </div>
            )}

            {data && data.colors.length > 0 && (
              <div>
                <div className="eyebrow" style={{ marginBottom: 8 }}>Measured colors ({data.colors.length})</div>
                <div className="chips" style={{ gap: 6 }}>
                  {data.colors.map((c) => {
                    const banned = avoidColors.has(c.value.toLowerCase());
                    return (
                      <span className={`tag ${banned ? "tag-accent" : "tag-neutral"}`} key={c.value} title={`${c.role} · ${c.count}×`}>
                        {isHex(c.value) && <span className="dot" style={{ width: 9, height: 9, background: c.value, marginRight: 5 }} />}
                        <span className="mono">{c.value}</span>
                        {banned ? " (avoid)" : ""}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {data && data.fonts.length > 0 && (
              <div>
                <div className="eyebrow" style={{ marginBottom: 8 }}>Measured fonts ({data.fonts.length})</div>
                <div className="chips" style={{ gap: 6 }}>
                  {data.fonts.map((f) => {
                    const banned = avoidFonts.has(f.value.toLowerCase());
                    return (
                      <span className={`tag ${banned ? "tag-accent" : "tag-neutral"}`} key={f.value} title={`${f.role} · ${f.count}×`}>
                        {f.value}
                        {banned ? " (avoid)" : ""}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
