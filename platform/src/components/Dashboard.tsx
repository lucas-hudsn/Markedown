"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { applyPending, fieldType, fileHealth, fmt, fmtTime, get, LABEL, publishPending, type FieldType, type Health, type Pending } from "@/lib/brand";
import { greeting, type ChatStreamEvent, type ClientAction, type LiveThinking, type Message, type PageName } from "@/lib/copilot";
import { ARTIFACTS, seedActivity, type ActivityEntry, type GeneratedVisual } from "@/lib/demo";
import { PAGE_TO_ROUTE, pageFromPathname } from "@/lib/routes";
import type { MasterBrand } from "@/lib/types";
import { VoiceEngine, type VoiceState } from "@/lib/voice";
import { Copilot } from "./Copilot";
import { JsonDialog, ReviewDialog } from "./Dialogs";
import { FieldEditor } from "./FieldEditor";
import { Sidebar } from "./Sidebar";

export type Page = PageName;

export interface Editing {
  path: string;
  label: string;
  type: FieldType;
  value: string | string[];
  listInput: string;
}

export type OpenEditor = (path: string, label?: string, preset?: string | string[]) => void;

export interface DashboardContextValue {
  brands: MasterBrand[];
  activeId: string | null;
  loadErrors: string[];
  selectBrand: (id: string) => void;
  brand: MasterBrand | null;
  view: MasterBrand | null;
  pending: Pending;
  health: Health | null;
  activity: ActivityEntry[];
  generated: GeneratedVisual[];
  fileRuleCount: number;
  paused: Record<number, boolean>;
  togglePause: (i: number) => void;
  openEditor: OpenEditor;
  openJson: () => void;
  ask: (q: string) => void;
  generateVisual: (prompt: string) => void;
  navigate: (p: Page) => void;
}

const DashboardContext = createContext<DashboardContextValue | null>(null);

export function useDashboard(): DashboardContextValue {
  const ctx = useContext(DashboardContext);
  if (!ctx) throw new Error("useDashboard must be used within DashboardShell");
  return ctx;
}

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
  children: React.ReactNode;
}

export default function DashboardShell({ brands: initial, loadErrors, children }: Props) {
  const [brands, setBrands] = useState(initial);
  const [activeId, setActiveId] = useState<string | null>(initial[0]?.brand_id ?? null);
  const vw = useViewportWidth();
  const pathname = usePathname();
  const router = useRouter();

  const page = pageFromPathname(pathname);
  const brand = brands.find((b) => b.brand_id === activeId) ?? null;

  const navigate = useCallback(
    (p: Page) => {
      router.push(PAGE_TO_ROUTE[p]);
    },
    [router],
  );

  const selectBrand = useCallback(
    (id: string) => {
      setActiveId(id);
      router.push(PAGE_TO_ROUTE.Overview);
    },
    [router],
  );

  if (!brand) {
    const emptyCtx: DashboardContextValue = {
      brands,
      activeId,
      loadErrors,
      selectBrand,
      brand: null,
      view: null,
      pending: {},
      health: null,
      activity: [],
      generated: [],
      fileRuleCount: 0,
      paused: {},
      togglePause: () => {},
      openEditor: () => {},
      openJson: () => {},
      ask: () => {},
      generateVisual: () => {},
      navigate,
    };
    return (
      <DashboardContext.Provider value={emptyCtx}>
        <div className="app">
          <Sidebar brand={null} page="Brands" onPage={navigate} full={vw >= 820} counts={{}} />
          <main className="main">
            <header className="topbar">
              <div className="crumbs">Markedown <span className="faint">/</span> <b>Brands</b></div>
            </header>
            {children}
          </main>
        </div>
      </DashboardContext.Provider>
    );
  }

  return (
    <Workspace
      key={brand.brand_id}
      brands={brands}
      activeId={activeId}
      loadErrors={loadErrors}
      selectBrand={selectBrand}
      brand={brand}
      onPublished={(b) => setBrands((list) => list.map((x) => (x.brand_id === b.brand_id ? b : x)))}
      page={page}
      navigate={navigate}
      vw={vw}
    >
      {children}
    </Workspace>
  );
}

