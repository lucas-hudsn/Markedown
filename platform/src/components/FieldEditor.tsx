import { Check, CircleAlert, Sparkle, TriangleAlert, X } from "lucide-react";
import { contrast, evidence, fmt, fontStack, get, isHex, paletteName, tagFor, type Pending } from "@/lib/brand";
import { suggestionsFor } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import type { Editing } from "./Dashboard";
import { Icon } from "./Icon";
import { ImagePreview, isImageRef } from "./ImagePreview";

interface Props {
  brand: MasterBrand;
  view: MasterBrand;
  pending: Pending;
  editing: Editing;
  overlay: boolean;
  onChange: (patch: Partial<Editing>) => void;
  onSave: () => void;
  onClose: () => void;
  onAsk: (q: string) => void;
}

export function FieldEditor({ brand, view, pending, editing: e, overlay, onChange, onSave, onClose, onAsk }: Props) {
  const [tagCls, tagLabel] = tagFor(brand, pending, e.path);
  const orig = get(brand, e.path);
  const list = Array.isArray(e.value) ? e.value : [];
  const text = Array.isArray(e.value) ? "" : e.value;
  const hex = isHex(text) ? text : "#888888";
  const avoid = brand.onboarding.avoid;
  const origMissing = fmt(orig) === "Not found";

  const warns: string[] = [];
  if (e.type === "color" && avoid.colors.some((c) => c.toLowerCase() === text.toLowerCase())) warns.push(`${text} is on ${brand.identity.name}’s avoid list.`);
  // shown as a field error under the hex input, not in the attention callout
  const hexError = e.type === "color" && !isHex(text) ? "Enter a 6-digit hex like #004FE1." : null;
  if (e.type === "font" && avoid.fonts.some((f) => text.toLowerCase().includes(f.toLowerCase()))) warns.push(`${text} is on ${brand.identity.name}’s avoid list.`);

  const suggest = suggestionsFor(brand, e.path).filter((x) => e.type !== "list" || !list.includes(x));
  const isEmptyNew = orig == null && (text === "" && !list.length);
  const unchanged = JSON.stringify(orig ?? null) === JSON.stringify(e.value) || (e.type === "color" && !isHex(text)) || isEmptyNew;

  const c = view.visuals.colors;
  const contrastRows = [
    [`On ${paletteName(view, c.background) ?? "background"}`, c.background],
    [`On ${paletteName(view, c.surface) ?? "surface"}`, c.surface],
    [`With ${paletteName(view, c.text_primary) ?? "text"}`, c.text_primary],
  ].filter((r): r is [string, string] => isHex(r[1]));

  const addItem = (v: string) => onChange({ value: [...list, v], listInput: "" });

  return (
    <aside className="side" data-overlay={overlay} data-screen-label="Field editor">
      <div className="side-head">
        <div className="side-head-text">
          <div className="side-title-lg">{e.label}</div>
        </div>
        <button className="btn btn-secondary btn-icon" title="Close" aria-label="Close editor" onClick={onClose}>
          <Icon icon={X} size={14} />
        </button>
      </div>

      <div className="side-body">
        <div className="side-intro">
          <div className="eyebrow">Edit field</div>
          {/* a new item has no stored path or status yet: the panel title names it */}
          {!isEmptyNew && <div className="mono side-path" title={e.path}>{e.path}</div>}
        </div>
        {!isEmptyNew && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className={tagCls} data-status={tagLabel}>{tagLabel}</span>
              {/* a missing field is said once (the pill); the evidence / current-value lines only describe a value */}
              {!origMissing && <span className="muted" style={{ fontSize: 12, lineHeight: "16px" }}>{evidence(brand, e.path)}</span>}
            </div>
            {/* "current value" only earns a line once the draft differs from it (else it repeats the field below) */}
            {!origMissing && JSON.stringify(orig ?? null) !== JSON.stringify(e.value) && (
              <div className="muted current-value" style={{ fontSize: 12 }}>
                Current value:{" "}
                <b className={isHex(orig) || isImageRef(orig) ? "mono tag-mono" : undefined} title={fmt(orig)} style={{ color: "var(--text-app)", fontWeight: 500 }}>
                  {fmt(orig)}
                </b>
              </div>
            )}
          </div>
        )}

        {e.type === "color" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {/* an invalid hex shows the empty swatch (dashed dot-grid well), never a stand-in grey that looks real */}
            <label className="color-pick" data-invalid={!!hexError} style={hexError ? undefined : { background: hex }}>
              <input type="color" value={hex} aria-label="Pick a color" onChange={(ev) => onChange({ value: ev.target.value.toUpperCase() })} />
            </label>
            <div className="field">
              <label htmlFor="hex">Hex</label>
              <input
                id="hex"
                className="input mono"
                value={text}
                aria-invalid={hexError ? true : undefined}
                aria-describedby={hexError ? "hex-error" : undefined}
                onChange={(ev) => onChange({ value: ev.target.value })}
              />
              {hexError && (
                <div className="field-error" id="hex-error">
                  <Icon icon={CircleAlert} size={12} />
                  {hexError}
                </div>
              )}
            </div>
            {contrastRows.length > 0 && (
              <div className="contrast-list" data-invalid={!!hexError}>
                <div className="field-label">Contrast</div>
                {contrastRows.map(([label, bg]) => {
                  const r = contrast(hex, bg);
                  return (
                    <div className="contrast-row" key={label}>
                      <span className="contrast-chip" style={{ background: bg, color: hexError ? "var(--text-4)" : hex }}>Aa</span>
                      <span style={{ flex: 1 }}>{label}</span>
                      {hexError ? (
                        <b className="contrast-ratio contrast-none">—</b>
                      ) : (
                        <>
                          <b className="contrast-ratio">{r.toFixed(1)}:1</b>
                          <span className={r >= 4.5 ? "tag tag-accent-2" : r >= 3 ? "tag tag-neutral" : "tag tag-red"}>
                            {r >= 4.5 ? <Icon icon={Check} size={10} /> : r < 3 ? <Icon icon={X} size={10} /> : null}
                            {r >= 4.5 ? "AA" : r >= 3 ? "Large only" : "Fail"}
                          </span>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {e.type === "text" && (
          <div className="field">
            <label htmlFor="val">Value</label>
            {/* an image URL is one line: a 36px single-line field, the preview 16px under it (the panel title names it) */}
            <textarea
              id="val"
              className={isImageRef(text) ? "input input-single" : "input"}
              value={text}
              autoFocus={isEmptyNew}
              onChange={(ev) => onChange({ value: ev.target.value })}
            />
            {isImageRef(text) && (
              <div style={{ marginTop: 16 }}>
                <ImagePreview src={text} alt={e.label} darkBg={/logo_dark/i.test(e.path)} />
              </div>
            )}
          </div>
        )}

        {e.type === "font" && (
          <>
            <div className="field">
              <label htmlFor="font">Font family</label>
              <input id="font" className="input" value={text} onChange={(ev) => onChange({ value: ev.target.value })} />
            </div>
            <div className="font-preview" style={{ fontFamily: fontStack(text) }}>{brand.identity.tagline ?? brand.identity.name}</div>
          </>
        )}

        {e.type === "list" && (
          <div className="field">
            <label>Values</label>
            <div className="list-input">
              {list.map((x, i) => (
                <span className="pill" key={`${x}-${i}`}>
                  {x}
                  <button className="plain" aria-label={`Remove ${x}`} onClick={() => onChange({ value: list.filter((_, j) => j !== i) })}>
                    <Icon icon={X} size={12} />
                  </button>
                </span>
              ))}
              <input
                value={e.listInput}
                placeholder="Type and press Enter"
                onChange={(ev) => onChange({ listInput: ev.target.value })}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" && e.listInput.trim()) addItem(e.listInput.trim());
                }}
              />
            </div>
          </div>
        )}

        {warns.length > 0 && (
          <div className="warn warn-row">
            <Icon icon={TriangleAlert} size={14} />
            <span>{warns.join(" ")}</span>
          </div>
        )}

        {suggest.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="field-label">Copilot suggests</div>
            <div className="chips">
              {suggest.map((s) => (
                <button
                  className="plain chip"
                  key={s}
                  data-selected={e.type !== "list" && s.toLowerCase() === text.toLowerCase()}
                  onClick={() => (e.type === "list" ? addItem(s) : onChange({ value: s }))}
                >
                  {e.type !== "list" && s.toLowerCase() === text.toLowerCase() && <Icon icon={Check} size={12} />}
                  {isHex(s) && <span className="dot" style={{ width: 10, height: 10, background: s }} />}
                  <span className={isHex(s) ? "mono tag-mono" : undefined}>{s}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="side-foot">
        <button className="btn btn-raised btn-sm" style={{ marginRight: "auto" }} onClick={() => onAsk(`What should ${e.label.toLowerCase()} be?`)}>
          <Icon icon={Sparkle} size={14} />
          Ask Copilot
        </button>
        <button className="btn btn-ghost btn-sm" onClick={onClose}>Cancel</button>
        <button className="btn btn-accent btn-sm" disabled={unchanged} onClick={onSave}>Save</button>
      </div>
    </aside>
  );
}
