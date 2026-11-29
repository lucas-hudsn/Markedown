import { X } from "lucide-react";
import type { MasterBrand } from "@/lib/types";
import { Icon } from "./Icon";

function Backdrop({ onClose, width, children }: { onClose: () => void; width: number; children: React.ReactNode }) {
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" style={{ width: `min(${width}px, 100%)` }} onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

/**
 * Read-only syntax tint for code boxes (spec 4.17): keys / properties blue, strings purple, numbers green,
 * comments grey. Presentation only: the text is unchanged, it is just wrapped in spans.
 */
export function highlightCode(code: string, lang: "json" | "css"): React.ReactNode[] {
  const re =
    lang === "json"
      ? /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b/g
      : /(\/\*[\s\S]*?\*\/)|(--[\w-]+)(?=\s*:)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(#[0-9a-fA-F]{3,8}\b|-?\b\d+(?:\.\d+)?(?:px|pt|mm|rem|em|%)?\b)/g;
  const out: React.ReactNode[] = [];
  let last = 0;
  let k = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    if (m.index > last) out.push(code.slice(last, m.index));
    let cls = "";
    if (lang === "json") cls = m[1] ? (m[2] ? "tok-key" : "tok-str") : m[3] ? "tok-num" : "tok-lit";
    else cls = m[1] ? "tok-cm" : m[2] ? "tok-key" : m[3] ? "tok-str" : "tok-num";
    if (lang === "json" && m[1] && m[2]) {
      out.push(<span key={k++} className={cls}>{m[1]}</span>, m[2]);
    } else {
      out.push(<span key={k++} className={cls}>{m[0]}</span>);
    }
    last = m.index + m[0].length;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}

export function JsonDialog({ brand, onClose }: { brand: MasterBrand; onClose: () => void }) {
  const json = JSON.stringify(brand, null, 2);
  return (
    <Backdrop onClose={onClose} width={760}>
      <div className="dialog-head">
        <div className="dialog-head-text dialog-title-row">
          <div className="dialog-title"><span className="mono dialog-file">master_brand.json</span></div>
          <span className="tag tag-accent-2">Saved · v{brand.onboarding.rule_set_version}</span>
        </div>
        <button type="button" className="btn btn-secondary btn-icon" aria-label="Close" onClick={onClose}>
          <Icon icon={X} size={16} />
        </button>
      </div>
      <div className="code">
        <pre className="json">{highlightCode(json, "json")}</pre>
      </div>
      <div className="dialog-actions">
        <button className="btn btn-secondary" onClick={onClose}>Close</button>
      </div>
    </Backdrop>
  );
}
