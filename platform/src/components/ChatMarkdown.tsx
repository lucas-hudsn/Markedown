import React from "react";
import { ImagePreview, isImageRef } from "./ImagePreview";

/** Lightweight zero-dependency Markdown renderer for Copilot chat bubbles. */
export function ChatMarkdown({ text, hideImageUrls }: { text: string; hideImageUrls?: Set<string> }) {
  const blocks = parseBlocks(text, hideImageUrls);
  return <div className="md">{blocks}</div>;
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

function parseBlocks(raw: string, hideImageUrls?: Set<string>): React.ReactNode[] {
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

    // Fenced code block
    if (/^\s*```/.test(line)) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push(
        <pre key={key++} className="md-pre">
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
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
