"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AdvisorCard } from "@/components/advisor-card";
import { CompanyCard, DecisionCards, DesignSystemsCard, GuideRulesCard, PlanCard, ResultCard, UploadCard } from "@/components/cards";
import { IdentityDepthCard } from "@/components/identity-depth-card";
import { ProofCard } from "@/components/proof";
import { GuidePanel, Inspector } from "@/components/guide";
import { VoiceEngine, type VoiceState } from "@/lib/client/voice";
import type { EngineResult, Health, Session, Step } from "@/lib/types";

type VisualStep = Step | "enrich";
const STEPS: { id: VisualStep; label: string }[] = [
  { id: "company", label: "Company" },
  { id: "upload", label: "Files" },
  { id: "plan", label: "Documents" },
  { id: "decide", label: "Decisions" },
  { id: "enrich", label: "Identity & Depth" },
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
  const [isEmbedded, setIsEmbedded] = useState(false);
  const engine = useMemo(() => new VoiceEngine(), []);
  const [voice, setVoice] = useState<VoiceState>(engine.state);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  useEffect(() => engine.subscribe(setVoice), [engine]);
  useEffect(() => () => engine.stopMic(), [engine]);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      setIsEmbedded(params.get("embed") === "1" || window.self !== window.top);
    } catch {
      // Cross-origin frame access throws SecurityError when embedded in an iframe.
      setIsEmbedded(true);
    }
  }, []);

  const notifyParentFrame = useCallback((nextSession: Session, source: string) => {
    try {
      if (typeof window !== "undefined" && window.parent && window.parent !== window) {
        window.parent.postMessage(
          {
            type: "markedown:onboarding-updated",
            sessionId: nextSession.id,
            brandName: nextSession.company?.name,
            step: nextSession.step,
            ruleSetVersion: nextSession.rule_set_version,
            updatedAt: nextSession.updated_at,
            source,
          },
          "*",
        );
      }
    } catch {}
  }, []);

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
    async (label: string | null, request: () => Promise<Response>): Promise<boolean> => {
      engine.stopSpeaking();
      if (label) {
        setBusy(label);
        engine.setMuted(true);
      }
      setError(null);
      try {
        const res = await request();
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? res.statusText);
        const result = data as EngineResult;
        setSession(result.session);
        notifyParentFrame(result.session, result.session.step === "done" ? "onboarding-complete" : "onboarding-step");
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
    [engine, notifyParentFrame],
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
    url: (url: string) =>
      session &&
      run(
        `Reading ${url.replace(/^https?:\/\//, "").slice(0, 40)} · headless Chrome, then ${activeModels?.vision.name ?? "the vision model"} ${providerPlace}`,
        post("/api/upload", { sessionId: session.id, url }),
      ),
    urls: (urls: string[]) =>
      session && run(`Reading ${urls.length} ${urls.length === 1 ? "page" : "pages"} · headless Chrome, then the vision model ${providerPlace}`, post("/api/upload", { sessionId: session.id, urls })),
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
        if (!ok) return;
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
    rules: (ids: string[] | "all", action: "confirm" | "drop") =>
      session && run(action === "confirm" ? "Confirming" : "Dropping", post("/api/rule", { sessionId: session.id, ids, action })),
    looksRight: () => session && run("Confirming what is shown", post("/api/confirm", { sessionId: session.id })),
    choose: (questionId: string, choice: "A" | "B" | "both" | "neither" | "ask") =>
      session && run("Noting your decision", post("/api/answer", { sessionId: session.id, questionId, choice })),
  };

  const handleSessionUpdate = useCallback(
    (nextSession: Session, sayLines?: string[]) => {
      setSession(nextSession);
      notifyParentFrame(nextSession, "onboarding-save");
      if (sayLines?.length) void engine.speak(sayLines);
    },
    [engine, notifyParentFrame],
  );

  const enrichmentConfirmed = Boolean(
    session?.enrichment?.provenance &&
      Object.values(session.enrichment.provenance).some((p) => p === "confirmed"),
  );
  const visualStep: VisualStep | null = session
    ? session.step === "done" && !enrichmentConfirmed
      ? "enrich"
      : session.step
    : null;
  const stepIndex = visualStep ? STEPS.findIndex((s) => s.id === visualStep) : -1;

  return (
    <div className={`shell${isEmbedded ? " is-embedded" : ""}`}>
      <header className={isEmbedded ? "top top-embedded" : "top"}>
        {!isEmbedded && (
          <div className="brand">
            <span className="logo" aria-hidden>
              m
            </span>
            <span className="wordmark">Markedown</span>
            <span className="tag">Onboarding</span>
          </div>
        )}
        <div className="chips">
          <div className="chips-group">
            <StatusChips health={health} voice={voice} switching={switchingProvider} onProvider={changeProvider} />
          </div>
          {session && (
            <button type="button" className="link restart-btn" onClick={restart}>
              Start over
            </button>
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
                  <span>{i < stepIndex ? "✓" : i + 1}</span>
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
                onUrl={actions.url}
                onUrls={actions.urls}
                onExample={actions.example}
                onSet={actions.exampleSet}
                onSetPages={actions.examplePages}
              />
            )}
            {session.company && session.files.length > 0 && session.step !== "upload" && (
              <PlanCard session={session} busy={!!busy} onToggle={actions.togglePlan} onAdd={actions.addPlan} onConfirm={actions.confirmPlan} />
            )}
            {session.plan_confirmed && session.questions.length > 0 && <DecisionCards session={session} busy={!!busy} onChoose={actions.choose} />}
            {session.plan_confirmed && session.rules.some((r) => r.check_spec.type === "guide_statement") && <GuideRulesCard session={session} busy={!!busy} onDecide={actions.rules} />}
            {session.plan_confirmed && (
              <IdentityDepthCard
                session={session}
                busy={!!busy}
                onUpdate={handleSessionUpdate}
              />
            )}
            {session.company && (session.tokens.length > 0 || session.plan_confirmed) && (
              <AdvisorCard
                session={session}
                busy={!!busy}
                onSessionChange={handleSessionUpdate}
              />
            )}
            {session.plan_confirmed && session.tokens.length > 0 && <ProofCard session={session} busy={!!busy} onConfirm={actions.looksRight} />}
            {session.plan_confirmed && session.tokens.length > 0 && <ResultCard session={session} masterBrandPath={health?.master_brand_path} />}
            {session.plan_confirmed && session.tokens.length > 0 && <DesignSystemsCard session={session} path={health?.design_systems_path} />}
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
        aria-checked={provider === "gemini"}
        disabled={disabled}
        onClick={() => onChange("gemini")}
      >
        Gemini
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={provider === "spark"}
        disabled={disabled}
        onClick={() => onChange("spark")}
      >
        Local (Spark)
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
  if (!health) return <span className="chip">Checking setup …</span>;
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
      ? `Models · Gemini API`
      : health.gemini.configured
        ? "Gemini unreachable"
        : "Gemini · add API key"
    : health.spark.reachable
      ? missing.length
        ? `Spark · ${missing.length} model missing`
        : "Models · Local Spark"
      : "Spark unreachable";

  return (
    <>
      <ProviderToggle provider={health.provider} disabled={switching} onChange={onProvider} />
      <span className={`chip ${modelOk ? "ok" : "bad"}`} title={modelTitle}>
        <i />
        {modelLabel}
      </span>
      <span className={`chip ${voice.mode === "gradium" ? "ok" : "warn"}`} title={health.gradium.configured ? "Gradium realtime speech in and out" : "No GRADIUM_API_KEY in .env.local"}>
        <i />
        {voice.mode === "gradium" ? "Voice · Gradium realtime" : voice.mode === "browser" ? "Voice · browser fallback" : "Voice · off"}
      </span>
      <span className={`chip ${health.tavily.mode === "key" ? "ok" : "warn"}`} title={health.tavily.mode === "key" ? "Tavily API key set" : "No TAVILY_API_KEY: keyless mode with a small daily cap"}>
        <i />
        {health.tavily.mode === "key" ? "Web · Tavily" : "Web · Tavily keyless"}
      </span>
      {health.clickhouse && (
        <span
          className={`chip ${health.clickhouse.reachable ? "ok" : "warn"}`}
          title={
            health.clickhouse.reachable
              ? `ClickHouse connected (${health.clickhouse.database} at ${health.clickhouse.url})`
              : `ClickHouse offline at ${health.clickhouse.url} (using local file fallback)`
          }
        >
          <i />
          {health.clickhouse.reachable ? "ClickHouse" : "ClickHouse · local"}
        </span>
      )}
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
      <p className="eyebrow">Brand onboarding</p>
      <h1>
        Get your brand in.
        <br />
        <em>By talking, not by filling in forms.</em>
      </h1>
      <p className="lede">
        Tell the guide your company name. It looks you up, works out which documents a company like yours needs, measures the files you drop in, and asks
        only where they disagree. You leave with one brand file every agent can read.
      </p>
      <div className="start-row">
        <button className="primary big" onClick={props.onStart} disabled={props.busy || !h}>
          {props.busy ? "Starting …" : "Start onboarding"}
        </button>
        <label className="switch">
          <input type="checkbox" checked={props.voiceOn} onChange={(e) => props.setVoiceOn(e.target.checked)} />
          <span>Talk with the guide (voice and microphone)</span>
        </label>
      </div>
      {props.error && <div className="alert">{props.error}</div>}
      {h && (
        <ul className="setup">
          <li className={modelReady ? "ok" : "bad"}>
            <b>Models</b>
            <div className="setup-models">
              <ProviderToggle provider={h.provider} disabled={props.switching} onChange={props.onProvider} />
              {isGemini ? (
                h.gemini.configured && h.gemini.reachable ? (
                  <span>
                    Google Gemini API (default) — {Object.entries(h.gemini.models).map(([role, m]) => `${role}: ${m.name}`).join(", ")}.
                  </span>
                ) : (
                  <span>
                    {h.gemini.error || "Google Gemini API is the effortless default."} Add GEMINI_API_KEY to onboarding/.env.local (or root .env) and restart, or switch to Local (Spark).
                  </span>
                )
              ) : h.spark.reachable ? (
                <span>
                  Optional Local Spark — Ollama {h.spark.version} ({h.spark.url}):{" "}
                  {Object.values(h.spark.models).map((m) => `${m.name}${m.present ? "" : " (not pulled)"}`).join(", ")}.
                </span>
              ) : (
                <span>Local Spark does not answer at {h.spark.url}. Switch to Gemini API (recommended) or check SPARK_OLLAMA_URL.</span>
              )}
            </div>
          </li>
          <li className={h.gradium.configured ? "ok" : "warn"}>
            <b>Voice</b>
            {h.gradium.configured ? (
              <span>Gradium realtime speech-to-text and text-to-speech.</span>
            ) : (
              <span>No Gradium key yet, so the guide uses the browser&rsquo;s own voice and you can type. Add GRADIUM_API_KEY to onboarding/.env.local and restart.</span>
            )}
          </li>
          <li className={h.tavily.mode === "key" ? "ok" : "warn"}>
            <b>Web research</b>
            {h.tavily.mode === "key" ? (
              <span>Tavily search with your API key.</span>
            ) : (
              <span>No Tavily key: keyless mode, which has a small daily cap per network. Add TAVILY_API_KEY to onboarding/.env.local.</span>
            )}
          </li>
          {h.clickhouse && (
            <li className={h.clickhouse.reachable ? "ok" : "warn"}>
              <b>Brand store</b>
              {h.clickhouse.reachable ? (
                <span>ClickHouse connected ({h.clickhouse.database} at {h.clickhouse.url}).</span>
              ) : (
                <span>ClickHouse unreachable at {h.clickhouse.url}; saving sessions and exports locally on disk.</span>
              )}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
