"use client";

import { Check, Copy, Download, Maximize2, X } from "lucide-react";
import React, { useState } from "react";
import type { MasterBrand } from "@/lib/types";
import { Icon } from "./Icon";
import { ImagePreview, isImageRef } from "./ImagePreview";

/** Lightweight zero-dependency Markdown + live HTML preview renderer for Copilot chat bubbles. */
export function ChatMarkdown({
  text,
  hideImageUrls,
  brand,
}: {
  text: string;
  hideImageUrls?: Set<string>;
  brand?: MasterBrand;
}) {
  const blocks = parseBlocks(text, hideImageUrls, brand);
  return <div className="md">{blocks}</div>;
}

function isHtmlCode(lang: string, code: string): boolean {
  const l = lang.trim().toLowerCase();
  if (l === "html" || l === "htm" || l === "svg") return true;
  const trimmed = code.trim();
  return /^<!doctype\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed) || /^<svg[\s>]/i.test(trimmed);
}

function extractTitle(html: string): string {
  const m = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  return m ? m[1].trim() : "HTML preview";
}

function resolveHtmlAssets(html: string, brand?: MasterBrand): string {
  if (!brand) return html;
  const a = brand.visuals.assets;
  const light = isImageRef(a.logo_light) ? a.logo_light : null;
  const dark = isImageRef(a.logo_dark) ? a.logo_dark : null;
  const fav = isImageRef(a.favicon) ? a.favicon : null;
  const fallback = light || dark || fav;
  if (!fallback) return html;

  // Replace placeholder or broken relative <img src="..."> with the real brand asset URL
  return html.replace(/<img\b([^>]*?)\bsrc=(["'])([^"']*)\2([^>]*)>/gi, (full, before, quote, src, after) => {
    const trimmed = src.trim();
    if (/^(https?:\/\/|data:image\/|\/generated\/)/i.test(trimmed)) return full;
    const tagLower = `${before} ${trimmed} ${after}`.toLowerCase();
    const chosen = /favicon|icon/.test(tagLower)
      ? fav || fallback
      : /dark/.test(tagLower)
        ? dark || fallback
        : light || fallback;
    return `<img${before}src=${quote}${chosen}${quote}${after}>`;
  });
}

function wrapHtmlDoc(html: string, brand?: MasterBrand): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const baseTag = origin ? `<base href="${origin}/" />` : "";
  const resolved = resolveHtmlAssets(html.trim(), brand);

  if (/^<!doctype\s+html/i.test(resolved) || /^<html[\s>]/i.test(resolved)) {
    if (!baseTag || /<base\b/i.test(resolved)) return resolved;
    if (/<head[^>]*>/i.test(resolved)) {
      return resolved.replace(/<head([^>]*)>/i, `<head$1>${baseTag}`);
    }
    return resolved.replace(/<html([^>]*)>/i, `<html$1><head>${baseTag}</head>`);
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8" />${baseTag}<style>body{margin:16px;font-family:system-ui,-apple-system,sans-serif;}</style></head><body>${resolved}</body></html>`;
}

/**
 * Read-only tint for the HTML tab (spec 4.17 code colours): tag names blue, attribute names grey, quoted values
 * purple. The text is unchanged; it is only split into spans.
 */
function highlightHtml(code: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(<\/?[a-zA-Z][\w:-]*|\/?>)|(\s[a-zA-Z_:][\w:.-]*)(?==)|("[^"]*"|'[^']*')/g;
  let last = 0;
  let k = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    if (m.index > last) out.push(code.slice(last, m.index));
    const cls = m[1] ? "tok-tag" : m[2] ? "tok-attr" : "tok-str";
    out.push(<span key={k++} className={cls}>{m[0]}</span>);
    last = m.index + m[0].length;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}

function HtmlArtifactBlock({ code, lang, brand }: { code: string; lang: string; brand?: MasterBrand }) {
  const [tab, setTab] = useState<"preview" | "code">("preview");
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const title = extractTitle(code);
  const resolvedCode = resolveHtmlAssets(code, brand);
  const srcDoc = wrapHtmlDoc(code, brand);
  const filename = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "document"}.${lang === "svg" ? "svg" : "html"}`;

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(resolvedCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard errors
    }
  };

  const downloadHtml = () => {
    const blob = new Blob([resolvedCode], { type: lang === "svg" ? "image/svg+xml;charset=utf-8" : "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="html-card">
      <div className="html-card-bar">
        <div className="html-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "preview"}
            className="plain html-tab"
            onClick={() => setTab("preview")}
          >
            Preview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "code"}
            className="plain html-tab"
            onClick={() => setTab("code")}
          >
            HTML
          </button>
        </div>
        <div className="html-card-actions">
          <button type="button" className="btn btn-ghost btn-sm" title="Copy HTML" onClick={copyCode}>
            <Icon icon={copied ? Check : Copy} size={12} />
            {copied ? "Copied" : "Copy"}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" title="Download HTML" onClick={downloadHtml}>
            <Icon icon={Download} size={12} />
            Download
          </button>
          <button type="button" className="btn btn-ghost btn-sm" title="Open full preview" onClick={() => setExpanded(true)}>
            <Icon icon={Maximize2} size={12} />
            Full
          </button>
        </div>
      </div>

      {tab === "preview" ? (
        <div className="html-frame-wrap" onClick={() => setExpanded(true)} title="Click to open full preview">
          <iframe
            className="html-frame"
            title={title}
            srcDoc={srcDoc}
            sandbox="allow-same-origin"
          />
        </div>
      ) : (
        <pre className="md-pre">
          <code>{highlightHtml(resolvedCode)}</code>
        </pre>
      )}
      <span className="ellipsis html-card-title" title={title}>{title}</span>

      {expanded && (
        <div className="dialog-backdrop" onClick={() => setExpanded(false)}>
          <div className="dialog html-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="dialog-head">
              <div className="dialog-head-text">
                <div className="dialog-title ellipsis">{title}</div>
                <div className="mono dialog-sub ellipsis">{filename}</div>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={copyCode}>
                <Icon icon={copied ? Check : Copy} size={14} />
                {copied ? "Copied" : "Copy HTML"}
              </button>
              <button type="button" className="btn btn-accent btn-sm" onClick={downloadHtml}>
                <Icon icon={Download} size={14} />
                Download
              </button>
              <button type="button" className="btn btn-secondary btn-icon" aria-label="Close preview" onClick={() => setExpanded(false)}>
                <Icon icon={X} size={16} />
              </button>
            </div>
            <iframe
              className="html-modal-frame"
              title={`${title} full preview`}
              srcDoc={srcDoc}
              sandbox="allow-same-origin"
            />
          </div>
        </div>
      )}
    </div>
  );
}

function parseInline(text: string, hideImageUrls?: Set<string>): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches: ![alt](src), `code`, **bold**, *italic*, [label](url)
  const re = /(!\[[^\]]*\]\([^)\s]+\)|`[^`\n]+`|\*\*[^*\n]+?\*\*|\*[^*\n]+?\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = re.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];

    if (token.startsWith("![")) {
      const m = token.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
      if (m && isImageRef(m[2])) {
        if (!hideImageUrls?.has(m[2])) {
          nodes.push(
            <ImagePreview
              key={key++}
              src={m[2]}
              alt={m[1] || "Image"}
              caption={m[1] || m[2].split("/").pop()}
              darkBg={/logo_dark/i.test(m[2])}
              compact
            />,
          );
        }
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith("`")) {
      const code = token.slice(1, -1);
      const isHex = /^#[0-9a-f]{6}$/i.test(code);
      if (isImageRef(code)) {
        if (hideImageUrls?.has(code)) {
          nodes.push(
            <code key={key++} className="md-code">{code.split("/").pop()}</code>,
          );
        } else {
          nodes.push(
            <ImagePreview
              key={key++}
              src={code}
              caption={code.split("/").pop()}
              darkBg={/logo_dark/i.test(code)}
              compact
            />,
          );
        }
      } else {
        nodes.push(
          <code key={key++} className="md-code">
            {isHex && <span className="md-swatch" style={{ background: code }} />}
            {code}
          </code>,
        );
      }
    } else if (token.startsWith("**")) {
      nodes.push(<strong key={key++}>{parseInline(token.slice(2, -2), hideImageUrls)}</strong>);
    } else if (token.startsWith("*")) {
      nodes.push(<em key={key++}>{parseInline(token.slice(1, -1), hideImageUrls)}</em>);
    } else if (token.startsWith("[")) {
      const m = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (m) {
        nodes.push(
          <a key={key++} href={m[2]} target="_blank" rel="noreferrer">
            {m[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    }
    last = re.lastIndex;
  }

  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

const isTableRow = (line: string) => /^\s*\|.+\|\s*$/.test(line);
const isTableSep = (line: string) => /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(line);
const splitCells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

function parseBlocks(raw: string, hideImageUrls?: Set<string>, brand?: MasterBrand): React.ReactNode[] {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const out: React.ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block (with live HTML preview when block contains HTML/SVG)
    const fence = line.match(/^\s*```(\S*)/);
    if (fence) {
      const lang = fence[1] || "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const code = codeLines.join("\n");
      if (isHtmlCode(lang, code)) {
        out.push(<HtmlArtifactBlock key={key++} code={code} lang={lang} brand={brand} />);
      } else {
        out.push(
          <pre key={key++} className="md-pre">
            <code>{code}</code>
          </pre>,
        );
      }
      continue;
    }

    // Raw unfenced HTML document starting with <!DOCTYPE html> or <html>
    if (/^\s*(<!doctype\s+html|<html[\s>])/i.test(line)) {
      const htmlLines: string[] = [];
      while (i < lines.length) {
        htmlLines.push(lines[i]);
        if (/<\/html>/i.test(lines[i])) {
          i++;
          break;
        }
        i++;
      }
      out.push(<HtmlArtifactBlock key={key++} code={htmlLines.join("\n")} lang="html" brand={brand} />);
      continue;
    }

    // Heading (# .. ####)
    const heading = line.match(/^\s*(#{1,4})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      const content = parseInline(heading[2].trim(), hideImageUrls);
      if (level <= 2) out.push(<h3 key={key++} className="md-h">{content}</h3>);
      else out.push(<h4 key={key++} className="md-h md-h-sm">{content}</h4>);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      out.push(<hr key={key++} className="md-hr" />);
      i++;
      continue;
    }

    // GFM Table
    if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const headers = splitCells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(splitCells(lines[i]));
        i++;
      }
      out.push(
        <div key={key++} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {headers.map((h, ci) => (
                  <th key={ci}>{parseInline(h, hideImageUrls)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci}>{parseInline(r[ci] ?? "", hideImageUrls)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ""));
        i++;
      }
      out.push(
        <ul key={key++} className="md-list">
          {items.map((item, idx) => (
            <li key={idx}>{parseInline(item, hideImageUrls)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      out.push(
        <ol key={key++} className="md-list">
          {items.map((item, idx) => (
            <li key={idx}>{parseInline(item, hideImageUrls)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (collect consecutive plain lines)
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*```/.test(lines[i]) &&
      !/^\s*(<!doctype\s+html|<html[\s>])/i.test(lines[i]) &&
      !/^\s*#{1,4}\s+/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !(isTableRow(lines[i]) && i + 1 < lines.length && isTableSep(lines[i + 1]))
    ) {
      para.push(lines[i]);
      i++;
    }
    out.push(
      <p key={key++} className="md-p">
        {para.map((pLine, idx) => (
          <React.Fragment key={idx}>
            {idx > 0 && <br />}
            {parseInline(pLine, hideImageUrls)}
          </React.Fragment>
        ))}
      </p>,
    );
  }

  return out;
}
