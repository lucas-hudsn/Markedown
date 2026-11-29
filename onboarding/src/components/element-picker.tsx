"use client";

// Card 6: the small window that opens on a part of a document's picture. It lists what the sources show for
// that part (other measured colours, other measured typefaces, the logo crops of the other sources), each as
// it would stand in this document, with where it comes from. A click swaps it in for this document; a second
// button extends the pick to every document; a third takes it back.
//
// Nothing here computes a value: the list, the previews and the notes on fit come from the server
// (buildDesignSystemsWithPicker), which builds the document once more with each value in place.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { SLOT_LABEL, sameValue, slotHasChoice, slotKind, targetSlots, targetTitle, type Alternative, type ColourUse, type PickerDoc, type PickerSlot, type PickTarget } from "@/lib/design-overrides";
import type { DesignSlot } from "@/lib/types";
import { fontOf } from "./doc-picture";
import { Undo2, X } from "./icons";

const GROUPS: { origin: Alternative["origin"][]; title: Record<"color" | "font" | "logo", string> }[] = [
  { origin: ["in-use"], title: { color: "In use now, not from your sources", font: "In use now, not from your sources", logo: "" } },
  { origin: ["same-token", "question"], title: { color: "Measured for this part", font: "Measured for this part", logo: "" } },
  { origin: ["related"], title: { color: "Measured for your other colours", font: "Measured for your other typeface", logo: "" } },
  { origin: ["type-scale"], title: { color: "", font: "Named in your brand guide's type scale", logo: "" } },
  { origin: ["palette"], title: { color: "The rest of your palette", font: "", logo: "" } },
  { origin: ["variant"], title: { color: "Almost the same colour, as some of your sources have it", font: "", logo: "" } },
  { origin: ["logo"], title: { color: "", font: "", logo: "Logos found in your sources, one per source" } },
];

/**
 * Is this typeface installed here? document.fonts.check() says yes to a typeface nobody has, so measure: a
 * family that draws a sample exactly as wide as a serif and as a monospace fallback on their own is not there.
 * (The same test as in proof.tsx.)
 */
function missingFonts(families: string[]): Set<string> {
  const missing = new Set<string>();
  try {
    const ctx = document.createElement("canvas").getContext("2d")!;
    const width = (font: string) => ((ctx.font = `72px ${font}`), ctx.measureText("mmmmlliiWWQQ 0123").width);
    for (const f of families) if (!["monospace", "serif"].some((generic) => width(`"${f.replace(/"/g, "")}", ${generic}`) !== width(generic))) missing.add(f);
  } catch {}
  return missing;
}

/**
 * One value, shown as it would stand in the document: a band with its text, a line of text on its background,
 * a rule, a typeface sample, a logo crop. `use`: how the part that was clicked draws the colour, so that a click
 * on a coloured headline shows coloured text and a click on a band shows the band.
 */
