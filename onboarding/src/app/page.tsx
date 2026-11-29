"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CompanyCard, DecisionCards, DesignSystemsCard, GuideRulesCard, PlanCard, ResultCard, UploadCard } from "@/components/cards";
import { ProofCard } from "@/components/proof";
import { GuidePanel, Inspector } from "@/components/guide";
import { ArrowDown, ArrowRight, AtSign, Check, ChevronDown, FileSearch, Globe, Mic, RotateCcw } from "@/components/icons";
import { HeroWash, WelcomeArt } from "@/components/illustrations";
import type { ReadReport, SourceToRead } from "@/components/source-list";
import { VoiceEngine, type VoiceState } from "@/lib/client/voice";
import type { EngineResult, Health, Session, Step } from "@/lib/types";
import type { RuleAction } from "@/lib/rule-decisions";

const STEPS: { id: Step; label: string }[] = [
  { id: "company", label: "Company" },
  { id: "upload", label: "Files" },
  { id: "plan", label: "Documents" },
  { id: "decide", label: "Decisions" },
  { id: "done", label: "Brand file" },
];
const VOICE_KEY = "markedown.onboarding.voice";
const STORE_KEY = "markedown.onboarding.session";

export default function Page() {
  const [health, setHealth] = useState<Health | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voiceOn, setVoiceOn] = useState(true);
  const [switchingProvider, setSwitchingProvider] = useState(false);
  const engine = useMemo(() => new VoiceEngine(), []);
  const [voice, setVoice] = useState<VoiceState>(engine.state);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  useEffect(() => engine.subscribe(setVoice), [engine]);
  useEffect(() => () => engine.stopMic(), [engine]);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then(setHealth)
      .catch(() => setError("The onboarding server did not answer."));
    // pick up where we left off after a reload
    let id: string | null = null;
    try {
      id = localStorage.getItem(STORE_KEY);
      if (localStorage.getItem(VOICE_KEY) === "off") setVoiceOn(false);
    } catch {}
    if (id)
      fetch(`/api/session?id=${encodeURIComponent(id)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: EngineResult | null) => d && setSession(d.session))
        .catch(() => {});
  }, []);

  useEffect(() => {
    if (health)
      engine.configure({ gradium: health.gradium.configured, language: health.gradium.language, voiceId: health.gradium.voice_id, enabled: voiceOn });
    if (!voiceOn) {
      engine.stopSpeaking();
      engine.stopMic();
    }
  }, [health, voiceOn, engine]);

  /** Every state change goes through here: call the server, take the new session, let the guide speak. True if it worked. */
  const run = useCallback(
    async (label: string | null, request: () => Promise<Response>, onResult?: (result: EngineResult) => void): Promise<boolean> => {
      engine.stopSpeaking();
      if (label) {
        setBusy(label);
        engine.setMuted(true);
      }
      setError(null);
      try {
        const res = await request();
        // A server that fell over answers with an empty body or an error page, not with JSON: say that,
        // instead of "Unexpected end of JSON input".
        const body = await res.text();
        let data: (Partial<EngineResult> & { error?: string }) | null = null;
        try {
          data = body ? JSON.parse(body) : null;
        } catch {}
        if (!res.ok) throw new Error(data?.error ?? `The onboarding server failed (HTTP ${res.status}). ${res.status >= 500 ? "Its session store may be down: is ClickHouse running?" : ""}`.trim());
        if (!data?.session) throw new Error("The onboarding server sent an answer I could not read. Try that again.");
        const result = data as EngineResult;
        onResult?.(result);
        setSession(result.session);
        try {
          localStorage.setItem(STORE_KEY, result.session.id);
        } catch {}
        engine.setMuted(false);
        void engine.speak(result.say);
        return true;
      } catch (err) {
        engine.setMuted(false);
        setError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [engine],
  );

  const post = (path: string, body: unknown) => () =>
    fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  /** Voice is the main way in: the microphone goes on with the first click and stays on. */
  const changeVoice = (on: boolean) => {
    setVoiceOn(on);
    try {
      localStorage.setItem(VOICE_KEY, on ? "on" : "off");
    } catch {}
  };
  const begin = async () => {
    await engine.unlock();
    if (voiceOn && engine.state.mode !== "text" && !engine.state.micOn) await engine.toggleMic();
    await run("Starting", () => fetch("/api/session", { method: "POST" }));
  };
  /** The one mic button: interrupt the guide, turn the microphone on, or mute it. */
  const pressMic = async () => {
    await engine.unlock();
    if (engine.state.speaking) {
      engine.stopSpeaking();
      if (!engine.state.micOn) await engine.toggleMic();
      return;
    }
    await engine.toggleMic();
  };

  const restart = () => {
    engine.stopSpeaking();
    engine.stopMic();
    try {
      localStorage.removeItem(STORE_KEY);
    } catch {}
    setSession(null);
    setError(null);
  };

  const changeProvider = async (provider: "spark" | "gemini") => {
    if (switchingProvider || health?.provider === provider) return;
    setSwitchingProvider(true);
    setError(null);
    try {
      const res = await fetch("/api/health", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? res.statusText);
      setHealth(data as Health);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSwitchingProvider(false);
    }
  };

  const activeModels = health?.provider === "gemini" ? health.gemini.models : health?.spark.models;
  const providerPlace = health?.provider === "gemini" ? "on Gemini" : "on the Spark";

  const sayToGuide = useCallback(
    (text: string, via: "voice" | "text") => {
      const s = sessionRef.current;
      if (!s || !text.trim()) return;
      const m = health?.provider === "gemini" ? health.gemini.models : health?.spark.models;
      const where = health?.provider === "gemini" ? "on Gemini" : "on the Spark";
      const label =
        s.step === "company"
          ? `Looking up your company · Tavily, then ${m?.reason.name ?? "the model"} ${where}`
          : /\b(example|sample|demo)\b/i.test(text) && (s.step === "upload" || s.step === "done")
            ? `Measuring the example · MuPDF, then ${m?.vision.name ?? "the vision model"} ${where}`
            : `Understanding your answer · ${m?.fast.name ?? "the model"} ${where}`;
      void run(label, post("/api/agent", { sessionId: s.id, text, via }));
    },
    [health, run],
  );
  useEffect(() => {
    engine.onUtterance = (text) => sayToGuide(text, "voice");
  }, [engine, sayToGuide]);

  const actions = {
    company: (name: string, website?: string, description?: string) =>
      session &&
      run(
        `Looking up ${name} · Tavily, then ${activeModels?.reason.name ?? "the model"} ${providerPlace}`,
        post("/api/company", { sessionId: session.id, name, website, description }),
      ),
    togglePlan: (id: string, selected: boolean) => {
      if (!session) return;
      setSession({ ...session, plan: session.plan.map((p) => (p.id === id ? { ...p, selected } : p)) });
      void run(null, post("/api/plan", { sessionId: session.id, toggle: [{ id, selected }] }));
    },
    addPlan: (label: string) => session && run(null, post("/api/plan", { sessionId: session.id, add: [label] })),
    confirmPlan: () => session && run("Saving the plan", post("/api/plan", { sessionId: session.id, confirm: true })),
    // one request per file, one after the other: each answer carries the session the next one builds on
    upload: async (files: File[]) => {
      if (!session) return;
      for (const [i, file] of files.entries()) {
        const form = new FormData();
        form.set("sessionId", session.id);
        form.set("file", file);
        const nth = files.length > 1 ? ` (${i + 1} of ${files.length})` : "";
        await run(`Measuring ${file.name}${nth} · MuPDF, then ${activeModels?.vision.name ?? "the vision model"} ${providerPlace}`, () =>
          fetch("/api/upload", { method: "POST", body: form }),
        );
      }
    },
    // "That is all I have" on card 2, also when that is nothing: on to the document plan.
    continue: () => session && run("Going on with what is there", post("/api/continue", { sessionId: session.id })),
    // The list of web pages on card 2. One request per address, so each row shows how it went while the others
    // wait; a closing request compares everything once and lets the guide speak, also when a page failed.
    readSources: async (sources: SourceToRead[], report: ReadReport) => {
      if (!session) return;
      const read: string[] = [];
      let failed = 0;
      let have = 0; // pages the session held already: not read in this click, so not reported as read
      for (const [i, source] of sources.entries()) {
        report({ input: source.url, state: "reading" });
        let answered = false;
        const nth = sources.length > 1 ? ` (${i + 1} of ${sources.length})` : "";
        // An Instagram profile goes the same way as a page: its address in { urls }. The server reads it through
        // Apify (or a recording) instead of the headless browser, and says in the row's reason when it cannot.
        const profile = source.kind === "instagram";
        const what = source.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/+$/, "").slice(0, 40);
        await run(
          profile
            ? `Reading ${what}${nth} · ${health?.social?.mode === "live" && health.social.key ? "Apify, which can take a minute" : "a recorded answer"}`
            : `Reading ${what}${nth} · headless Chrome, then ${activeModels?.vision.name ?? "the vision model"} ${providerPlace}`,
          post("/api/upload", { sessionId: session.id, urls: [source.url], more: true }),
          (result) => {
            for (const page of result.pages ?? []) {
              answered = true;
              report(page);
              if (page.state === "read" && page.url) read.push(page.url);
              else if (page.state === "have") have++;
              else if (page.state === "failed") failed++;
            }
          },
        );
        if (!answered) (report({ input: source.url, state: "failed", reason: "The request for this page failed on the way to the server or in it." }), failed++);
      }
      await run("Comparing what I read", post("/api/upload", { sessionId: session.id, urls: [], earlier: read, failed, have }));
    },
    example: () =>
      session &&
      run(
        health?.example && health.example.name !== "specimen"
          ? `Reading the ${health.example.name} sources · headless Chrome and MuPDF, then ${activeModels?.vision.name ?? "the vision model"} ${providerPlace}`
          : `Measuring the example · MuPDF, then ${activeModels?.vision.name ?? "the vision model"} ${providerPlace}`,
        post("/api/upload", { sessionId: session.id, example: true }),
      ),
    // One click for a whole set of documents on this laptop. The server reads them from local-examples/, one
    // request per file so the page shows each one as it comes in; the guide speaks once, at the end.
    exampleSet: async (id: string) => {
      const set = health?.examples.find((e) => e.id === id);
      if (!session || !set) return;
      const have = new Set(session.files.map((f) => f.name));
      const todo = set.files.filter((f) => f.present && !have.has(f.name));
      const vision = activeModels?.vision.name ?? "the vision model";
      for (const [i, file] of todo.entries()) {
        const ok = await run(
          `Measuring ${file.name} (${i + 1} of ${todo.length}) · MuPDF, then ${vision} ${providerPlace}`,
          post("/api/upload", { sessionId: session.id, example: id, file: file.path, more: true }),
        );
        if (!ok) break; // the files that did come in are still compared below: stored but never analysed was a dead end
      }
      await run(`Comparing the ${set.name} documents`, post("/api/upload", { sessionId: session.id, example: id, only: "files", summary: true }));
    },
    examplePages: (id: string) => {
      const set = health?.examples.find((e) => e.id === id);
      return (
        session &&
        set &&
        run(
          `Reading ${set.urls.length} ${set.name} ${set.urls.length === 1 ? "page" : "pages"} · headless Chrome, then ${activeModels?.vision.name ?? "the vision model"} ${providerPlace}`,
          post("/api/upload", { sessionId: session.id, example: id, only: "web" }),
        )
      );
    },
    rules: (ids: string[] | "all", action: RuleAction) =>
      session &&
      run({ confirm: "Confirming", drop: "Dropping", unsure: "Putting it on the review list", reopen: "Reopening" }[action], post("/api/rule", { sessionId: session.id, ids, action })),
    looksRight: () => session && run("Confirming what is shown", post("/api/confirm", { sessionId: session.id })),
    choose: (questionId: string, choice: "A" | "B" | "both" | "neither" | "ask") =>
      session && run("Noting your decision", post("/api/answer", { sessionId: session.id, questionId, choice })),
    // card 6: a pick for one part of a document's design. Silent, like ticking a document on the plan: the picture is the feedback.
    chooseDesign: async (request: { doc: string; slot?: string; value?: string | null; reset?: true }) => {
      if (!session) return false;
      // Every request saves the whole session. A pick sent while another step is still running would overwrite
      // that step's result, or be overwritten by it.
      if (busy) {
        setError("Another step is still running. Pick again when it has finished.");
        return false;
      }
      return run(null, post("/api/design-systems", { sessionId: session.id, ...request }));
    },
  };

  const stepIndex = session ? STEPS.findIndex((s) => s.id === session.step) : -1;

  return (
    <div className="shell">
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden>
            M<ArrowDown size={10} stroke={1.6} />
          </span>
          <span className="wordmark">Markedown</span>
          <span className="tag">Onboarding · draft</span>
        </div>
        <div className="chips">
          <StatusChips health={health} voice={voice} switching={switchingProvider} onProvider={changeProvider} />
          {session && (
            <>
              <span className="vsep" aria-hidden />
              <button className="link" onClick={restart}>
                <RotateCcw size={14} />
                Start over
              </button>
            </>
          )}
        </div>
      </header>

      {!session ? (
        <Welcome
          health={health}
          voiceOn={voiceOn}
          setVoiceOn={changeVoice}
          onStart={begin}
          busy={!!busy}
          error={error}
          switching={switchingProvider}
          onProvider={changeProvider}
        />
      ) : (
        <div className="grid">
          <main className="stage">
            <ol className="steps" aria-label="Progress">
              {STEPS.map((s, i) => (
                <li key={s.id} className={i < stepIndex ? "past" : i === stepIndex ? "now" : ""}>
                  {/* the tab bar is the one progress indicator: a done step carries a green check, the number stays for screen readers */}
                  {i < stepIndex && (
                    <i className="step-done" aria-hidden>
                      <Check size={10} stroke={1.5} />
                    </i>
                  )}
                  <span className="sr-only">{i + 1}</span>
                  {s.label}
                </li>
              ))}
            </ol>
            {error && (
              <div className="alert" role="alert">
                {error}
              </div>
            )}
            <CompanyCard session={session} busy={!!busy} sets={health?.examples ?? []} onSubmit={actions.company} />
            {session.company && session.step !== "company" && (
              <UploadCard
                session={session}
                busy={!!busy}
                example={health?.example}
                sets={health?.examples ?? []}
                onUpload={actions.upload}
                onRead={actions.readSources}
                onContinue={actions.continue}
                onExample={actions.example}
                onSet={actions.exampleSet}
                onSetPages={actions.examplePages}
                social={health?.social}
              />
            )}
            {/* the plan follows card 2 also when no file came in: "continue without files" leads here */}
            {session.company && session.step !== "company" && session.step !== "upload" && (
              <PlanCard session={session} busy={!!busy} onToggle={actions.togglePlan} onAdd={actions.addPlan} onConfirm={actions.confirmPlan} />
            )}
            {session.plan_confirmed && session.questions.length > 0 && <DecisionCards session={session} busy={!!busy} onChoose={actions.choose} />}
            {session.plan_confirmed && <GuideRulesCard session={session} busy={!!busy} onDecide={actions.rules} />}
            {/* The cards are numbered in the order they stand here: 6 design systems, 7 the proof slide, 8 the brand file.
                With nothing measured the brand file is still shown at the end: it says what is missing. The design
                systems and the proof slide need at least one measured value and stay away until there is one. */}
            {session.plan_confirmed && session.tokens.length > 0 && <DesignSystemsCard session={session} busy={!!busy} path={health?.design_systems_path} onChoose={actions.chooseDesign} />}
            {session.plan_confirmed && session.tokens.length > 0 && <ProofCard session={session} busy={!!busy} onConfirm={actions.looksRight} />}
            {session.plan_confirmed && (session.tokens.length > 0 || session.step === "done") && <ResultCard session={session} masterBrandPath={health?.master_brand_path} />}
            {/* the steps still to come, as one quiet line under the card you are on (decoration: the tabs above say the same) */}
            {!session.plan_confirmed && stepIndex >= 0 && (
              <p className="upcoming" aria-hidden>
                <span>Next</span>
                {STEPS.slice(stepIndex + 1).map((s) => (
                  <b key={s.id}>{s.label}</b>
                ))}
              </p>
            )}
          </main>
          <aside className="side">
            <GuidePanel
              session={session}
              voice={voice}
              busy={busy}
              voiceOn={voiceOn}
              setVoiceOn={changeVoice}
              onSay={(t) => sayToGuide(t, "text")}
              onMic={pressMic}
              onReplay={(lines) => engine.unlock().then(() => engine.speak(lines))}
            />
            <Inspector session={session} health={health} />
          </aside>
        </div>
      )}
    </div>
  );
}

function ProviderToggle({
  provider,
  disabled,
  onChange,
}: {
  provider: "spark" | "gemini";
  disabled: boolean;
  onChange: (p: "spark" | "gemini") => void;
}) {
  return (
    <div className="provider-toggle" role="radiogroup" aria-label="Model provider">
      <button
        type="button"
        role="radio"
        aria-checked={provider === "spark"}
        disabled={disabled}
        onClick={() => onChange("spark")}
      >
        Local (Spark)
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={provider === "gemini"}
        disabled={disabled}
        onClick={() => onChange("gemini")}
      >
        Gemini
      </button>
    </div>
  );
}

function StatusChips({
  health,
  voice,
  switching,
  onProvider,
}: {
  health: Health | null;
  voice: VoiceState;
  switching: boolean;
  onProvider: (p: "spark" | "gemini") => void;
}) {
  if (!health)
    return (
      <span className="chip checking">
        <span className="spinner" aria-hidden />
        Checking setup…
      </span>
    );
  const isGemini = health.provider === "gemini";
  const missing = Object.values(health.spark.models).filter((m) => !m.present);
  const sparkOk = health.spark.reachable && !missing.length;
  const geminiOk = health.gemini.configured && health.gemini.reachable;
  const modelOk = isGemini ? geminiOk : sparkOk;
  const modelTitle = isGemini
    ? health.gemini.reachable
      ? Object.entries(health.gemini.models).map(([role, m]) => `${role}: ${m.name}`).join("\n")
      : health.gemini.error
    : health.spark.reachable
      ? Object.entries(health.spark.models).map(([role, m]) => `${role}: ${m.name}${m.present ? "" : " (missing)"}`).join("\n")
      : health.spark.error;
  const modelLabel = isGemini
    ? geminiOk
      ? `Models · Gemini`
      : health.gemini.configured
        ? "Gemini unreachable"
        : "Gemini · no API key"
    : health.spark.reachable
      ? missing.length
        ? `Spark · ${missing.length} model missing`
        : "Models · on the Spark"
      : "Spark unreachable";

  const voiceState = voice.mode === "gradium" ? "ok" : voice.mode === "text" ? "off" : "warn";
  // the icon's dot also says when the browser refused the microphone (the guide says why)
  const voiceDot = voice.error && voice.mode !== "text" ? "bad" : voiceState;
  const voiceLabel = voice.mode === "gradium" ? "Voice · Gradium realtime" : voice.mode === "browser" ? "Voice · browser fallback" : "Voice · off";
  const webLabel = health.tavily.mode === "key" ? "Web · Tavily" : "Web · Tavily keyless";
  const scanLabel = health.brand_import?.enabled ? (health.brand_import.mode === "mock" ? "Brand scan · recorded only" : health.brand_import.key ? "Brand scan · Firecrawl" : "Brand scan · no key") : "";
  const socialLabel = health.social ? (health.social.mode === "live" && health.social.key ? "Social · Apify" : health.social.key ? "Social · recorded only" : "Social · no key") : "";
  const webState = health.tavily.mode === "key" ? "ok" : "warn";
  const scanState = health.brand_import?.enabled ? (health.brand_import.mode === "live" && health.brand_import.key ? "ok" : "warn") : null;
  const socialState = health.social ? (health.social.mode === "live" && health.social.key ? "ok" : "warn") : null;
  return (
    <>
      <span className={`chip ${modelOk ? "ok" : "bad"}`} title={modelTitle}>
        <i />
        {modelLabel}
      </span>
      {/* only shown when it is down: without the session store no onboarding can start or be saved */}
      {health.clickhouse && !health.clickhouse.reachable && (
        <span className="chip bad" title={`Sessions are kept in ClickHouse, which does not answer at ${health.clickhouse.url}. Start it with: docker compose up -d clickhouse (in the repo root).`}>
          <i />
          Session store · ClickHouse down
        </span>
      )}
      {/* the rest of the setup: one quiet button with a status dot per service, the details in a popover */}
      <button type="button" className="chip setup-more" popoverTarget="setup-popover" aria-label="Setup: model provider, voice, web research and sources">
        {/* one small icon per service, its state as a dot on it: the names are in the popover */}
        {(
          [
            [voiceDot, Mic, voiceDot === "bad" ? voice.error : voiceLabel],
            [webState, Globe, webLabel],
            [scanState, FileSearch, scanLabel],
            [socialState, AtSign, socialLabel],
          ] as const
        ).map(([st, Icon, label], i) =>
          st ? (
            <span key={i} className={`svc ${st}`} title={label ?? undefined}>
              <Icon size={14} stroke={1.1} />
            </span>
          ) : null,
        )}
        <ChevronDown size={12} />
      </button>
      <div id="setup-popover" popover="auto" className="setup-pop" role="dialog" aria-label="Setup">
      <ProviderToggle provider={health.provider} disabled={switching} onChange={onProvider} />
      <span className={`chip ${voiceState}`} title={health.gradium.configured ? "Gradium realtime speech in and out" : "No GRADIUM_API_KEY in .env.local"}>
        <i />
        {voice.mode === "gradium" ? "Voice · Gradium realtime" : voice.mode === "browser" ? "Voice · browser fallback" : "Voice · off"}
      </span>
      <span className={`chip ${health.tavily.mode === "key" ? "ok" : "warn"}`} title={health.tavily.mode === "key" ? "Tavily API key set" : "No TAVILY_API_KEY: keyless mode with a small daily cap"}>
        <i />
        {health.tavily.mode === "key" ? "Web · Tavily" : "Web · Tavily keyless"}
      </span>
      {/* experiment (FEATURE_BRAND_IMPORT): Firecrawl's brand scan of the company's site, as one more source */}
      {health.brand_import?.enabled && (
        <span
          className={`chip ${health.brand_import.mode === "live" && health.brand_import.key ? "ok" : "warn"}`}
          title={
            health.brand_import.mode === "mock"
              ? "FIRECRAWL_MOCK is on: only answers recorded in fixtures/branding are used, no credits"
              : health.brand_import.key
                ? "Your company's website is also read by Firecrawl's brand scan (about 1 credit, kept for 7 days)"
                : "No FIRECRAWL_API_KEY in .env.local: the brand scan is skipped"
          }
        >
          <i />
          {health.brand_import.mode === "mock" ? "Brand scan · recorded only" : health.brand_import.key ? "Brand scan · Firecrawl" : "Brand scan · no key"}
        </span>
      )}
      {/* a company's Instagram profile as one more source in card 2, read through Apify */}
      {health.social && (
        <span
          className={`chip ${health.social.mode === "live" && health.social.key ? "ok" : "warn"}`}
          title={
            health.social.mode === "live" && health.social.key
              ? "Apify key set: an Instagram profile you add in card 2 is read through Apify (about $0.003 per profile, kept for 7 days)"
              : health.social.key
                ? "APIFY_MOCK is on: only profiles recorded in fixtures/instagram are read, at no cost"
                : "No APIFY_API_KEY in .env.local: Instagram profiles cannot be read, except the recorded specimen"
          }
        >
          <i />
          {health.social.mode === "live" && health.social.key ? "Social · Apify" : health.social.key ? "Social · recorded only" : "Social · no key"}
        </span>
      )}
      </div>
    </>
  );
}

function Welcome(props: {
  health: Health | null;
  voiceOn: boolean;
  setVoiceOn: (v: boolean) => void;
  onStart: () => void;
  busy: boolean;
  error: string | null;
  switching: boolean;
  onProvider: (p: "spark" | "gemini") => void;
}) {
  const h = props.health;
  const isGemini = h?.provider === "gemini";
  const modelReady = h ? (isGemini ? h.gemini.configured && h.gemini.reachable : h.spark.reachable) : false;
  return (
    <section className="welcome">
      <HeroWash />
      <WelcomeArt />
      <p className="eyebrow">Brand onboarding</p>
      <h1>
        Get your <span className="nw">brand in.</span>{" "}
        <em>
          <span className="nw">By talking,</span> <span className="nw">not by filling in forms.</span>
        </em>
      </h1>
      <p className="lede">
        Tell the guide your company name. It looks you up, works out which documents a company like yours needs, measures the files you drop in, and asks
        only where they disagree. You leave with one brand file every agent can read.
      </p>
      <div className="start-row">
        <button className={`primary big ${props.busy ? "busy" : ""}`} onClick={props.onStart} disabled={props.busy || !h}>
          {/* busy: the spinner leads, the arrow goes; the button keeps its width */}
          {props.busy && <span className="spinner" aria-hidden />}
          {props.busy ? "Starting…" : "Start onboarding"}
          {!props.busy && <ArrowRight size={16} />}
        </button>
        <label className="switch">
          <input type="checkbox" checked={props.voiceOn} onChange={(e) => props.setVoiceOn(e.target.checked)} />
          <span>Talk with the guide (voice and microphone)</span>
        </label>
      </div>
      {props.error && <div className="alert">{props.error}</div>}
      {h?.clickhouse && !h.clickhouse.reachable && (
        <p className="note warn store-down" role="status">
          <b>The session store does not answer.</b> Sessions are kept in ClickHouse at {h.clickhouse.url}, and without it Start fails. Run{" "}
          <code>docker compose up -d clickhouse</code> in the repo root, then reload this page.
        </p>
      )}
      {h && (
        <ul className="setup">
          <li className={modelReady ? "ok" : "bad"}>
            <b>Models</b>
            <div className="setup-models">
              <ProviderToggle provider={h.provider} disabled={props.switching} onChange={props.onProvider} />
              {isGemini ? (
                h.gemini.configured && h.gemini.reachable ? (
                  <span>
                    Google Gemini API ({Object.entries(h.gemini.models).map(([role, m]) => `${role}: ${m.name}`).join(", ")}).
                  </span>
                ) : (
                  <span>
                    {h.gemini.error || "Gemini API is not configured."} Add <code>GEMINI_API_KEY</code> to <code>onboarding/.env.local</code> (or <code>.env</code>) and restart.
                  </span>
                )
              ) : h.spark.reachable ? (
                <span>
                  Ollama {h.spark.version} on the Spark ({h.spark.url}):{" "}
                  {Object.values(h.spark.models).map((m) => `${m.name}${m.present ? "" : " (not pulled)"}`).join(", ")}.
                </span>
              ) : (
                <span>The Spark does not answer at {h.spark.url}. Check Tailscale and <code>SPARK_OLLAMA_URL</code> in <code>.env.local</code>, or switch to Gemini.</span>
              )}
            </div>
          </li>
          <li className={h.gradium.configured ? "ok" : "warn"}>
            <b>Voice</b>
            {h.gradium.configured ? (
              <span>Gradium realtime speech-to-text and text-to-speech.</span>
            ) : (
              <span>No Gradium key yet, so the guide uses the browser&rsquo;s own voice and you can type. Add <code>GRADIUM_API_KEY</code> to <code>onboarding/.env.local</code> and restart.</span>
            )}
          </li>
          <li className={h.tavily.mode === "key" ? "ok" : "warn"}>
            <b>Web research</b>
            {h.tavily.mode === "key" ? (
              <span>Tavily search with your API key.</span>
            ) : (
              <span>No Tavily key: keyless mode, which has a small daily cap per network. Add <code>TAVILY_API_KEY</code> to <code>onboarding/.env.local</code>.</span>
            )}
          </li>
          {h.social && (
            <li className={h.social.mode === "live" && h.social.key ? "ok" : "warn"}>
              <b>Social media</b>
              {h.social.mode === "live" && h.social.key ? (
                <span>Instagram profiles are read through Apify with your key: the bio, the latest posts and their pictures. About $0.003 per profile, kept for 7 days.</span>
              ) : h.social.key ? (
                <span>
                  <code>APIFY_MOCK</code> is on: only Instagram profiles recorded in <code>fixtures/instagram</code> are read. Set <code>APIFY_MOCK=false</code> in <code>onboarding/.env.local</code> to read
                  real ones.
                </span>
              ) : (
                <span>
                  No Apify key yet, so Instagram profiles cannot be read{h.social.recorded.length ? ` (only the recorded specimen @${h.social.recorded[0]})` : ""}. Add <code>APIFY_API_KEY</code> to{" "}
                  <code>onboarding/.env.local</code> and restart.
                </span>
              )}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
