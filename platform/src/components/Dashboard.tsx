"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { fieldType, fileHealth, fmt, fmtTime, get, LABEL, publishPending, type FieldType, type Health, type Pending } from "@/lib/brand";
import { greeting, type ChatStreamEvent, type ClientAction, type LiveThinking, type Message, type PageName } from "@/lib/copilot";
import { ARTIFACTS, seedActivity, type ActivityEntry, type GeneratedVisual } from "@/lib/demo";
import type { AssetKind } from "@/lib/image-gen";
import { PAGE_TO_ROUTE, pageFromPathname } from "@/lib/routes";
import type { MasterBrand } from "@/lib/types";
import { VoiceEngine, type VoiceState } from "@/lib/voice";
import { Copilot } from "./Copilot";
import { JsonDialog } from "./Dialogs";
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
  generatingKinds: Record<AssetKind, number>;
  fileRuleCount: number;
  paused: Record<number, boolean>;
  togglePause: (i: number) => void;
  openEditor: OpenEditor;
  stageEdit: (path: string, label: string, value: string | string[]) => void;
  openJson: () => void;
  ask: (q: string) => void;
  generateVisual: (prompt: string, kind?: AssetKind) => void;
  assignAsset: (slot: "logo_light" | "logo_dark" | "favicon", url: string, label: string) => void;
  navigate: (p: Page) => void;
}

const DashboardContext = createContext<DashboardContextValue | null>(null);

export function useDashboard(): DashboardContextValue {
  const ctx = useContext(DashboardContext);
  if (!ctx) throw new Error("useDashboard must be used within DashboardShell");
  return ctx;
}

const SCOPES = ["Brand file", "Artifacts", "Memory", "Sources"];
const COPILOT_OPEN_KEY = "markedown:copilot-open";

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
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const vw = useViewportWidth();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (window.innerWidth < 820) setSidebarOpen(false);
  }, []);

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
      generatingKinds: { visual: 0, hero_image: 0, logo_light: 0, logo_dark: 0, favicon: 0 },
      fileRuleCount: 0,
      paused: {},
      togglePause: () => {},
      openEditor: () => {},
      stageEdit: () => {},
      openJson: () => {},
      ask: () => {},
      generateVisual: () => {},
      assignAsset: () => {},
      navigate,
    };
    return (
      <DashboardContext.Provider value={emptyCtx}>
        <div className="app">
          <Sidebar
            brand={null}
            page="Brands"
            onPage={navigate}
            full={sidebarOpen}
            onToggle={() => setSidebarOpen((o) => !o)}
            counts={{}}
          />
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
      sidebarOpen={sidebarOpen}
      onToggleSidebar={() => setSidebarOpen((o) => !o)}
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
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  children: React.ReactNode;
}