function Preview({ slot, alt, use }: { slot: DesignSlot; alt: Alternative; use?: ColourUse }) {
  const kind = slotKind(slot);
  if (kind === "logo")
    return (
      <span className="pick-prev logo" style={{ background: alt.logo?.background ?? "#FFFFFF" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {alt.logo && <img src={alt.logo.image} alt="" />}
      </span>
    );
  if (kind === "font")
    return (
      <span className="pick-prev font" style={{ fontFamily: fontOf(alt.value) }}>
        {alt.sample?.slice(0, 40) || (slot === "font.heading" ? "A heading in this typeface" : "Body text in this typeface")}
        <small>ABCDEFG abcdefg 0123456789 €</small>
      </span>
    );
  const how = (use && alt.preview?.[use] ? use : (["page", "fill", "text", "line"] as const).find((k) => alt.preview?.[k])) ?? null;
  const p = how ? alt.preview?.[how] : undefined;
  if (!p) return <span className="pick-prev" style={{ background: alt.value }} />;
  return (
    <span className="pick-prev" style={{ background: p.background, color: p.color }} title={p.part ? `As it would stand in “${p.part}”` : undefined}>
      {how === "line" ? <i style={{ borderTopColor: p.color }} /> : how === "page" ? <><b>Aa</b><i className="bar" /><i className="bar short" /></> : <b>Aa</b>}
    </span>
  );
}

export function ElementPicker(props: {
  info: PickerDoc;
  target: PickTarget;
  anchor: HTMLElement;
  /** a save is on its way: nothing else can be picked until the server has answered (the buttons stay focusable, so the keyboard keeps its place) */
  saving: boolean;
  /** the value picked a moment ago, shown as "in use" until the server's rebuilt list arrives */
  pending: { slot: DesignSlot; value: string } | null;
  /** a status word of the design system in plain words */
  words: (status: string) => string;
  onChoose: (slot: DesignSlot, alt: Alternative, scope: "document" | "all") => void;
  onReset: (slot: DesignSlot, scope: "document" | "all") => void;
  onClose: () => void;
}) {
  const { info, target, anchor } = props;
  const box = useRef<HTMLDivElement>(null);
  const slots = targetSlots(info, target)
    .map((s) => info.slots[s])
    .filter(Boolean);
  // open on the most specific part that offers a choice: the band before the typeface, the typeface before the plain text colour
  const [active, setActive] = useState<DesignSlot | null>(() => (slots.find(slotHasChoice) ?? slots[0])?.slot ?? null);
  const slot: PickerSlot | undefined = slots.find((s) => s.slot === active) ?? slots[0];
  const fonts = slot && slotKind(slot.slot) === "font" ? slot.alternatives.map((a) => a.value) : [];
  const fontKey = fonts.join("|");
  const [missing, setMissing] = useState<Set<string>>(new Set());
  useEffect(() => setMissing(missingFonts(fontKey ? fontKey.split("|") : [])), [fontKey]);

  // The window lives in the browser's top layer (popover), so the clipped, scaled page cannot cut it off.
  // It is placed next to the part it belongs to and follows it when the page scrolls.
  const onClose = useRef(props.onClose);
  useEffect(() => {
    onClose.current = props.onClose;
  });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const place = () => {
      if (!anchor.isConnected) return;
      const r = anchor.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      const right = r.right + 12;
      const left = right + w <= vw - 8 ? right : r.left - 12 - w >= 8 ? r.left - 12 - w : Math.max(8, Math.min(vw - w - 8, r.left));
      // beside the part if there is room; else under it, so the part itself stays visible
      const beside = left >= r.right || left + w <= r.left;
      const top = beside ? r.top : r.bottom + 8;
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(Math.max(8, Math.min(vh - h - 8, top)))}px`;
    };
    try {
      el.showPopover();
    } catch {}
    place();
    // Escape and a click outside close a popover by themselves; the page only has to hear of it. The keyboard
    // goes back to the part the window belonged to, unless the click that closed it took the focus elsewhere.
    const closed = (e: Event) => {
      if ((e as ToggleEvent).newState !== "closed") return;
      const at = document.activeElement;
      if (anchor.isConnected && (!at || at === document.body || el.contains(at))) anchor.focus({ preventScroll: true });
      onClose.current();
    };
    el.addEventListener("toggle", closed);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    // another tab of the window, or the rebuilt list after a pick, changes its height: keep it inside the viewport
    const resized = new ResizeObserver(place);
    resized.observe(el);
    // The value in use first, else the first value, else Close. Three queries: one query with a list of selectors
    // returns the first match in the order of the document, and that is always the Close button in the header.
    (
      el.querySelector<HTMLElement>(".pick-opt[aria-pressed='true']:not(:disabled)") ??
      el.querySelector<HTMLElement>(".pick-opt:not(:disabled)") ??
      el.querySelector<HTMLElement>(".pick-x")
    )?.focus({ preventScroll: true });
    return () => {
      resized.disconnect();
      el.removeEventListener("toggle", closed);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [anchor]);

  const groups = useMemo(() => {
    if (!slot) return [];
    const kind = slotKind(slot.slot);
    return GROUPS.map((g) => ({ title: g.title[kind], items: slot.alternatives.filter((a) => g.origin.includes(a.origin)) })).filter((g) => g.items.length);
  }, [slot]);

  /** Up and down move between the values, as in a list. */
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(".pick-opt:not(:disabled)"));
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (!all.length) return;
    e.preventDefault();
    // from outside the list (the Close button, a tab): down goes to the first value, up to the last
    const next = at === -1 ? (e.key === "ArrowDown" ? 0 : all.length - 1) : (at + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length;
    all[next].focus();
  };

  const title = targetTitle(info, target);
  const total = info.other_documents + 1;
  const isCurrent = (a: Alternative) => (slot && props.pending?.slot === slot.slot ? sameValue(slot.slot, props.pending.value, a.value) : a.current);
  const inUse = slot?.alternatives.find(isCurrent);

  return (
    <div ref={box} popover="auto" className="pick" role="dialog" aria-label={`${title} in “${info.label}”: change`} onKeyDown={arrows}>
      <header>
        <div>
          <b>{title}</b>
          <span>{info.label}</span>
        </div>
        <button type="button" className="pick-x" aria-label="Close" onClick={() => box.current?.hidePopover()}>
          <X size={16} />
        </button>
      </header>
      {slots.length > 1 && (
        <div className="pick-tabs" role="tablist" aria-label="What to change">
          {slots.map((s) => (
            <button type="button" role="tab" key={s.slot} aria-selected={s.slot === slot?.slot} className={s.chosen ? "chosen" : ""} onClick={() => setActive(s.slot)}>
              {SLOT_LABEL[s.slot]}
            </button>
          ))}
        </div>
      )}
      {!slot ? (
        <p className="pick-note">Nothing in this part can be changed here.</p>
      ) : (
        <div className="pick-panel" role={slots.length > 1 ? "tabpanel" : undefined} aria-label={slot.label}>
          {/* only the values scroll: the header and the tabs above stay, the footer below stays, the list fades at its edges */}
          <div className="pick-scroll">
            <p className="pick-now">
              {slot.label} in this document: <b>{slot.current_label || "none found"}</b>
              <em>
                {slot.chosen
                  ? `chosen by you for ${slot.chosen.scope === "all" ? "all documents" : "this document"}${slot.chosen.replaces.value && slotKind(slot.slot) !== "logo" ? `, in place of ${slot.chosen.replaces.value}` : ""}`
                  : props.words(slot.status)}
              </em>
            </p>
            {slot.used_by.length === 0 && <p className="pick-note">This document does not draw it. A pick shows in its file, not in the picture.</p>}
            {slot.note && <p className="pick-note">{slot.note}</p>}
            {!slot.note &&
              groups.map((g) => (
                <div className="pick-group" key={g.title}>
                  <h4>{g.title}</h4>
                  {g.items.map((a) => {
                    const current = isCurrent(a);
                    return (
                      <button
                        type="button"
                        key={a.value}
                        className={`pick-opt ${current ? "current" : ""} ${a.ruled_out ? "out" : ""}`}
                        aria-pressed={current}
                        aria-disabled={props.saving || undefined}
                        disabled={!!a.ruled_out}
                        onClick={() => !current && !props.saving && props.onChoose(slot.slot, a, "document")}
                      >
                        <Preview slot={slot.slot} alt={a} use={target.kind === "block" ? info.blocks[target.block]?.uses[slot.slot] : undefined} />
                        <span className="pick-text">
                          <span className="pick-title">
                            {slotKind(slot.slot) === "color" && <i className="dot" style={{ background: a.value }} />}
                            {a.label}
                            {current && <em className="badge in-use">in use</em>}
                            {a.measured_pick && !current && <em className="badge soft">the value without your pick</em>}
                            {a.declared && <em className="badge">stated in your sources</em>}
                          </span>
                          <span className="pick-where">
                            {a.where}
                            {a.detail ? ` · ${a.detail}` : ""}
                          </span>
                          {a.share !== null && (
                            <span className="share" title="Share of the weighted evidence for this part">
                              <i style={{ width: `${Math.round(a.share * 100)}%` }} />
                              <b>{a.share > 0 && a.share < 0.005 ? "under 1" : Math.round(a.share * 100)} % of the evidence</b>
                            </span>
                          )}
                          {a.ruled_out && <span className="pick-fit">You decided against it in card 4, so it cannot be picked here.</span>}
                          {!a.fit.ok && a.fit.note && <span className="pick-fit">{a.fit.note}</span>}
                          {missing.has(a.value) && <span className="pick-fit soft">Not installed on this computer: the sample and the picture show a stand-in.</span>}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
          </div>
          <footer>
            {slot.chosen ? (
              <>
                {slot.chosen.scope === "document" && slot.can_apply_to_all && inUse && (
                  <button type="button" className="primary" aria-disabled={props.saving || undefined} onClick={() => !props.saving && props.onChoose(slot.slot, inUse, "all")}>
                    Use it in all {total} documents
                  </button>
                )}
                <button type="button" className="ghost back" aria-disabled={props.saving || undefined} onClick={() => !props.saving && props.onReset(slot.slot, slot.chosen!.scope)}>
                  <Undo2 size={14} stroke={1.1} />
                  {/* a document's own pick on top of a pick for all documents: taking it back leads to that pick */}
                  {slot.chosen.scope === "all"
                    ? `Back to the value without your pick in all ${total} documents`
                    : slot.chosen.replaces.status === "chosen"
                      ? "Back to your pick for all documents"
                      : "Back to the value without your pick"}
                </button>
                {slot.chosen.scope === "document" && !slot.can_apply_to_all && slot.all_note && <p>{slot.all_note}</p>}
              </>
            ) : (
              !slot.note && (
                <p>
                  A pick changes this document only{slot.can_apply_to_all ? `. You can then extend it to all ${total} documents.` : `. ${slot.all_note ?? ""}`} It is recorded as your choice, not as a measurement; your brand&rsquo;s values
                  stay as they are.
                </p>
              )
            )}
          </footer>
        </div>
      )}
    </div>
  );
}