interface WorkspaceProps {
  brands: MasterBrand[];
  activeId: string | null;
  loadErrors: string[];
  selectBrand: (id: string) => void;
  brand: MasterBrand;
  onPublished: (b: MasterBrand) => void;
  page: Page;
  navigate: (p: Page) => void;
  vw: number;
  children: React.ReactNode;
}

function Workspace({ brands, activeId, loadErrors, selectBrand, brand, onPublished, page, navigate, vw, children }: WorkspaceProps) {
  const [pending, setPending] = useState<Pending>({});
  const [editing, setEditing] = useState<Editing | null>(null);
  const [chatOpen, setChatOpen] = useState(true);
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState<LiveThinking | null>(null);
  const [modelLabel, setModelLabel] = useState("gemini-4-neon");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [scopes, setScopes] = useState<Record<string, boolean>>(() => Object.fromEntries(SCOPES.map((s) => [s, true])));
  const [activity, setActivity] = useState<ActivityEntry[]>(() => seedActivity(brand));
  const [messages, setMessages] = useState<Message[]>(() => [greeting(brand)]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [paused, setPaused] = useState<Record<number, boolean>>({});
  const [generated, setGenerated] = useState<GeneratedVisual[]>([]);
  const [fileRuleCount] = useState(brand.learned_preferences.presentation_rules.length);

  const voiceRef = useRef<VoiceEngine | null>(null);
  const [voice, setVoice] = useState<VoiceState>({
    mode: "text",
    speaking: false,
    micOn: false,
    listening: false,
    partial: "",
    level: 0,
    error: null,
  });
  const [voiceOn, setVoiceOn] = useState(true);
  const [voiceCfg, setVoiceCfg] = useState({ gradium: false, voiceId: "Bla6SbVMczYnOhfK", language: "en" });

  const chatStorageKey = `markedown:chat:${brand.brand_id}`;

  useEffect(() => {
    if (window.innerWidth < 1100) setChatOpen(false);
  }, []);

  useEffect(() => {
    const engine = new VoiceEngine();
    voiceRef.current = engine;
    const unsub = engine.subscribe(setVoice);
    fetch("/api/voice/token?check=1", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { gradium?: boolean; voice_id?: string; language?: string }) => {
        setVoiceCfg({
          gradium: Boolean(d.gradium),
          voiceId: d.voice_id || "Bla6SbVMczYnOhfK",
          language: d.language || "en",
        });
      })
      .catch(() => {});
    return () => {
      unsub();
      engine.stopSpeaking();
      engine.stopMic();
    };
  }, []);

  useEffect(() => {
    voiceRef.current?.configure({ ...voiceCfg, enabled: voiceOn });
    if (!voiceOn) {
      voiceRef.current?.stopSpeaking();
      voiceRef.current?.stopMic();
    }
  }, [voiceCfg, voiceOn]);

  useEffect(() => {
    voiceRef.current?.setMuted(thinking !== null);
  }, [thinking]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(chatStorageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as Message[];
        if (Array.isArray(parsed) && parsed.length > 0) setMessages(parsed);
      }
    } catch {
      // Ignore storage errors
    } finally {
      setHistoryLoaded(true);
    }
  }, [chatStorageKey]);

  useEffect(() => {
    if (!historyLoaded) return;
    try {
      window.localStorage.setItem(chatStorageKey, JSON.stringify(messages.slice(-50)));
    } catch {
      // Ignore quota/storage errors
    }
  }, [chatStorageKey, historyLoaded, messages]);

  const view = useMemo(() => applyPending(brand, pending), [brand, pending]);
  const health = useMemo(() => fileHealth(brand, pending), [brand, pending]);

  const clearChat = () => {
    setMessages([greeting(view)]);
    try {
      window.localStorage.removeItem(chatStorageKey);
    } catch {
      // Ignore storage errors
    }
  };

  // Latest values for async Copilot requests.
  const latest = useRef({ brand, view, pending, messages, page, scopes, thinking });
  latest.current = { brand, view, pending, messages, page, scopes, thinking };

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

  const publish = async () => {
    const n = Object.keys(pending).length;
    if (n === 0) return;
    let next = publishPending(brand, pending);
    try {
      const res = await fetch("/api/brand", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brandId: brand.brand_id, pending }),
      });
      if (res.ok) {
        const data = (await res.json()) as { brand?: MasterBrand };
        if (data.brand) next = data.brand;
      }
    } catch {
      // Keep local published state even if disk write fails
    }
    const v = next.onboarding.rule_set_version;
    const s = n > 1 ? "s" : "";
    onPublished(next);
    setPending({});
    setReviewOpen(false);
    setActivity((a) => [{ time: fmtTime(next.updated_at), agent: "You", text: `published ${n} change${s} to master_brand.json (v${v}).`, tone: "sage" }, ...a]);
    setMessages((m) => [...m, { from: "agent", text: `Published ${n} change${s} to master_brand.json (v${v}).`, refs: [`v${v}`] }]);
  };

  const applyClientActions = useCallback(
    (actions: ClientAction[]) => {
      for (const a of actions) {
        if (a.type === "stage_edit") {
          setPending((p) => ({ ...p, [a.path]: { label: a.label, from: a.from, to: a.to } }));
        } else if (a.type === "discard_edits") {
          if (a.path) {
            setPending((p) => {
              const next = { ...p };
              delete next[a.path!];
              return next;
            });
          } else {
            setPending({});
          }
        } else if (a.type === "brand_published") {
          onPublished(a.brand);
          setPending({});
          setReviewOpen(false);
          const v = a.brand.onboarding.rule_set_version;
          const s = a.count > 1 ? "s" : "";
          setActivity((act) => [
            { time: fmtTime(a.brand.updated_at), agent: "Copilot", text: `published ${a.count} change${s} to master_brand.json (v${v}).`, tone: "sage" },
            ...act,
          ]);
        } else if (a.type === "open_editor") {
          openEditor(a.path, a.label, a.preset);
        } else if (a.type === "navigate") {
          navigate(a.page);
        }
      }
    },
    [navigate, onPublished, openEditor],
  );

  const ask = useCallback(
    async (q: string, via: "text" | "voice" = "text") => {
      const trimmed = q.trim();
      if (!trimmed || latest.current.thinking) return;
      voiceRef.current?.stopSpeaking();
      setChatOpen(true);
      setEditing(null);
      setDraft("");
      setThinking({ status: "Connecting…", tools: [], refs: [] });

      const userMsg: Message = { from: "user", text: trimmed };
      const nextMessages = [...latest.current.messages, userMsg];
      setMessages(nextMessages);

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            brandId: latest.current.brand.brand_id,
            messages: nextMessages,
            pending: latest.current.pending,
            page: latest.current.page,
            scopes: latest.current.scopes,
            via,
          }),
        });

        if (!res.ok || !res.body) {
          const errText = await res.text().catch(() => res.statusText);
          setMessages((m) => [...m, { from: "agent", text: `Error: ${errText || res.statusText}` }]);
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        const handleEvent = (ev: ChatStreamEvent) => {
          if (ev.type === "status") {
            setThinking((t) => (t ? { ...t, status: ev.text } : { status: ev.text, tools: [], refs: [] }));
          } else if (ev.type === "tool_start") {
            setThinking((t) =>
              t ? { ...t, tools: [...t.tools, { name: ev.name, ok: true, status: "running" }] } : null,
            );
          } else if (ev.type === "tool_end") {
            setThinking((t) => {
              if (!t) return null;
              const tools = [...t.tools];
              const idx = tools.findLastIndex((x) => x.name === ev.name && x.status === "running");
              if (idx >= 0) tools[idx] = { name: ev.name, ok: ev.ok, status: "done" };
              else tools.push({ name: ev.name, ok: ev.ok, status: "done" });
              return { ...t, tools, refs: ev.refs };
            });
          } else if (ev.type === "done") {
            if (ev.model) setModelLabel(ev.model);
            if (ev.actions?.length) applyClientActions(ev.actions);
            setMessages((m) => [
              ...m,
              { from: "agent", text: ev.text, refs: ev.refs, tools: ev.tools },
            ]);
            if (via === "voice" && voiceRef.current && voiceRef.current.state.mode !== "text") {
              void voiceRef.current.speak([ev.text]);
            }
          } else if (ev.type === "error") {
            setMessages((m) => [...m, { from: "agent", text: `Error: ${ev.error}` }]);
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            handleEvent(JSON.parse(line) as ChatStreamEvent);
          }
        }
        if (buffer.trim()) {
          handleEvent(JSON.parse(buffer) as ChatStreamEvent);
        }
      } catch (err) {
        setMessages((m) => [
          ...m,
          { from: "agent", text: `Error reaching /api/chat: ${err instanceof Error ? err.message : "Network error"}` },
        ]);
      } finally {
        setThinking(null);
      }
    },
    [applyClientActions],
  );

  useEffect(() => {
    if (!voiceRef.current) return;
    voiceRef.current.onUtterance = (text) => {
      void ask(text, "voice");
    };
  }, [ask]);

  const toggleMic = async () => {
    const engine = voiceRef.current;
    if (!engine) return;
    await engine.unlock();
    if (engine.state.speaking) {
      engine.stopSpeaking();
      if (!engine.state.micOn) await engine.toggleMic();
      return;
    }
    await engine.toggleMic();
  };

  // Simulated until the image agent is connected: a palette-coloured placeholder that turns into a draft.
  const generateVisual = useCallback(
    (prompt: string) => {
      const pal = view.onboarding.palette.slice(0, 12);
      const bg = pal.length ? pal[Math.floor(Math.random() * pal.length)].value : "var(--color-neutral-300)";
      const id = Date.now();
      setGenerated((g) => [{ id, title: prompt.length > 30 ? `${prompt.slice(0, 30)}…` : prompt, prompt, bg, status: "Generating" }, ...g]);
      setTimeout(() => setGenerated((g) => g.map((x) => (x.id === id ? { ...x, status: "Draft" } : x))), 1800);
    },
    [view.onboarding.palette],
  );

  const ctxValue: DashboardContextValue = {
    brands,
    activeId,
    loadErrors,
    selectBrand,
    brand,
    view,
    pending,
    health,
    activity,
    generated,
    fileRuleCount,
    paused,
    togglePause: (i) => setPaused((p) => ({ ...p, [i]: !p[i] })),
    openEditor,
    openJson: () => setJsonOpen(true),
    ask,
    generateVisual,
    navigate,
  };

  const narrow = vw < 1100;
  const panel = editing ? "editor" : chatOpen ? "chat" : "rail";
  const pendingCount = Object.keys(pending).length;

  return (
    <DashboardContext.Provider value={ctxValue}>
      <div className="app">
        <Sidebar
          brand={view}
          page={page}
          onPage={navigate}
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

          {children}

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
            thinking={thinking}
            modelLabel={modelLabel}
            scopes={scopes}
            onToggleScope={(k) => setScopes((s) => ({ ...s, [k]: !s[k] }))}
            draft={draft}
            onDraft={setDraft}
            onAsk={(q) => void ask(q, "text")}
            onClear={clearChat}
            voice={voice}
            voiceOn={voiceOn}
            onToggleVoice={() => setVoiceOn((v) => !v)}
            onMic={() => void toggleMic()}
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
    </DashboardContext.Provider>
  );
}
