"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyPending, fieldType, fileHealth, fmt, fmtTime, get, LABEL, publishPending, type FieldType, type Pending } from "@/lib/brand";
import { greeting, reply, type CopilotAction, type Message } from "@/lib/copilot";
import { ARTIFACTS, seedActivity, suggestionsFor, type ActivityEntry, type GeneratedVisual } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import { ArtifactsPage } from "./ArtifactsPage";
import { AssetsPage } from "./AssetsPage";
import { BrandKit } from "./BrandKit";
import { BrandsPage } from "./BrandsPage";
import { Copilot } from "./Copilot";
import { JsonDialog, ReviewDialog } from "./Dialogs";
import { FieldEditor } from "./FieldEditor";
import { MemoryPage } from "./MemoryPage";
import { Overview } from "./Overview";
import { Sidebar } from "./Sidebar";

export type Page = "Brands" | "Overview" | "Brand kit" | "Artifacts" | "Assets" | "Memory";

export interface Editing {
  path: string;
  label: string;
  type: FieldType;
  value: string | string[];
  listInput: string;
}

export type OpenEditor = (path: string, label?: string, preset?: string | string[]) => void;

const SCOPES = ["Brand file", "Artifacts", "Memory", "Sources"];

function useViewportWidth() {
  const [vw, setVw] = useState(1440);
  useEffect(() => {
    const onResize = () => setVw(window.innerWidth);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return vw;
}

interface Props {
  brands: MasterBrand[];
  loadErrors: string[];
}

export default function Dashboard({ brands: initial, loadErrors }: Props) {
  const [brands, setBrands] = useState(initial);
  const [activeId, setActiveId] = useState<string | null>(initial[0]?.brand_id ?? null);
  const [page, setPage] = useState<Page>(initial.length ? "Overview" : "Brands");
  const vw = useViewportWidth();
  const brand = brands.find((b) => b.brand_id === activeId) ?? null;

  const select = (id: string) => {
    setActiveId(id);
    setPage("Overview");
  };
  const brandsPage = <BrandsPage brands={brands} activeId={activeId} loadErrors={loadErrors} onSelect={select} />;

  if (!brand) {
    return (
      <div className="app">
        <Sidebar brand={null} page="Brands" onPage={setPage} full={vw >= 820} counts={{}} />
        <main className="main">
          <header className="topbar">
            <div className="crumbs">Markedown <span className="faint">/</span> <b>Brands</b></div>
          </header>
          {brandsPage}
        </main>
      </div>
    );
  }

  return (
    <Workspace
      key={brand.brand_id}
      brand={brand}
      onPublished={(b) => setBrands((list) => list.map((x) => (x.brand_id === b.brand_id ? b : x)))}
      page={page}
      setPage={setPage}
      vw={vw}
      brandsPage={brandsPage}
    />
  );
}

interface WorkspaceProps {
  /** The published brand. Drafts live here until they are published back up. */
  brand: MasterBrand;
  onPublished: (b: MasterBrand) => void;
  page: Page;
  setPage: (p: Page) => void;
  vw: number;
  brandsPage: React.ReactNode;
}

function Workspace({ brand, onPublished, page, setPage, vw, brandsPage }: WorkspaceProps) {
  const [pending, setPending] = useState<Pending>({});
  const [editing, setEditing] = useState<Editing | null>(null);
  const [chatOpen, setChatOpen] = useState(true);
  const [draft, setDraft] = useState("");
  const [typing, setTyping] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [scopes, setScopes] = useState<Record<string, boolean>>(() => Object.fromEntries(SCOPES.map((s) => [s, true])));
  const [activity, setActivity] = useState<ActivityEntry[]>(() => seedActivity(brand));
  const [messages, setMessages] = useState<Message[]>(() => [greeting(brand)]);
  const [paused, setPaused] = useState<Record<number, boolean>>({});
  const [generated, setGenerated] = useState<GeneratedVisual[]>([]);
  const [fileRuleCount] = useState(brand.learned_preferences.presentation_rules.length);

  useEffect(() => {
    if (window.innerWidth < 1100) setChatOpen(false);
  }, []);

  const view = useMemo(() => applyPending(brand, pending), [brand, pending]);
  const health = useMemo(() => fileHealth(brand, pending), [brand, pending]);

  // Latest values for the delayed Copilot reply.
  const latest = useRef({ view, pending });
  latest.current = { view, pending };

  const openEditor: OpenEditor = useCallback(
    (path, label, preset) => {
      const type = fieldType(path);
      const cur = get(view, path);
      const value =
        preset !== undefined
          ? preset
          : type === "list"
            ? [...((cur as string[] | undefined) ?? [])]
            : ((cur as string | null | undefined) ?? (type === "color" ? "#888888" : ""));
      setEditing({ path, label: label ?? LABEL[path] ?? path, type, value, listInput: "" });
    },
    [view],
  );

  const saveEdit = () => {
    if (!editing) return;
    const { path, label, value } = editing;
    const orig = get(brand, path);
    setPending((p) => {
      const next = { ...p };
      if (JSON.stringify(orig ?? null) === JSON.stringify(value)) delete next[path];
      else next[path] = { label, from: fmt(orig), to: value };
      return next;
    });
    setEditing(null);
  };

  const publish = () => {
    const n = Object.keys(pending).length;
    const next = publishPending(brand, pending);
    const v = next.onboarding.rule_set_version;
    const s = n > 1 ? "s" : "";
    onPublished(next);
    setPending({});
    setReviewOpen(false);
    setActivity((a) => [{ time: fmtTime(next.updated_at), agent: "You", text: `published ${n} change${s} to master_brand.json (v${v}).`, tone: "sage" }, ...a]);
    setMessages((m) => [...m, { from: "agent", text: `Published ${n} change${s} and synced Qontext. Every new deck, document and visual will use them.`, refs: [`v${v}`] }]);
  };

  const ask = (q: string) => {
    if (!q.trim()) return;
    setChatOpen(true);
    setEditing(null);
    setDraft("");
    setTyping(true);
    setMessages((m) => [...m, { from: "user", text: q }]);
    setTimeout(() => {
      const { view: v, pending: p } = latest.current;
      setTyping(false);
      setMessages((m) => [...m, { from: "agent", ...reply(q, v, p) }]);
    }, 900);
  };

  const runAction = (a: CopilotAction) => {
    if (a === "missing") setPage("Brand kit");
    if (a === "tone") openEditor("identity.tone_of_voice", undefined, suggestionsFor(brand, "identity.tone_of_voice").slice(0, 3));
    if (a === "audience") openEditor("identity.target_audience", undefined, suggestionsFor(brand, "identity.target_audience")[0]);
  };

  // Simulated until the image agent is connected: a palette-coloured placeholder that turns into a draft.
  const generate = (prompt: string) => {
    const pal = view.onboarding.palette.slice(0, 12);
    const bg = pal.length ? pal[Math.floor(Math.random() * pal.length)].value : "var(--color-neutral-300)";
    const id = Date.now();
    setGenerated((g) => [{ id, title: prompt.length > 30 ? `${prompt.slice(0, 30)}…` : prompt, prompt, bg, status: "Generating" }, ...g]);
    setTimeout(() => setGenerated((g) => g.map((x) => (x.id === id ? { ...x, status: "Draft" } : x))), 1800);
  };

  const narrow = vw < 1100;
  const panel = editing ? "editor" : chatOpen ? "chat" : "rail";
  const pendingCount = Object.keys(pending).length;

  return (
    <div className="app">
      <Sidebar
        brand={view}
        page={page}
        onPage={setPage}
        full={vw >= 820}
        counts={{
          "Brand kit": health.missing.length ? String(health.missing.length) : "",
          Artifacts: String(ARTIFACTS.length),
          Assets: String(view.visuals.assets.generated_assets.length + generated.length),
          Memory: String(view.learned_preferences.presentation_rules.length),
        }}
      />

      <main className="main">
        <header className="topbar">
          <div className="crumbs">
            {page === "Brands" ? "Markedown" : view.identity.name} <span className="faint">/</span> <b>{page}</b>
          </div>
          <input className="input search" placeholder="Search fields, artifacts, rules…" aria-label="Search" />
          {panel === "rail" && (
            <button className="btn btn-secondary" style={{ background: "var(--color-neutral-100)" }} onClick={() => setChatOpen(true)}>
              Copilot
            </button>
          )}
        </header>

        {page === "Brands" && brandsPage}
        {page === "Overview" && <Overview brand={view} health={health} activity={activity} onOpenBrand={() => setPage("Brand kit")} onAsk={ask} />}
        {page === "Brand kit" && (
          <BrandKit brand={brand} view={view} pending={pending} health={health} onEdit={openEditor} onOpenJson={() => setJsonOpen(true)} onAsk={ask} />
        )}
        {page === "Artifacts" && <ArtifactsPage brand={view} onAsk={ask} />}
        {page === "Assets" && <AssetsPage brand={view} generated={generated} onGenerate={generate} onEdit={openEditor} />}
        {page === "Memory" && (
          <MemoryPage
            brand={view}
            fileRuleCount={fileRuleCount}
            paused={paused}
            onTogglePause={(i) => setPaused((p) => ({ ...p, [i]: !p[i] }))}
            onEdit={openEditor}
            activity={activity}
          />
        )}

        {pendingCount > 0 && (
          <div className="pending-wrap">
            <div className="pending-bar">
              <span className="dot" style={{ background: "var(--color-accent-400)" }} />
              <span>
                {pendingCount} unpublished change{pendingCount > 1 ? "s" : ""}
              </span>
              <button className="btn" onClick={() => setPending({})}>Discard</button>
              <button className="btn btn-primary" onClick={() => setReviewOpen(true)}>Review &amp; publish</button>
            </div>
          </div>
        )}
      </main>

      {panel === "editor" && editing && (
        <FieldEditor
          brand={brand}
          view={view}
          pending={pending}
          editing={editing}
          overlay={narrow}
          onChange={(patch) => setEditing((e) => (e ? { ...e, ...patch } : e))}
          onSave={saveEdit}
          onClose={() => setEditing(null)}
          onAsk={ask}
        />
      )}

      {panel === "chat" && (
        <Copilot
          page={page}
          messages={messages}
          typing={typing}
          scopes={scopes}
          onToggleScope={(k) => setScopes((s) => ({ ...s, [k]: !s[k] }))}
          draft={draft}
          onDraft={setDraft}
          onAsk={ask}
          onAction={runAction}
          onCollapse={() => setChatOpen(false)}
          overlay={narrow}
        />
      )}

      {panel === "rail" && !narrow && (
        <aside className="rail">
          <button className="plain logo-mark logo-mark-dark" title="Open Copilot" onClick={() => setChatOpen(true)}>m</button>
          <div className="rail-label">Copilot</div>
        </aside>
      )}

      {reviewOpen && pendingCount > 0 && (
        <ReviewDialog
          pending={pending}
          onRevert={(p) => setPending((s) => { const n = { ...s }; delete n[p]; return n; })}
          onClose={() => setReviewOpen(false)}
          onPublish={publish}
        />
      )}

      {jsonOpen && <JsonDialog brand={view} hasDrafts={pendingCount > 0} onClose={() => setJsonOpen(false)} />}
    </div>
  );
}