function Workspace({ brands, activeId, loadErrors, selectBrand, brand, onPublished, page, navigate, vw, sidebarOpen, onToggleSidebar, children }: WorkspaceProps) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatStateLoaded, setChatStateLoaded] = useState(false);
  const [draft, setDraft] = useState("");
  const [thinking, setThinking] = useState<LiveThinking | null>(null);
  const [modelLabel, setModelLabel] = useState("gemini-4-hydrogen");
  const [jsonOpen, setJsonOpen] = useState(false);
  const [scopes, setScopes] = useState<Record<string, boolean>>(() => Object.fromEntries(SCOPES.map((s) => [s, true])));
  const [activity, setActivity] = useState<ActivityEntry[]>(() => seedActivity(brand));
  const [messages, setMessages] = useState<Message[]>(() => [greeting(brand)]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [paused, setPaused] = useState<Record<number, boolean>>({});
  const [generated, setGenerated] = useState<GeneratedVisual[]>([]);
  const [generatingKinds, setGeneratingKinds] = useState<Record<AssetKind, number>>({
    visual: 0,
    hero_image: 0,
    logo_light: 0,
    logo_dark: 0,
    favicon: 0,
  });
  const genSeq = useRef(0);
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
    try {
      const saved = window.localStorage.getItem(COPILOT_OPEN_KEY);
      if (saved === "true") setChatOpen(true);
      else if (saved === "false") setChatOpen(false);
    } catch {
      // Ignore storage errors
    } finally {
      setChatStateLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!chatStateLoaded) return;
    try {
      window.localStorage.setItem(COPILOT_OPEN_KEY, String(chatOpen));
    } catch {
      // Ignore storage errors
    }
  }, [chatOpen, chatStateLoaded]);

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

  const emptyPending = useMemo<Pending>(() => ({}), []);
  const view = brand;
  const health = useMemo(() => fileHealth(brand, emptyPending), [brand, emptyPending]);

  const clearChat = () => {
    setMessages([greeting(brand)]);
    try {
      window.localStorage.removeItem(chatStorageKey);
    } catch {
      // Ignore storage errors
    }
  };

  // Latest values for async Copilot & asset requests.
  const latest = useRef({ brand, messages, page, scopes, thinking });
  latest.current = { brand, messages, page, scopes, thinking };

  const openEditor: OpenEditor = useCallback(
    (path, label, preset) => {
      const type = fieldType(path);
      const cur = get(brand, path);
      const value =
        preset !== undefined
          ? preset
          : type === "list"
            ? [...((cur as string[] | undefined) ?? [])]
            : ((cur as string | null | undefined) ?? (type === "color" ? "#888888" : ""));
      setEditing({ path, label: label ?? LABEL[path] ?? path, type, value, listInput: "" });
    },
    [brand],
  );

  const commitEdits = useCallback(
    async (patch: Pending, actor: "You" | "Nano Banana" = "You", summary?: string) => {
      const entries = Object.entries(patch);
      if (entries.length === 0) return;
      const current = latest.current.brand;
      const optimistic = publishPending(current, patch);
      onPublished(optimistic);
      const desc =
        summary ??
        (entries.length === 1
          ? `saved ${entries[0][1].label.toLowerCase()} to master_brand.json (v${optimistic.onboarding.rule_set_version}).`
          : `saved ${entries.length} changes to master_brand.json (v${optimistic.onboarding.rule_set_version}).`);
      setActivity((a) => [{ time: fmtTime(optimistic.updated_at), agent: actor, text: desc, tone: "sage" }, ...a]);

      try {
        const res = await fetch("/api/brand", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ brandId: current.brand_id, pending: patch }),
        });
        if (res.ok) {
          const data = (await res.json()) as { brand?: MasterBrand };
          if (data.brand) onPublished(data.brand);
        }
      } catch {
        // Optimistic update stays visible
      }
    },
    [onPublished],
  );

  const stageEdit = useCallback(
    (path: string, label: string, value: string | string[]) => {
      const orig = get(latest.current.brand, path);
      if (JSON.stringify(orig ?? null) === JSON.stringify(value)) return;
      void commitEdits({ [path]: { label, from: fmt(orig), to: value } });
    },
    [commitEdits],
  );

  const saveEdit = () => {
    if (!editing) return;
    stageEdit(editing.path, editing.label, editing.value);
    setEditing(null);
  };

  const applyClientActions = useCallback(
    (actions: ClientAction[]) => {
      for (const a of actions) {
        if (a.type === "brand_published") {
          onPublished(a.brand);
          const v = a.brand.onboarding.rule_set_version;
          const desc = a.summary
            ? `${a.summary} in master_brand.json (v${v}).`
            : `saved ${a.count} change${a.count > 1 ? "s" : ""} to master_brand.json (v${v}).`;
          setActivity((act) => [
            { time: fmtTime(a.brand.updated_at), agent: "Copilot", text: desc, tone: "sage" },
            ...act,
          ]);
        } else if (a.type === "open_editor") {
          openEditor(a.path, a.label, a.preset);
        } else if (a.type === "navigate") {
          navigate(a.page);
        } else if (a.type === "image_generated") {
          setGenerated((g) => [
            {
              id: Date.now() + Math.floor(Math.random() * 1000),
              title: a.image.label,
              prompt: a.prompt,
              bg: "var(--color-neutral-200)",
              imageUrl: a.image.url,
              model: a.image.model,
              status: "Published",
            },
            ...g,
          ]);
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
              { from: "agent", text: ev.text, refs: ev.refs, tools: ev.tools, images: ev.images },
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

  const assignAsset = useCallback(
    (slot: "logo_light" | "logo_dark" | "favicon", url: string, label: string) => {
      const path = `visuals.assets.${slot}`;
      const current = get(latest.current.brand, path) as string | null | undefined;
      const targetVal = current === url ? null : url;
      void commitEdits({ [path]: { label, from: fmt(current), to: targetVal } });
    },
    [commitEdits],
  );

  const generateVisual = useCallback(
    async (prompt: string, kind: AssetKind = "visual") => {
      const id = Date.now() * 1000 + (++genSeq.current % 1000);
      const title =
        kind !== "visual"
          ? `${brand.identity.name} ${kind.replace("_", " ")}`
          : prompt.length > 34
            ? `${prompt.slice(0, 34)}…`
            : prompt;

      setGeneratingKinds((prev) => ({ ...prev, [kind]: prev[kind] + 1 }));
      setGenerated((g) => [
        { id, title, prompt: prompt || `Generate ${kind.replace("_", " ")}`, bg: "var(--color-neutral-200)", status: "Generating" },
        ...g,
      ]);

      try {
        const res = await fetch("/api/assets/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ brandId: brand.brand_id, prompt, kind }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          url?: string;
          model?: string;
          error?: string;
        };

        if (!res.ok || !data.url) {
          setGenerated((g) =>
            g.map((x) => (x.id === id ? { ...x, status: "Error", error: data.error || res.statusText } : x)),
          );
          return;
        }

        const url = data.url;
        setGenerated((g) =>
          g.map((x) => (x.id === id ? { ...x, imageUrl: url, model: data.model, status: "Published" } : x)),
        );

        const curBrand = latest.current.brand;
        if (kind === "logo_light" || kind === "logo_dark" || kind === "favicon") {
          const path = `visuals.assets.${kind}`;
          const orig = get(curBrand, path);
          await commitEdits(
            { [path]: { label: LABEL[path] ?? kind, from: fmt(orig), to: url } },
            "Nano Banana",
            `generated ${title} (${data.model ?? "Gemini Image"}).`,
          );
        } else if (kind === "hero_image") {
          const path = "visuals.assets.hero_images";
          const curList = [...((get(curBrand, path) as string[] | undefined) ?? [])];
          if (!curList.includes(url)) curList.unshift(url);
          await commitEdits(
            { [path]: { label: "Hero images", from: fmt(get(curBrand, path)), to: curList } },
            "Nano Banana",
            `generated ${title} (${data.model ?? "Gemini Image"}).`,
          );
        } else {
          const path = "visuals.assets.generated_assets";
          const curList = [...((get(curBrand, path) as string[] | undefined) ?? [])];
          if (!curList.includes(url)) curList.unshift(url);
          await commitEdits(
            { [path]: { label: "Generated assets", from: fmt(get(curBrand, path)), to: curList } },
            "Nano Banana",
            `generated ${title} (${data.model ?? "Gemini Image"}).`,
          );
        }
      } catch (err) {
        setGenerated((g) =>
          g.map((x) =>
            x.id === id
              ? { ...x, status: "Error", error: err instanceof Error ? err.message : "Network error" }
              : x,
          ),
        );
      } finally {
        setGeneratingKinds((prev) => ({ ...prev, [kind]: Math.max(0, prev[kind] - 1) }));
      }
    },
    [brand.brand_id, brand.identity.name, commitEdits],
  );

  const ctxValue: DashboardContextValue = {
    brands,
    activeId,
    loadErrors,
    selectBrand,
    brand,
    view,
    pending: emptyPending,
    health,
    activity,
    generated,
    generatingKinds,
    fileRuleCount,
    paused,
    togglePause: (i) => setPaused((p) => ({ ...p, [i]: !p[i] })),
    openEditor,
    stageEdit,
    openJson: () => setJsonOpen(true),
    ask,
    generateVisual,
    assignAsset,
    navigate,
  };

  const narrow = vw < 1100;
  const panel = editing ? "editor" : chatOpen ? "chat" : "rail";

  return (
    <DashboardContext.Provider value={ctxValue}>
      <div className="app">
        <Sidebar
          brand={view}
          page={page}
          onPage={navigate}
          full={sidebarOpen}
          onToggle={onToggleSidebar}
          counts={{
            "Brand kit": health.missing.length ? String(health.missing.length) : "",
            "Design systems": view.onboarding.document_plan.length ? String(view.onboarding.document_plan.length) : "",
            Artifacts: String(ARTIFACTS.length),
            Assets: String(new Set([...view.visuals.assets.hero_images, ...view.visuals.assets.generated_assets]).size),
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
        </main>

        {panel === "editor" && editing && (
          <FieldEditor
            brand={brand}
            view={view}
            pending={emptyPending}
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
            brand={brand}
            pending={emptyPending}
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

        {jsonOpen && <JsonDialog brand={view} onClose={() => setJsonOpen(false)} />}
      </div>
    </DashboardContext.Provider>
  );
}
