"use client";

import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileText,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  compileBrandCssVariables,
  compileOfflineDesignMd,
  MAX_BRAND_IMPORT_BYTES,
  parseAndValidateBrandImport,
} from "@/lib/brand-bundle";
import { computeLiveReadiness } from "@/lib/copilot";
import type { BrandV2Patch, MasterBrand } from "@/lib/types";

export type BrandBundleTab = "export" | "import";

interface Props {
  brand: MasterBrand;
  initialTab: BrandBundleTab;
  onClose: () => void;
  onSaveV2Patch: (v2Patch: BrandV2Patch, summary?: string, actor?: string) => Promise<MasterBrand | null>;
  onImported?: (saved: MasterBrand, summary: string) => void;
}

type DesignMdSource = "loading" | "live" | "offline";
type PreviewKind = "design-md" | "tokens-css";

function safeFileSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "brand"
  );
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function BrandBundleModal({ brand, initialTab, onClose, onSaveV2Patch, onImported }: Props) {
  const [tab, setTab] = useState<BrandBundleTab>(initialTab);

  // Export state
  const offlineDesignMd = useMemo(() => compileOfflineDesignMd(brand), [brand]);
  const cssVariables = useMemo(() => compileBrandCssVariables(brand), [brand]);
  const liveReadiness = useMemo(() => computeLiveReadiness(brand), [brand]);
  const [designMd, setDesignMd] = useState<string>(offlineDesignMd);
  const [designMdSource, setDesignMdSource] = useState<DesignMdSource>("loading");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewKind, setPreviewKind] = useState<PreviewKind>("design-md");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Import state
  const [rawImport, setRawImport] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Close on Escape
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Fetch live DESIGN.md from :8000 via SSRF-safe proxy with instant offline compiler fallback
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2500);

    setDesignMd(offlineDesignMd);
    setDesignMdSource("loading");

    fetch(`/api/engine/api/brand/design-md?brand_id=${encodeURIComponent(brand.brand_id)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json().catch(() => null)) as {
          brand_id?: string;
          design_md?: string;
        } | null;
      })
      .then((data) => {
        if (cancelled) return;
        const matchedBrand = !data?.brand_id || data.brand_id === brand.brand_id;
        if (matchedBrand && typeof data?.design_md === "string" && data.design_md.trim().length > 0) {
          setDesignMd(data.design_md);
          setDesignMdSource("live");
        } else {
          setDesignMd(offlineDesignMd);
          setDesignMdSource("offline");
        }
      })
      .catch(() => {
        if (cancelled) return;
        setDesignMd(offlineDesignMd);
        setDesignMdSource("offline");
      })
      .finally(() => {
        window.clearTimeout(timer);
      });

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [brand.brand_id, offlineDesignMd]);

  const markCopied = useCallback((key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
  }, []);

  const copyText = useCallback(
    async (key: string, text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        markCopied(key);
      } catch {
        // Fallback when clipboard permissions are restricted
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        markCopied(key);
      }
    },
    [markCopied],
  );

  const fileSlug = safeFileSlug(brand.brand_id || brand.identity.name);

  const handleDownloadJson = () => {
    triggerDownload(`${fileSlug}-master_brand.json`, `${JSON.stringify(brand, null, 2)}\n`, "application/json;charset=utf-8");
  };

  const handleDownloadDesignMd = () => {
    triggerDownload(`${fileSlug}-DESIGN.md`, designMd, "text/markdown;charset=utf-8");
  };

  const handleDownloadCss = () => {
    triggerDownload(`${fileSlug}-tokens.css`, cssVariables, "text/css;charset=utf-8");
  };

  const loadImportFile = useCallback((file: File | null) => {
    if (!file) return;
    setFileError(null);
    setSaveError(null);
    if (file.size > MAX_BRAND_IMPORT_BYTES) {
      const mb = (file.size / (1024 * 1024)).toFixed(2);
      setFileError(`File "${file.name}" exceeds the 2 MB limit (${mb} MB).`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setRawImport(typeof reader.result === "string" ? reader.result : "");
      setFileName(file.name);
    };
    reader.onerror = () => {
      setFileError(`Could not read "${file.name}". Please try again or paste JSON directly.`);
    };
    reader.readAsText(file);
  }, []);

  const parsedImport = useMemo(() => {
    if (!rawImport.trim()) return null;
    return parseAndValidateBrandImport(rawImport, brand);
  }, [rawImport, brand]);

  const handleApplyImport = async () => {
    if (!parsedImport || !parsedImport.ok || saving) return;
    setSaving(true);
    setSaveError(null);
    const { diff, v2Patch, brand: importedBrand } = parsedImport;
    const summary = `imported master_brand.json (${importedBrand.identity.name} · ${diff.changedFields.length} field${diff.changedFields.length === 1 ? "" : "s"} updated, readiness ${diff.previousReadinessScore}% → ${diff.newReadinessScore}%).`;
    const saved = await onSaveV2Patch(v2Patch, summary, "You");
    setSaving(false);
    if (!saved) {
      setSaveError("Failed to persist imported brand to /api/brand. Please try again.");
      return;
    }
    onImported?.(
      saved,
      `Imported ${importedBrand.identity.name} · ${diff.changedFields.length} field${diff.changedFields.length === 1 ? "" : "s"} updated (${diff.previousReadinessScore}% → ${diff.newReadinessScore}%)`,
    );
    onClose();
  };

  const activePreviewText = previewKind === "design-md" ? designMd : cssVariables;
  const activePreviewLines = useMemo(() => activePreviewText.split("\n").length, [activePreviewText]);

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div
        className="dialog bb-bundle-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bb-bundle-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bb-bundle-head">
          <div>
            <div className="eyebrow">Brand System Portability</div>
            <h2 id="bb-bundle-title" className="dialog-title" style={{ marginTop: 2 }}>
              {brand.identity.name} — Bundle Export &amp; JSON Import
            </h2>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="tag tag-neutral mono tag-sm">
              {brand.meta?.schema_version ?? "v1.0"} · v{brand.onboarding.rule_set_version}
            </span>
            <span className="tag tag-accent-2 tag-sm">{liveReadiness.overall_score}% ready</span>
            <button
              type="button"
              className="btn btn-secondary btn-icon"
              aria-label="Close Brand Bundle dialog"
              onClick={onClose}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="bb-bundle-tabs" role="tablist" aria-label="Brand bundle actions">
          <button
            type="button"
            role="tab"
            id="bb-bundle-tab-export"
            aria-controls="bb-bundle-panel-export"
            aria-selected={tab === "export"}
            className="plain bb-bundle-tab"
            onClick={() => setTab("export")}
          >
            <Download size={14} /> Export Bundle
          </button>
          <button
            type="button"
            role="tab"
            id="bb-bundle-tab-import"
            aria-controls="bb-bundle-panel-import"
            aria-selected={tab === "import"}
            className="plain bb-bundle-tab"
            onClick={() => setTab("import")}
          >
            <Upload size={14} /> Import JSON
          </button>
        </div>

        <div className="bb-bundle-body">
          {tab === "export" && (
            <div
              id="bb-bundle-panel-export"
              role="tabpanel"
              aria-labelledby="bb-bundle-tab-export"
              className="bb-bundle-stack"
            >
              <div className="bb-export-grid">
                {/* 1. master_brand.json */}
                <div className="bb-export-card">
                  <div className="bb-export-card-head">
                    <span className="bb-export-ico">
                      <FileJson size={16} />
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="bb-export-title">master_brand.json</div>
                      <div className="bb-export-desc">
                        Canonical formatted v2 brand contract including identity, color system, typography, and all 4 rule scopes.
                      </div>
                    </div>
                  </div>
                  <div className="bb-export-actions">
                    <button type="button" className="btn btn-dark btn-sm" onClick={handleDownloadJson}>
                      <Download size={13} /> Download JSON
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void copyText("json", JSON.stringify(brand, null, 2))}
                    >
                      {copiedKey === "json" ? <Check size={13} /> : <Copy size={13} />}
                      {copiedKey === "json" ? "Copied" : "Copy"}
                    </button>
                  </div>
                </div>

                {/* 2. DESIGN.md */}
                <div className="bb-export-card">
                  <div className="bb-export-card-head">
                    <span className="bb-export-ico">
                      <FileText size={16} />
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <span className="bb-export-title">DESIGN.md</span>
                        {designMdSource === "live" && (
                          <span className="tag tag-accent-2 tag-sm" title="Compiled by the live Agentic Engine on :8000">
                            Live Engine
                          </span>
                        )}
                        {designMdSource === "offline" && (
                          <span
                            className="tag tag-neutral tag-sm"
                            title="Compiled deterministically in-browser because :8000 was offline or serving another brand"
                          >
                            Offline Compiler
                          </span>
                        )}
                        {designMdSource === "loading" && (
                          <span className="tag tag-neutral tag-sm">Checking :8000…</span>
                        )}
                      </div>
                      <div className="bb-export-desc">
                        Dual-layer markdown design spec with YAML tokens, print/digital colors, typography, and scoped guardrails.
                      </div>
                    </div>
                  </div>
                  <div className="bb-export-actions">
                    <button type="button" className="btn btn-dark btn-sm" onClick={handleDownloadDesignMd}>
                      <Download size={13} /> Download DESIGN.md
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void copyText("design-md", designMd)}
                    >
                      {copiedKey === "design-md" ? <Check size={13} /> : <Copy size={13} />}
                      {copiedKey === "design-md" ? "Copied" : "Copy"}
                    </button>
                  </div>
                </div>

                {/* 3. CSS Variables (tokens.css) */}
                <div className="bb-export-card">
                  <div className="bb-export-card-head">
                    <span className="bb-export-ico">
                      <FileCode2 size={16} />
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="bb-export-title">CSS Variables (tokens.css)</div>
                      <div className="bb-export-desc">
                        Sanitized <code>:root</code> stylesheet with core brand colors, font stacks, radii, palette tokens, and spacing scales.
                      </div>
                    </div>
                  </div>
                  <div className="bb-export-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void copyText("css", cssVariables)}
                    >
                      {copiedKey === "css" ? <Check size={13} /> : <Copy size={13} />}
                      {copiedKey === "css" ? "Copied CSS" : "Copy CSS Variables"}
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadCss}>
                      <Download size={13} /> Download tokens.css
                    </button>
                  </div>
                </div>
              </div>

              {/* Collapsible Live Preview */}
              <div className="bb-preview-box">
                <button
                  type="button"
                  className="plain bb-preview-toggle"
                  aria-expanded={previewOpen}
                  onClick={() => setPreviewOpen((open) => !open)}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontWeight: 700, fontSize: 13 }}>
                    <Code2 size={14} /> Live Export Preview
                  </span>
                  <span className="muted mono" style={{ fontSize: 11.5, marginLeft: "auto" }}>
                    {previewKind === "design-md" ? "DESIGN.md" : "tokens.css"} · {activePreviewLines} lines
                  </span>
                  {previewOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>

                {previewOpen && (
                  <div className="bb-preview-inner">
                    <div className="bb-preview-bar">
                      <div className="html-tabs" role="tablist" aria-label="Preview format">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={previewKind === "design-md"}
                          className="plain html-tab"
                          onClick={() => setPreviewKind("design-md")}
                        >
                          DESIGN.md
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={previewKind === "tokens-css"}
                          className="plain html-tab"
                          onClick={() => setPreviewKind("tokens-css")}
                        >
                          tokens.css
                        </button>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        style={{ marginLeft: "auto" }}
                        onClick={() => void copyText(`preview-${previewKind}`, activePreviewText)}
                      >
                        {copiedKey === `preview-${previewKind}` ? <Check size={12} /> : <Copy size={12} />}
                        {copiedKey === `preview-${previewKind}` ? "Copied" : "Copy preview"}
                      </button>
                    </div>
                    <pre className="json bb-bundle-pre">{activePreviewText}</pre>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "import" && (
            <div
              id="bb-bundle-panel-import"
              role="tabpanel"
              aria-labelledby="bb-bundle-tab-import"
              className="bb-bundle-stack"
            >
              <div
                className="bb-dropzone"
                data-dragging={dragging}
                role="button"
                tabIndex={0}
                aria-label="Drop a master_brand.json file here or press Enter to browse"
                onClick={() => fileInputRef.current?.click()}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                onDragEnter={(ev) => {
                  ev.preventDefault();
                  setDragging(true);
                }}
                onDragOver={(ev) => {
                  ev.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={(ev) => {
                  ev.preventDefault();
                  setDragging(false);
                }}
                onDrop={(ev) => {
                  ev.preventDefault();
                  setDragging(false);
                  const file = ev.dataTransfer.files?.[0] ?? null;
                  loadImportFile(file);
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  style={{ display: "none" }}
                  onChange={(ev) => {
                    loadImportFile(ev.target.files?.[0] ?? null);
                    ev.target.value = "";
                  }}
                />
                <Upload size={18} />
                <div className="bb-dropzone-title">
                  {fileName ? `Loaded ${fileName}` : "Drop master_brand.json here or click to browse"}
                </div>
                <div className="bb-dropzone-hint">
                  Supports v1 &amp; markedown.brand/v2.0 JSON up to 2 MB · automatic prototype-pollution sanitization
                </div>
              </div>

              {fileError && (
                <div className="bb-import-error" role="alert">
                  <AlertCircle size={15} style={{ flex: "none", marginTop: 1 }} />
                  <span>{fileError}</span>
                </div>
              )}

              <div className="field">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 5 }}>
                  <label htmlFor="bb-import-json-input" style={{ marginBottom: 0 }}>
                    Or paste raw <code>master_brand.json</code>
                  </label>
                  {rawImport && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setRawImport("");
                        setFileName(null);
                        setFileError(null);
                        setSaveError(null);
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>
                <textarea
                  id="bb-import-json-input"
                  className="input bb-textarea mono"
                  style={{ minHeight: 132, fontSize: 12 }}
                  placeholder='{"identity": {"name": "Acme Precision"}, "visuals": {"colors": {"primary": "#0050D8"}}}'
                  value={rawImport}
                  onChange={(ev) => {
                    setRawImport(ev.target.value);
                    setFileError(null);
                    setSaveError(null);
                  }}
                />
              </div>

              {parsedImport && !parsedImport.ok && (
                <div className="bb-import-error" role="alert">
                  <AlertCircle size={15} style={{ flex: "none", marginTop: 1 }} />
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <strong>Validation failed</strong>
                    {parsedImport.errors.map((errMsg, idx) => (
                      <div key={idx}>{errMsg}</div>
                    ))}
                  </div>
                </div>
              )}

              {parsedImport && parsedImport.ok && (
                <div className="bb-import-preview" role="status" aria-live="polite">
                  <div className="bb-import-preview-head">
                    <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                      <ShieldCheck size={16} />
                      <strong>Validated · {parsedImport.brand.identity.name}</strong>
                      <span className="tag tag-neutral mono tag-sm">{parsedImport.diff.sourceSchemaVersion}</span>
                    </div>
                    <div className="bb-readiness-delta">
                      <span>Readiness</span>
                      <strong>{parsedImport.diff.previousReadinessScore}%</strong>
                      <ArrowRight size={13} />
                      <strong>{parsedImport.diff.newReadinessScore}%</strong>
                      {parsedImport.diff.newReadinessScore !== parsedImport.diff.previousReadinessScore && (
                        <span className="mono" style={{ fontSize: 11 }}>
                          ({parsedImport.diff.newReadinessScore > parsedImport.diff.previousReadinessScore ? "+" : ""}
                          {parsedImport.diff.newReadinessScore - parsedImport.diff.previousReadinessScore}%)
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="bb-import-stats">
                    <div className="bb-import-stat">
                      <span className="eyebrow">Fields updated</span>
                      <strong>{parsedImport.diff.changedFields.length}</strong>
                    </div>
                    <div className="bb-import-stat">
                      <span className="eyebrow">Personas</span>
                      <strong>
                        {parsedImport.diff.totalPersonas}
                        {parsedImport.diff.addedPersonas > 0 && (
                          <span className="bb-import-plus"> +{parsedImport.diff.addedPersonas}</span>
                        )}
                      </strong>
                    </div>
                    <div className="bb-import-stat">
                      <span className="eyebrow">Pillars</span>
                      <strong>
                        {parsedImport.diff.totalPillars}
                        {parsedImport.diff.addedPillars > 0 && (
                          <span className="bb-import-plus"> +{parsedImport.diff.addedPillars}</span>
                        )}
                      </strong>
                    </div>
                    <div className="bb-import-stat">
                      <span className="eyebrow">Brand rules</span>
                      <strong>
                        {parsedImport.diff.totalRules}
                        {parsedImport.diff.addedRules > 0 && (
                          <span className="bb-import-plus"> +{parsedImport.diff.addedRules}</span>
                        )}
                      </strong>
                    </div>
                  </div>

                  {parsedImport.warnings.length > 0 && (
                    <div className="bb-import-warn">
                      {parsedImport.warnings.map((w, i) => (
                        <div key={i}>{w}</div>
                      ))}
                    </div>
                  )}

                  {parsedImport.diff.changedFields.length > 0 ? (
                    <div className="bb-import-fields">
                      {parsedImport.diff.changedFields.slice(0, 12).map((fieldPath) => (
                        <span key={fieldPath} className="tag tag-neutral mono tag-sm">
                          {fieldPath}
                        </span>
                      ))}
                      {parsedImport.diff.changedFields.length > 12 && (
                        <span className="tag tag-neutral tag-sm">
                          +{parsedImport.diff.changedFields.length - 12} more
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="muted" style={{ fontSize: 12 }}>
                      Imported payload matches the current active brand state (no field differences detected).
                    </div>
                  )}
                </div>
              )}

              {saveError && (
                <div className="bb-import-error" role="alert">
                  <AlertCircle size={15} style={{ flex: "none", marginTop: 1 }} />
                  <span>{saveError}</span>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="dialog-actions" style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 12, marginTop: 0 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
          {tab === "import" && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!parsedImport || !parsedImport.ok || saving}
              onClick={() => void handleApplyImport()}
            >
              <Check size={14} /> {saving ? "Saving Brand…" : "Apply & Save Brand"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
