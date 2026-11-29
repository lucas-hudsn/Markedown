"use client";

import { ArrowUpRight, ChevronLeft, ChevronRight, ExternalLink, FileText, Globe, Info, Ruler, ScanText, Shapes, Sparkle, Tag, TriangleAlert, Type, X } from "lucide-react";
import { useEffect, useState } from "react";
import { fmtDay, fmtTime, isHex } from "@/lib/brand";
import type { BrandSource, MasterBrand } from "@/lib/types";
import { Icon } from "./Icon";
import { EmptyGlyph } from "./Illustrations";
import { Th } from "./ArtifactsTable";

/** Source kind as a sentence-case label ("Web", "PDF", "Social"); pills are never all-caps. */
export function kindLabel(kind: string): string {
  const k = kind.trim();
  if (/^pdf$/i.test(k)) return "PDF";
  return k.charAt(0).toUpperCase() + k.slice(1).toLowerCase();
}

/** Source / page label slug ("brand-guideline") as sentence case ("Brand guideline"); the slug stays in the tooltip. */
const ACRONYM: Record<string, string> = { saas: "SaaS", pdf: "PDF", faq: "FAQ", url: "URL", api: "API", ai: "AI", b2b: "B2B", b2c: "B2C", ui: "UI" };
export function humanLabel(slug: string): string {
  const words = slug.replace(/[-_]+/g, " ").trim().split(/\s+/).map((w) => ACRONYM[w.toLowerCase()] ?? w);
  const t = words.join(" ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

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
  // the per-row page chip only earns its column when specimens come from more than one place
  const multiLocation = new Set((data?.samples ?? []).map((x) => x.location)).size > 1;
  // the header keeps its shape in every state: a web source can always be opened, even while loading or failed
  const openUrl = data?.remoteUrl ?? (isWeb ? source.url || null : null);

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog artifact-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="artifact-modal-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="modal-title-row">
              <span className="modal-title-icon"><Icon icon={isWeb ? Globe : FileText} size={14} /></span>
              <b className="modal-title ellipsis">{source.name}</b>
              <span className="tag tag-neutral">{kindLabel(source.kind)}</span>
              <span className="tag tag-blue" title={source.labelled_as}>{humanLabel(source.labelled_as)}</span>
            </div>
            <div className="modal-sub">
              {source.pages} {source.pages === 1 ? "page" : "pages"} · SHA-256 <span className="mono">{source.sha256.slice(0, 8)}</span>
              {data?.uploadedAt ? ` · Indexed ${fmtDay(data.uploadedAt)}, ${fmtTime(data.uploadedAt)} UTC` : ""}
            </div>
          </div>

          {data?.fileUrl && (
            <a href={data.fileUrl} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
              <Icon icon={ExternalLink} size={14} /> Open PDF
            </a>
          )}
          {openUrl && (
            <a href={openUrl} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
              <Icon icon={ExternalLink} size={14} /> {isWeb ? "Open page" : "Original PDF"}
            </a>
          )}
          <button
            type="button"
            className="btn btn-raised btn-sm"
            onClick={() => {
              onClose();
              onAsk(`Inspect source “${source.name}” and summarize what colors, fonts, and rules came from it.`);
            }}
          >
            <Icon icon={Sparkle} size={14} /> Ask Copilot
          </button>
          <button type="button" className="btn btn-secondary btn-icon" aria-label="Close source preview" onClick={onClose}>
            <Icon icon={X} size={16} />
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
                    Extracted evidence <span className="count" data-unknown={!data}>{data ? data.totalEvidence : "—"}</span>
                  </button>
                </div>
                {/* framing advice is a tooltip on an info glyph, and only when there is evidence to switch to */}
                {viewMode === "document" && isWeb && source.url && !loading && !error && (data?.totalEvidence ?? 0) > 0 && (
                  <span
                    className="tip source-mode-note"
                    tabIndex={0}
                    aria-label="Some websites block framing — switch to Extracted evidence or open externally."
                    data-tip="Some websites block framing — switch to Extracted evidence or open externally."
                  >
                    <Icon icon={Info} size={14} />
                  </span>
                )}
              </div>
            )}

            <div className="artifact-frame-shell">
              {loading ? (
                <div className="loading-line">
                  <span className="thinking-spinner" /> Loading source preview…
                </div>
              ) : error ? (
                <div className="stage-error" role="alert">
                  <span className="empty-icon"><Icon icon={TriangleAlert} size={16} /></span>
                  <div className="stage-error-title">{error}</div>
                  {openUrl && (
                    <div className="stage-error-actions">
                      <a href={openUrl} target="_blank" rel="noreferrer" className="btn btn-raised btn-sm">
                        <Icon icon={ExternalLink} size={14} /> {isWeb ? "Open page" : "Original PDF"}
                      </a>
                    </div>
                  )}
                </div>
              ) : showEmbed && data?.fileUrl ? (
                // the stored PDF is a sheet on the stage: the same paper chrome as a slide (radius, hairline, soft
                // shadow); the sheet clips the browser viewer's gutters
                <div className="pdf-sheet">
                  <iframe
                    title={source.name}
                    // a stored PDF opens without Chrome's dark viewer toolbar and thumbnail rail (frame only;
                    // "Open PDF" above still opens the full viewer)
                    src={`${data.fileUrl}#toolbar=0&navpanes=0&view=FitH`}
                    className="artifact-iframe pdf-frame"
                  />
                </div>
              ) : showEmbed ? (
                <iframe title={source.name} src={source.url || ""} className="artifact-iframe" />
              ) : (
                <div className="source-stage-scroll">
                  <div className="source-sheet">
                    {!data?.fileUrl && !isWeb && (
                      <div className="finding-card">
                        <Icon icon={FileText} size={14} className="finding-info" />
                        <div className="stack-4">
                          <b>Extracted document preview</b>
                          <span className="muted">
                            {data?.originNote
                              ? data.originNote
                              : "The original PDF binary is not stored in this workspace — showing onboarding page labels and measured specimens."}
                          </span>
                          {data?.remoteUrl && (
                            <a href={data.remoteUrl} target="_blank" rel="noreferrer" className="inline-link">
                              Open original PDF from source URL <Icon icon={ArrowUpRight} size={12} />
                            </a>
                          )}
                        </div>
                      </div>
                    )}

                    {data && data.labels.length > 0 && (
                      <div className="stack-8">
                        <div className="eyebrow">Page classifications</div>
                        <div>
                          {data.labels.map((l) => (
                            <div key={`${l.page}-${l.doc_type}`} className="source-page-card">
                              <span className="tag tag-neutral">Page {l.page}</span>
                              <span className="tag tag-blue" title={l.doc_type}>{humanLabel(l.doc_type)}</span>
                              {l.confidence !== null && (
                                <span className="muted" style={{ fontSize: 12 }}>
                                  {Math.round(l.confidence * 100)}% confidence
                                </span>
                              )}
                              {l.note && <p>{l.note}</p>}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {data && data.samples.length > 0 ? (
                      <div className="stack-8">
                        <div className="eyebrow eyebrow-count">
                          Measured specimens <span className="count">{data.samples.length} of {data.totalEvidence}</span>
                        </div>
                        <div className="spec-table">
                          <table className="table">
                            <colgroup>
                              {multiLocation && <col style={{ width: 96 }} />}
                              <col style={{ width: 150 }} />
                              <col style={{ width: 112 }} />
                              <col style={{ width: 170 }} />
                              <col />
                            </colgroup>
                            <thead>
                              <tr>
                                {multiLocation && <Th icon={FileText}>Page</Th>}
                                <Th icon={Shapes}>Value</Th>
                                <Th icon={Tag}>Role</Th>
                                <Th icon={Ruler}>Size</Th>
                                <Th icon={Type}>Sample</Th>
                              </tr>
                            </thead>
                            <tbody>
                              {data.samples.map((item, i) => (
                                <tr key={`${item.location}-${item.kind}-${i}`}>
                                  {multiLocation && <td className="muted">{item.location}</td>}
                                  <td title={item.value}>
                                    <span className="spec-value">
                                      {item.kind === "color" && isHex(item.value) && (
                                        <span className="dot" style={{ background: item.value }} />
                                      )}
                                      <span className={item.kind === "color" ? "mono ellipsis" : "ellipsis"}>{item.value}</span>
                                    </span>
                                  </td>
                                  <td className="muted">{item.role}</td>
                                  <td className="muted" title={item.detail ?? undefined}>{item.detail}</td>
                                  <td className="muted" title={item.sample ?? undefined}>{item.sample ? `“${item.sample}”` : ""}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : (
                      <div className="empty-line"><EmptyGlyph icon={ScanText} />No extracted specimens recorded for this source.</div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {sources.length > 1 && (
              <div className="artifact-pager">
                <button
                  type="button"
                  className="btn btn-raised btn-sm"
                  disabled={index === 0}
                  onClick={() => onIndexChange(index - 1)}
                >
                  <Icon icon={ChevronLeft} size={14} /> Prev
                </button>
                <span className="pager-label">
                  Source {index + 1} of {sources.length}
                </span>
                <button
                  type="button"
                  className="btn btn-raised btn-sm"
                  disabled={index === sources.length - 1}
                  onClick={() => onIndexChange(index + 1)}
                >
                  Next <Icon icon={ChevronRight} size={14} />
                </button>
              </div>
            )}
          </div>

          <aside className="artifact-meta-col">
            <div>
              <div className="eyebrow">Source metadata</div>
              <div className="source-meta-list">
                <div><span className="muted">Kind</span><b>{kindLabel(source.kind)}</b></div>
                <div><span className="muted">Labelled as</span><b title={source.labelled_as}>{humanLabel(source.labelled_as)}</b></div>
                <div><span className="muted">Pages</span><b>{source.pages}</b></div>
                <div><span className="muted">Evidence</span><b data-unknown={!data}>{data ? data.totalEvidence : "—"}</b></div>
                <div><span className="muted">Checksum</span><span className="mono" title={source.sha256}>{source.sha256.slice(0, 12)}</span></div>
              </div>
            </div>

            {data && data.coveredDocs.length > 0 && (
              <div>
                <div className="eyebrow" style={{ marginBottom: 8 }}>Covers document plan</div>
                <div className="chips">
                  {data.coveredDocs.map((doc) => (
                    <span key={doc} className="tag tag-neutral">{doc}</span>
                  ))}
                </div>
              </div>
            )}

            {data && data.colors.length > 0 && (
              <div>
                <div className="eyebrow eyebrow-count" style={{ marginBottom: 8 }}>Measured colors <span className="count">{data.colors.length}</span></div>
                <div className="chips">
                  {data.colors.map((c) => {
                    const banned = avoidColors.has(c.value.toLowerCase());
                    return (
                      <span className={`tag ${banned ? "tag-red" : "tag-neutral"}`} key={c.value} title={`${c.role} · ${c.count}×`}>
                        {isHex(c.value) && <span className="dot" style={{ background: c.value }} />}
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
                <div className="eyebrow eyebrow-count" style={{ marginBottom: 8 }}>Measured fonts <span className="count">{data.fonts.length}</span></div>
                <div className="chips">
                  {data.fonts.map((f) => {
                    const banned = avoidFonts.has(f.value.toLowerCase());
                    return (
                      <span className={`tag ${banned ? "tag-red" : "tag-neutral"}`} key={f.value} title={`${f.role} · ${f.count}×`}>
                        <Icon icon={Type} size={12} className="token-glyph" />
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
