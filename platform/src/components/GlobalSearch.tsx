"use client";

import {
  BookMarked,
  Building2,
  FileText,
  FolderOpen,
  Layers,
  Megaphone,
  Network,
  Palette,
  Scale,
  Search,
  SlidersHorizontal,
  Sparkle,
  Users,
  Volume2,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { fmt, get, isHex, LABEL } from "@/lib/brand";
import type { Artifact } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import type { OpenEditor, Page } from "./Dashboard";
import { Icon } from "./Icon";

/** The matched part of a title in 600 / primary ink (presentation only: the text is unchanged). */
function Highlight({ text, tokens }: { text: string; tokens: string[] }) {
  if (!tokens.length) return <>{text}</>;
  const esc = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = text.split(new RegExp(`(${esc.join("|")})`, "gi"));
  return <>{parts.map((p, i) => (i % 2 ? <span className="search-hit" key={i}>{p}</span> : p))}</>;
}

type SearchGroup =
  | "Field"
  | "Palette"
  | "Swatch"
  | "Persona"
  | "Messaging"
  | "Competitor"
  | "Voice"
  | "Company"
  | "Design system"
  | "Artifact"
  | "Rule"
  | "Source"
  | "Brand graph"
  | "Copilot";

interface SearchHit {
  id: string;
  group: SearchGroup;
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

function GroupIcon({ group }: { group: SearchGroup }) {
  if (group === "Palette" || group === "Swatch") return <Icon icon={Palette} size={14} />;
  if (group === "Persona") return <Icon icon={Users} size={14} />;
  if (group === "Messaging") return <Icon icon={Megaphone} size={14} />;
  if (group === "Competitor") return <Icon icon={Scale} size={14} />;
  if (group === "Voice") return <Icon icon={Volume2} size={14} />;
  if (group === "Company") return <Icon icon={Building2} size={14} />;
  if (group === "Design system") return <Icon icon={Layers} size={14} />;
  if (group === "Artifact") return <Icon icon={FileText} size={14} />;
  if (group === "Rule") return <Icon icon={BookMarked} size={14} />;
  if (group === "Source") return <Icon icon={FolderOpen} size={14} />;
  if (group === "Brand graph") return <Icon icon={Network} size={14} />;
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

  // 1. Core Brand Fields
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

  // 2. Onboarding Palette & v2 Extended Color Swatches (Pantone / RAL / CMYK)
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

  (brand.visuals.color_system?.swatches ?? []).forEach((s, i) => {
    const specs = [s.hex, s.pantone ? `Pantone ${s.pantone}` : null, s.ral ? `RAL ${s.ral}` : null, s.cmyk ? `CMYK ${s.cmyk}` : null]
      .filter(Boolean)
      .join(" · ");
    allItems.push({
      id: `swatch:${s.token_path || s.name}:${i}`,
      group: "Swatch",
      title: s.name || s.token_path,
      subtitle: specs || s.token_path,
      swatch: isHex(s.hex) ? s.hex : undefined,
      haystack: [
        s.name,
        s.hex,
        s.token_path,
        s.role,
        s.pantone,
        s.ral,
        s.cmyk,
        s.rgb,
        s.oklch,
        ...(s.allowed_contexts ?? []),
        ...(s.forbidden_contexts ?? []),
        "swatch color pantone ral cmyk print",
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase(),
      run: () => onNavigate("Brand kit"),
    });
  });

  // 3. v2 Buyer Personas
  (brand.identity.personas ?? []).forEach((p, i) => {
    const firstPain = p.pain_points?.[0];
    allItems.push({
      id: `persona:${p.persona_id || i}`,
      group: "Persona",
      title: p.role_title,
      subtitle: firstPain ? `${p.company_profile} · ${firstPain}` : p.company_profile,
      haystack: [
        p.role_title,
        p.company_profile,
        ...(p.pain_points ?? []),
        ...(p.evaluation_metrics ?? []),
        ...(p.objections ?? []),
        "persona buyer icp audience",
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase(),
      run: () => onNavigate("Brand kit"),
    });
  });

  // 4. v2 Messaging Pillars
  (brand.identity.messaging_pillars ?? []).forEach((m, i) => {
    allItems.push({
      id: `pillar:${m.pillar_id || i}`,
      group: "Messaging",
      title: m.title,
      subtitle: m.example_metric ? `${m.value_claim} · ${m.example_metric}` : m.value_claim,
      haystack: [
        m.title,
        m.value_claim,
        m.example_metric,
        ...(m.proof_points ?? []),
        "messaging pillar proof value claim metric",
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase(),
      run: () => onNavigate("Brand kit"),
    });
  });

  // 5. v2 Competitor Positioning
  (brand.identity.competitor_positioning ?? []).forEach((c, i) => {
    allItems.push({
      id: `competitor:${i}:${c.competitor_or_status_quo}`,
      group: "Competitor",
      title: c.competitor_or_status_quo,
      subtitle: c.our_advantage,
      haystack: [
        c.competitor_or_status_quo,
        c.our_advantage,
        c.their_weakness,
        c.comparison_dimension,
        ...(c.avoid_visual_cues ?? []),
        "competitor positioning advantage differentiation status quo",
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase(),
      run: () => onNavigate("Brand kit"),
    });
  });

  // 6. v2 Voice Profile (preferred vocabulary, banned phrases, sample rewrites)
  const voiceProfile = brand.identity.voice_profile;
  if (voiceProfile) {
    (voiceProfile.preferred_vocabulary ?? []).forEach((term, i) => {
      if (!term.trim()) return;
      allItems.push({
        id: `voice-pref:${i}:${term}`,
        group: "Voice",
        title: term,
        subtitle: "Preferred vocabulary · Voice profile",
        haystack: `${term} preferred vocabulary voice tone lexicon brand kit`.toLowerCase(),
        run: () => {
          onNavigate("Brand kit");
          onOpenEditor(`identity.voice_profile.preferred_vocabulary.${i}`, "Preferred vocabulary");
        },
      });
    });

    (voiceProfile.banned_phrases ?? []).forEach((phrase, i) => {
      if (!phrase.trim()) return;
      allItems.push({
        id: `voice-ban:${i}:${phrase}`,
        group: "Voice",
        title: `Avoid “${phrase}”`,
        subtitle: "Banned phrase · Voice profile",
        haystack: `${phrase} banned phrase avoid forbidden voice copywriting guardrail`.toLowerCase(),
        run: () => {
          onNavigate("Brand kit");
          onOpenEditor(`identity.voice_profile.banned_phrases.${i}`, "Banned phrase");
        },
      });
    });

    (voiceProfile.sample_rewrites ?? []).forEach((rw, i) => {
      allItems.push({
        id: `voice-rewrite:${i}`,
        group: "Voice",
        title: rw.on_brand || rw.context,
        subtitle: `Sample rewrite (${rw.context}) · replaces “${rw.off_brand}”`,
        haystack: `${rw.context} ${rw.off_brand} ${rw.on_brand} ${rw.rationale} voice rewrite sample`.toLowerCase(),
        run: () => onNavigate("Brand kit"),
      });
    });
  }

  // 7. v2 Company Profile, Flagship Offerings & Legal Imprint
  const company = brand.identity.company_profile;
  if (company) {
    if (company.legal_name) {
      allItems.push({
        id: "company:legal_name",
        group: "Company",
        title: company.legal_name,
        subtitle: `Legal name${company.headquarters ? ` · ${company.headquarters}` : ""}`,
        haystack: `${company.legal_name} ${company.headquarters ?? ""} ${company.brand_archetype ?? ""} legal name company profile`.toLowerCase(),
        run: () => {
          onNavigate("Brand kit");
          onOpenEditor("identity.company_profile.legal_name", "Legal name");
        },
      });
    }
    if (company.headquarters) {
      allItems.push({
        id: "company:headquarters",
        group: "Company",
        title: company.headquarters,
        subtitle: "Headquarters · Company profile",
        haystack: `${company.headquarters} ${company.legal_name ?? ""} headquarters hq location company`.toLowerCase(),
        run: () => {
          onNavigate("Brand kit");
          onOpenEditor("identity.company_profile.headquarters", "Headquarters");
        },
      });
    }
    (company.certifications ?? []).forEach((cert, i) => {
      if (!cert.trim()) return;
      allItems.push({
        id: `company:cert:${i}:${cert}`,
        group: "Company",
        title: cert,
        subtitle: "Certification · Company profile",
        haystack: `${cert} certification standard compliance iso company`.toLowerCase(),
        run: () => onNavigate("Brand kit"),
      });
    });
    (company.flagship_offerings ?? []).forEach((off, i) => {
      allItems.push({
        id: `offering:${off.offering_id || i}`,
        group: "Company",
        title: off.name,
        subtitle: [
          "Flagship offering",
          off.drawing_or_sku || null,
          off.key_specs?.[0] || null,
        ]
          .filter(Boolean)
          .join(" · "),
        haystack: [
          off.name,
          off.drawing_or_sku,
          off.qa_standard,
          off.typical_lead_time,
          off.reference_unit_price,
          ...(off.materials ?? []),
          ...(off.key_specs ?? []),
          "flagship offering product service sku",
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase(),
        run: () => onNavigate("Brand kit"),
      });
    });
  }

  const legal = brand.identity.legal;
  if (legal) {
    if (legal.vat_id) {
      allItems.push({
        id: "legal:vat_id",
        group: "Company",
        title: `VAT ID · ${legal.vat_id}`,
        subtitle: "Legal imprint · identity.legal.vat_id",
        haystack: `${legal.vat_id} vat tax id legal imprint`.toLowerCase(),
        run: () => {
          onNavigate("Brand kit");
          onOpenEditor("identity.legal.vat_id", "VAT ID");
        },
      });
    }
    if (legal.commercial_register) {
      allItems.push({
        id: "legal:commercial_register",
        group: "Company",
        title: legal.commercial_register,
        subtitle: "Commercial register · Legal imprint",
        haystack: `${legal.commercial_register} ${legal.city ?? ""} ${legal.country ?? ""} commercial register hrb legal imprint`.toLowerCase(),
        run: () => {
          onNavigate("Brand kit");
          onOpenEditor("identity.legal.commercial_register", "Commercial register");
        },
      });
    }
  }

  // 8. Design Systems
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

  // 9. Artifacts
  for (const a of artifacts) {
    const findings = Array.isArray(a.criticFindings) ? a.criticFindings : [];
    allItems.push({
      id: `artifact:${a.id}`,
      group: "Artifact",
      title: a.name,
      subtitle: `${a.type} · Critic ${a.score} · ${a.status}`,
      haystack: `${a.name} ${a.type} ${a.status} ${a.summary ?? ""} ${findings.join(" ")}`.toLowerCase(),
      run: () => onOpenArtifact(a),
    });
  }

  // 10. All 4 Rule Scopes (presentation, visual_edit, document, copywriting)
  const ruleScopes: Array<{
    key: "presentation_rules" | "visual_edit_rules" | "document_rules" | "copywriting_rules";
    label: string;
    keywords: string;
    rules: string[];
  }> = [
    {
      key: "presentation_rules",
      label: "Presentation rule",
      keywords: "presentation deck slide rule memory",
      rules: brand.learned_preferences.presentation_rules ?? [],
    },
    {
      key: "visual_edit_rules",
      label: "Visual edit rule",
      keywords: "visual edit image nano banana rule memory",
      rules: brand.learned_preferences.visual_edit_rules ?? [],
    },
    {
      key: "document_rules",
      label: "Document rule",
      keywords: "document print a4 template rule memory",
      rules: brand.learned_preferences.document_rules ?? [],
    },
    {
      key: "copywriting_rules",
      label: "Copywriting rule",
      keywords: "copywriting copy voice editorial rule memory",
      rules: brand.learned_preferences.copywriting_rules ?? [],
    },
  ];

  for (const scope of ruleScopes) {
    scope.rules.forEach((rule, i) => {
      if (!rule.trim()) return;
      allItems.push({
        id: `rule:${scope.key}:${i}`,
        group: "Rule",
        title: rule,
        subtitle: `${scope.label} #${i + 1}`,
        haystack: `${rule} ${scope.label} ${scope.keywords}`.toLowerCase(),
        run: () => {
          onNavigate("Memory");
          onOpenEditor(`learned_preferences.${scope.key}.${i}`, `${scope.label} #${i + 1}`);
        },
      });
    });
  }

  // 11. Avoid Lists & Sources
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
      subtitle: `${s.kind.toUpperCase()} · ${s.labelled_as} · ${s.pages}p`,
      haystack: `${s.name} ${s.kind} ${s.labelled_as} ${s.url ?? ""} source pdf`.toLowerCase(),
      run: () => onOpenSource(idx),
    });
  });

  // 12. Brand Graph & Local Graph Memory Quick Navigation
  const graphHits: Array<{ id: string; title: string; subtitle: string; haystack: string }> = [
    {
      id: "graph:knowledge-graph",
      title: "Brand Knowledge Graph",
      subtitle: "6-layer token provenance, WCAG contrast edges & cohesion",
      haystack: "brand knowledge graph lineage tokens provenance wcag contrast cohesion network conflicts",
    },
    {
      id: "graph:what-if-simulator",
      title: "What-If Blast Radius Simulator",
      subtitle: "Simulate color token changes and WCAG contrast flips",
      haystack: "what-if what if blast radius simulator patch impact wcag contrast flip brand graph",
    },
    {
      id: "graph:surface-crawler",
      title: "External Surface Drift Crawler",
      subtitle: "Crawl live website pages and score cross-surface drift",
      haystack: "external surface drift crawler map website audit rogue colors brand graph",
    },
    {
      id: "graph:sqlite-memory",
      title: "Local SQLite FTS5 Graph Memory",
      subtitle: "Hybrid BM25 + Graph-RAG retrieval & episodic timeline",
      haystack: "local sqlite fts5 graph memory bm25 rag episodes qontext brand graph",
    },
  ];
  for (const g of graphHits) {
    allItems.push({
      id: g.id,
      group: "Brand graph",
      title: g.title,
      subtitle: g.subtitle,
      haystack: g.haystack,
      run: () => onNavigate("Brand graph"),
    });
  }

  const trimmed = query.trim();
  const tokens = trimmed.toLowerCase().split(/\s+/).filter(Boolean);

  const hits: SearchHit[] =
    tokens.length === 0
      ? [
          ...allItems.filter((item) => item.group === "Brand graph").slice(0, 1),
          ...allItems.filter((item) => item.group === "Persona").slice(0, 2),
          ...allItems.filter((item) => item.group === "Design system").slice(0, 3),
          ...allItems.filter((item) => item.group === "Source").slice(0, 2),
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
            .slice(0, 14),
          {
            id: `copilot:${trimmed}`,
            group: "Copilot",
            title: `Ask Copilot: “${trimmed}”`,
            subtitle: "Send query to Markedown Copilot",
            haystack: "",
            run: () => onAsk(trimmed),
          },
        ];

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
        placeholder="Search brand kit, personas, rules, artifacts…"
        aria-label="Search fields, personas, messaging, competitors, voice, company, swatches, design systems, artifacts, rules, and sources"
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
              <Fragment key={item.id}>
                {item.group === "Copilot" && i > 0 && <div className="menu-sep" aria-hidden="true" />}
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
                  <span className="tag tag-neutral tag-sm">{item.group}</span>
                </button>
              </Fragment>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
