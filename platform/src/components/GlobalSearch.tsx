"use client";

import { BookMarked, FileText, FolderOpen, Layers, Palette, Search, SlidersHorizontal, Sparkle, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { fmt, get, isHex, LABEL } from "@/lib/brand";
import type { Artifact } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import type { OpenEditor, Page } from "./Dashboard";
import { Icon } from "./Icon";
import { humanLabel, kindLabel } from "./SourceViewer";

/** Group headers in the menu (spec 4.13 .menu-label), in display order. */
const GROUP_LABEL: Record<SearchHit["group"], string> = {
  "Design system": "Design systems",
  Source: "Sources",
  Rule: "Rules",
  Field: "Fields",
  Palette: "Palette",
  Artifact: "Artifacts",
  Copilot: "Copilot",
};
const GROUP_ORDER = Object.keys(GROUP_LABEL) as SearchHit["group"][];

/** The matched part of a title in 600 / primary ink (presentation only). */
function Highlight({ text, tokens }: { text: string; tokens: string[] }) {
  if (!tokens.length) return <>{text}</>;
  const esc = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = text.split(new RegExp(`(${esc.join("|")})`, "gi"));
  return <>{parts.map((p, i) => (i % 2 ? <mark className="search-hit" key={i}>{p}</mark> : p))}</>;
}

interface SearchHit {
  id: string;
  group: "Field" | "Palette" | "Design system" | "Artifact" | "Rule" | "Source" | "Copilot";
  title: string;
  subtitle: string;
  /** a key path shown in mono after the subtitle */
  path?: string;
  swatch?: string;
  haystack: string;
  run: () => void;
}

interface Props {
  brand: MasterBrand;
  artifacts: Artifact[];
  onNavigate: (page: Page) => void;
  onOpenEditor: OpenEditor;
  onOpenArtifact: (artifact: Artifact) => void;
  onOpenSource: (sourceIndex: number) => void;
  onAsk: (q: string) => void;
}

function GroupIcon({ group }: { group: SearchHit["group"] }) {
  if (group === "Palette") return <Icon icon={Palette} size={14} />;
  if (group === "Design system") return <Icon icon={Layers} size={14} />;
  if (group === "Artifact") return <Icon icon={FileText} size={14} />;
  if (group === "Rule") return <Icon icon={BookMarked} size={14} />;
  if (group === "Source") return <Icon icon={FolderOpen} size={14} />;
  if (group === "Copilot") return <Icon icon={Sparkle} size={14} />;
  return <Icon icon={SlidersHorizontal} size={14} />;
}

export function GlobalSearch({ brand, artifacts, onNavigate, onOpenEditor, onOpenArtifact, onOpenSource, onAsk }: Props) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    const onPointerDown = (ev: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, []);

  const allItems: SearchHit[] = [];

  for (const [path, label] of Object.entries(LABEL)) {
    const rawVal = get(brand, path);
    const display = fmt(rawVal);
    allItems.push({
      id: `field:${path}`,
      group: "Field",
      title: label,
      subtitle: display,
      path,
      swatch: isHex(rawVal) ? rawVal : undefined,
      haystack: `${label} ${path} ${display}`.toLowerCase(),
      run: () => {
        onNavigate("Brand kit");
        onOpenEditor(path, label);
      },
    });
  }

  brand.onboarding.palette.forEach((p, i) => {
    const name = p.name || p.token;
    allItems.push({
      id: `palette:${p.token}:${i}`,
      group: "Palette",
      title: name,
      subtitle: `${p.value} · ${p.token}`,
      swatch: isHex(p.value) ? p.value : undefined,
      haystack: `${name} ${p.token} ${p.value} color palette`.toLowerCase(),
      run: () => {
        onNavigate("Brand kit");
        onOpenEditor(`onboarding.palette.${i}.value`, `${name} (${p.token})`);
      },
    });
  });

  for (const d of brand.onboarding.document_plan) {
    allItems.push({
      id: `ds:${d.id}`,
      group: "Design system",
      title: d.label,
      subtitle: d.has_example ? "Example on file · Design system" : "Generated spec · Design system",
      haystack: `${d.label} ${d.id} design system template`.toLowerCase(),
      run: () => router.push(`/design-systems?doc=${encodeURIComponent(d.id)}`),
    });
  }

  for (const a of artifacts) {
    allItems.push({
      id: `artifact:${a.id}`,
      group: "Artifact",
      title: a.name,
      subtitle: `${a.type} · Critic ${a.score} · ${a.status}`,
      haystack: `${a.name} ${a.type} ${a.status} ${a.summary} ${a.criticFindings.join(" ")}`.toLowerCase(),
      run: () => onOpenArtifact(a),
    });
  }

  brand.learned_preferences.presentation_rules.forEach((rule, i) => {
    allItems.push({
      id: `rule:${i}`,
      group: "Rule",
      title: rule,
      subtitle: `Presentation rule #${i + 1}`,
      haystack: `${rule} rule memory presentation`.toLowerCase(),
      run: () => {
        onNavigate("Memory");
        onOpenEditor(`learned_preferences.presentation_rules.${i}`, `Rule ${i + 1}`);
      },
    });
  });

  for (const hex of [...new Set(brand.onboarding.avoid.colors)]) {
    allItems.push({
      id: `avoid-color:${hex}`,
      group: "Rule",
      title: `Avoid ${hex}`,
      subtitle: "Banned color · Memory",
      swatch: isHex(hex) ? hex : undefined,
      haystack: `avoid banned color ${hex} memory rule`.toLowerCase(),
      run: () => onNavigate("Memory"),
    });
  }

  for (const font of [...new Set(brand.onboarding.avoid.fonts)]) {
    allItems.push({
      id: `avoid-font:${font}`,
      group: "Rule",
      title: `Avoid ${font}`,
      subtitle: "Banned font · Memory",
      haystack: `avoid banned font ${font} memory rule`.toLowerCase(),
      run: () => onNavigate("Memory"),
    });
  }

  brand.onboarding.sources.forEach((s, idx) => {
    allItems.push({
      id: `source:${s.sha256}:${idx}`,
      group: "Source",
      title: s.name,
      subtitle: `${kindLabel(s.kind)} · ${humanLabel(s.labelled_as)} · ${s.pages}p`,
      haystack: `${s.name} ${s.kind} ${s.labelled_as} ${s.url ?? ""} source pdf`.toLowerCase(),
      run: () => onOpenSource(idx),
    });
  });

  const trimmed = query.trim();
  const tokens = trimmed.toLowerCase().split(/\s+/).filter(Boolean);

  const ranked: SearchHit[] = tokens.length === 0
    ? [
        ...allItems.filter((item) => item.group === "Design system").slice(0, 3),
        ...allItems.filter((item) => item.group === "Source").slice(0, 3),
        ...allItems.filter((item) => item.group === "Rule").slice(0, 2),
      ]
    : [
        ...allItems
          .filter((item) => tokens.every((t) => item.haystack.includes(t)))
          .sort((a, b) => {
            const aTitle = tokens.every((t) => a.title.toLowerCase().includes(t)) ? 0 : 1;
            const bTitle = tokens.every((t) => b.title.toLowerCase().includes(t)) ? 0 : 1;
            return aTitle - bTitle;
          })
          .slice(0, 10)
          // shown under group headers: the same hits, grouped in a fixed order (stable within a group)
          .sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group)),
        {
          id: `copilot:${trimmed}`,
          group: "Copilot",
          title: `Ask Copilot: “${trimmed}”`,
          subtitle: "Send query to Markedown Copilot",
          haystack: "",
          run: () => onAsk(trimmed),
        },
      ];

  const hits = ranked;
  const safeIdx = hits.length ? Math.min(activeIdx, hits.length - 1) : 0;

  const select = (item: SearchHit) => {
    setOpen(false);
    setQuery("");
    setActiveIdx(0);
    inputRef.current?.blur();
    item.run();
  };

  return (
    <div className="search-box" ref={wrapRef}>
      <Icon icon={Search} size={14} className="search-icon" />
      <input
        ref={inputRef}
        type="search"
        className="input search-input"
        value={query}
        placeholder="Search fields, artifacts, rules…"
        aria-label="Search fields, design systems, artifacts, rules, and sources"
        aria-expanded={open}
        aria-controls="global-search-results"
        onFocus={() => setOpen(true)}
        onChange={(ev) => {
          setQuery(ev.target.value);
          setActiveIdx(0);
          setOpen(true);
        }}
        onKeyDown={(ev) => {
          if (ev.key === "ArrowDown" && hits.length > 0) {
            ev.preventDefault();
            setOpen(true);
            setActiveIdx((i) => (i + 1) % hits.length);
          } else if (ev.key === "ArrowUp" && hits.length > 0) {
            ev.preventDefault();
            setOpen(true);
            setActiveIdx((i) => (i - 1 + hits.length) % hits.length);
          } else if (ev.key === "Enter" && open && hits[safeIdx]) {
            ev.preventDefault();
            select(hits[safeIdx]);
          } else if (ev.key === "Escape") {
            setOpen(false);
            inputRef.current?.blur();
          }
        }}
      />
      {query ? (
        <button
          type="button"
          className="plain search-clear"
          aria-label="Clear search"
          onClick={() => {
            setQuery("");
            setActiveIdx(0);
            inputRef.current?.focus();
          }}
        >
          <Icon icon={X} size={12} />
        </button>
      ) : (
        <kbd className="search-kbd" aria-hidden="true">⌘K</kbd>
      )}

      {open && (
        <div id="global-search-results" className="search-menu" role="listbox">
          <div className="search-menu-head">
            <span>{trimmed ? `${Math.max(0, hits.length - 1)} match${hits.length - 1 === 1 ? "" : "es"}` : "Quick jump"}</span>
            <span className="search-hint"><kbd>↑↓</kbd> navigate · <kbd>↵</kbd> open</span>
          </div>
          <div className="search-menu-list">
            {hits.map((item, i) => (
              <div className="search-row" key={item.id} role="presentation">
                {item.group === "Copilot" && i > 0 && <div className="menu-sep" role="separator" />}
                {item.group !== "Copilot" && item.group !== hits[i - 1]?.group && (
                  <div className="menu-label" role="presentation">{GROUP_LABEL[item.group]}</div>
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected={i === safeIdx}
                  className="plain search-item"
                  data-active={i === safeIdx}
                  data-group={item.group}
                  onMouseEnter={() => setActiveIdx(i)}
                  onClick={() => select(item)}
                >
                  <span className="search-item-ico" aria-hidden="true">
                    {item.swatch ? (
                      <span className="dot" style={{ width: 12, height: 12, borderRadius: 4, background: item.swatch }} />
                    ) : (
                      <GroupIcon group={item.group} />
                    )}
                  </span>
                  <span className="search-item-text">
                    <b className="ellipsis">{item.group === "Copilot" ? item.title : <Highlight text={item.title} tokens={tokens} />}</b>
                    <span className="muted ellipsis">
                      {item.subtitle}
                      {item.path && <> · <span className="mono search-path">{item.path}</span></>}
                    </span>
                  </span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
