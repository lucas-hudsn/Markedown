"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AdvisorCard as AlignmentAdvisorCard } from "@/components/advisor-card";
import { CompanyCard, DecisionCards, DesignSystemsCard, GuideRulesCard, PlanCard, ResultCard, UploadCard } from "@/components/cards";
import { IdentityDepthCard } from "@/components/identity-depth-card";
import { ProofCard } from "@/components/proof";
import { AdvisorCard } from "@/components/advisor";
import { GuidePanel, Inspector } from "@/components/guide";
import { ArrowRight, Check, RotateCcw } from "@/components/icons";
import { HeroWash, WelcomeArt } from "@/components/illustrations";
import type { ReadReport, SourceToRead } from "@/components/source-list";
import { VoiceEngine, type VoiceState } from "@/lib/client/voice";
import { hasUnsafeUrlScheme, normalizeQuickStartInput, QUICKSTART_PRESETS, type QuickStartPreset } from "@/lib/quickstart";
import type { EngineResult, Health, Session, Step } from "@/lib/types";
import type { RuleAction } from "@/lib/rule-decisions";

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
  const [quickStartName, setQuickStartName] = useState("");
  const [quickStartWebsite, setQuickStartWebsite] = useState("");
  const [pendingLookup, setPendingLookup] = useState<{
    sessionId: string;
    companyName: string;
    website?: string;
  } | null>(null);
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
      const storedId = localStorage.getItem(STORE_KEY);
      if (storedId !== null && !storedId.trim()) {
        localStorage.removeItem(STORE_KEY);
      } else {
        id = storedId?.trim() || null;
      }
      if (localStorage.getItem(VOICE_KEY) === "off") setVoiceOn(false);
    } catch {}
    if (id)
      fetch(`/api/session?id=${encodeURIComponent(id)}`)
        .then(async (r) => {
          if (r.ok) {
            const d = (await r.json()) as EngineResult;
            setSession(d.session);
          } else if (r.status === 404) {
            // The session is really gone: forget the stale id.
            try {
              localStorage.removeItem(STORE_KEY);
            } catch {}
          } else {
            // Store down (503) or another failure: keep the id so a retry can pick the work up.
            const d = (await r.json().catch(() => null)) as { error?: string } | null;
            setError(d?.error ?? "Something went wrong. Try again.");
          }
        })
        .catch(() => setError("The onboarding server did not answer."));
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
        if (!res.ok) throw new Error(data?.error ?? "Something went wrong. Try again.");
        if (!data?.session) throw new Error("The onboarding server sent an answer I could not read. Try that again.");
        const result = data as EngineResult;
        onResult?.(result);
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
  const beginVoice = async (wantVoice = true) => {
    changeVoice(wantVoice);
    if (health) {
      engine.configure({
        gradium: health.gradium.configured,
        language: health.gradium.language,
        voiceId: health.gradium.voice_id,
        enabled: wantVoice,
      });
    }
    if (wantVoice) {
      await engine.unlock();
      if (engine.state.mode !== "text" && !engine.state.micOn) await engine.toggleMic();
    } else {
      engine.stopSpeaking();
      engine.stopMic();
    }
    await run("Starting", () => fetch("/api/session", { method: "POST" }));
  };
  const beginWithText = async (name: string, website?: string) => {
    const normalized = normalizeQuickStartInput(name, website);
    if (normalized.error) {
      setError(normalized.error);
      return;
    }
    const { companyName: cleanName, website: cleanWebsite } = normalized;
    setQuickStartName(cleanName);
    setQuickStartWebsite(cleanWebsite ?? "");
    setPendingLookup(null);
    changeVoice(false);
    if (health) {
      engine.configure({
        gradium: health.gradium.configured,
        language: health.gradium.language,
        voiceId: health.gradium.voice_id,
        enabled: false,
      });
    }
    engine.stopSpeaking();
    engine.stopMic();
    let created: Session | null = null;
    const started = await run(
      `Starting session for ${cleanName}`,
      () => fetch("/api/session", { method: "POST" }),
      (result) => {
        created = result.session;
      },
    );
    if (!started || !created) return;
    const sessionId = (created as Session).id;
    const m = health?.provider === "gemini" ? health.gemini.models : health?.spark.models;
    const where = health?.provider === "gemini" ? "on Gemini" : "on the Spark";
    const lookupOk = await run(
      `Looking up ${cleanName} · Tavily, then ${m?.reason.name ?? "the model"} ${where}`,
      post("/api/company", { sessionId, name: cleanName, website: cleanWebsite }),
    );
    if (lookupOk) {
      setPendingLookup(null);
    } else {
      setPendingLookup({ sessionId, companyName: cleanName, website: cleanWebsite });
    }
  };
  const retryCompanyLookup = async () => {
    if (!pendingLookup || busy) return;
    const { sessionId, companyName: cleanName, website: cleanWebsite } = pendingLookup;
    const m = health?.provider === "gemini" ? health.gemini.models : health?.spark.models;
    const where = health?.provider === "gemini" ? "on Gemini" : "on the Spark";
    const lookupOk = await run(
      `Looking up ${cleanName} · Tavily, then ${m?.reason.name ?? "the model"} ${where}`,
      post("/api/company", { sessionId, name: cleanName, website: cleanWebsite }),
    );
    if (lookupOk) {
      setPendingLookup(null);
    }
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
    if (session?.company) {
      setQuickStartName("");
      setQuickStartWebsite("");
    }
    setPendingLookup(null);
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
    company: async (name: string, website?: string, description?: string) => {
      if (!session) return false;
      const normalized = normalizeQuickStartInput(name, website);
      if (normalized.error) {
        setError(normalized.error);
        return false;
      }
      const ok = await run(
        `Looking up ${normalized.companyName} · Tavily, then ${activeModels?.reason.name ?? "the model"} ${providerPlace}`,
        post("/api/company", {
          sessionId: session.id,
          name: normalized.companyName,
          website: normalized.website,
          description,
        }),
      );
      if (ok) {
        setPendingLookup(null);
      } else if (!session.company) {
        setPendingLookup({
          sessionId: session.id,
          companyName: normalized.companyName,
          website: normalized.website,
        });
      }
      return ok;
    },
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
    choose: (questionId: string, choice: "A" | "B" | "both" | "neither" | "each" | "ask") =>
      session && run("Noting your decision", post("/api/answer", { sessionId: session.id, questionId, choice })),
    // the brand advisor: start, "Not now", or a pick among the three directions. No model, so no waiting label.
    advisor: (action: "start" | "decline" | "answer", choice?: "A" | "B" | "C") =>
      session && run(null, post("/api/advisor", { sessionId: session.id, action, choice })),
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
  // a reached tab jumps to its card; the last card that exists stands in for a step whose card is not drawn yet
  const goToStep = (id: VisualStep) => {
    const order = STEPS.slice(0, STEPS.findIndex((s) => s.id === id) + 1).reverse();
    const el = order.map((s) => document.getElementById(`step-${s.id}`)).find(Boolean);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const canRetryLookup = Boolean(
    pendingLookup && session && pendingLookup.sessionId === session.id && !session.company,
  );

  return (
    <div className={`shell${isEmbedded ? " is-embedded" : ""}`}>
      {(!isEmbedded || session) && (
        <header className={isEmbedded ? "top top-embedded" : "top"}>
          {!isEmbedded && (
            <div className="brand">
              {/* the Markedown mark: the same paths as platform/src/components/Logo.tsx */}
              <svg className="logo-mark" viewBox="3.5 5 17 14" width={(18 * 17) / 14} height={18} aria-hidden focusable={false}>
                <g fill="currentColor" stroke="currentColor" strokeWidth={1} strokeLinejoin="round">
                  <path d="M4 5.5h2.4v13H4z" />
                  <path d="M9.1 5.5 12 10.3l2.9-4.8v5L12 15.5l-2.9-5z" />
                  <path d="M17.6 5.5H20v13h-2.4z" />
                </g>
              </svg>
              <span className="wordmark">Markedown</span>
              <span className="tag">Onboarding</span>
            </div>
          )}
          <div className="chips">
            {!isEmbedded && <StatusChips health={health} voice={voice} switching={switchingProvider} onProvider={changeProvider} />}
            {session && (
              <>
                {!isEmbedded && <span className="vsep" aria-hidden />}
                <button type="button" className="link restart-btn" onClick={restart}>
                  <RotateCcw size={14} />
                  Start over
                </button>
              </>
            )}
          </div>
        </header>
      )}

      {!session ? (
        <Welcome
          health={health}
          voiceOn={voiceOn}
          setVoiceOn={changeVoice}
          companyName={quickStartName}
          companyWebsite={quickStartWebsite}
          onChangeName={setQuickStartName}
          onChangeWebsite={setQuickStartWebsite}
          onClearError={() => setError(null)}
          onStartVoice={beginVoice}
          onStartText={beginWithText}
          busy={!!busy}
          busyLabel={busy}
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
                      <Check size={10} stroke={1.25} />
                    </i>
                  )}
                  <span className="sr-only">{i + 1}</span>
                  {i <= stepIndex ? (
                    <button type="button" className="step-link" aria-current={i === stepIndex ? "step" : undefined} onClick={() => goToStep(s.id)}>
                      {s.label}
                    </button>
                  ) : (
                    s.label
                  )}
                </li>
              ))}
            </ol>
            {error && (
              <div className={canRetryLookup ? "alert alert-with-action" : "alert"} role="alert">
                <div className="alert-body">
                  <span>{error}</span>
                  {canRetryLookup && pendingLookup && (
                    <span className="alert-meta">
                      Saved input: <strong>{pendingLookup.companyName}</strong>
                      {pendingLookup.website ? ` (${pendingLookup.website})` : ""}
                    </span>
                  )}
                </div>
                {canRetryLookup && (
                  <button
                    type="button"
                    className="alert-retry"
                    disabled={!!busy}
                    onClick={retryCompanyLookup}
                  >
                    {busy ? "Retrying …" : "Retry lookup"}
                  </button>
                )}
              </div>
            )}
            <div id="step-company" className="step-anchor" />
            <CompanyCard session={session} busy={!!busy} sets={health?.examples ?? []} onSubmit={actions.company} />
            {session.company && session.step !== "company" && <div id="step-upload" className="step-anchor" />}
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
              <div id="step-plan" className="step-anchor" />
            )}
            {session.company && session.step !== "company" && session.step !== "upload" && (
              <PlanCard session={session} busy={!!busy} onToggle={actions.togglePlan} onAdd={actions.addPlan} onConfirm={actions.confirmPlan} />
            )}
            {session.plan_confirmed && <div id="step-decide" className="step-anchor" />}
            {session.plan_confirmed && session.questions.length > 0 && <DecisionCards session={session} busy={!!busy} onChoose={actions.choose} />}
            {session.plan_confirmed && <GuideRulesCard session={session} busy={!!busy} onDecide={actions.rules} />}
            {/* The cards are numbered in the order they stand here: 6 design systems, 7 the proof slide, 8 the brand file.
                With nothing measured the brand file is still shown at the end: it says what is missing. The design
                systems and the proof slide need at least one measured value and stay away until there is one. */}
            {session.plan_confirmed && session.tokens.length > 0 && <DesignSystemsCard session={session} busy={!!busy} path={health?.design_systems_path} onChoose={actions.chooseDesign} />}
            {session.plan_confirmed && session.tokens.length > 0 && <ProofCard session={session} busy={!!busy} onConfirm={actions.looksRight} />}
            {session.advisor && session.step === "done" && (
              <AdvisorCard session={session} busy={!!busy} onStart={() => actions.advisor("start")} onDecline={() => actions.advisor("decline")} onPick={(k) => actions.advisor("answer", k)} />
            )}
            {session.plan_confirmed && <div id="step-enrich" className="step-anchor" />}
            {session.plan_confirmed && (
              <IdentityDepthCard
                session={session}
                busy={!!busy}
                onUpdate={handleSessionUpdate}
              />
            )}
            {session.company && (session.tokens.length > 0 || session.plan_confirmed) && (
              <AlignmentAdvisorCard
                session={session}
                busy={!!busy}
                onSessionChange={handleSessionUpdate}
              />
            )}
            {session.plan_confirmed && (session.tokens.length > 0 || session.step === "done") && <div id="step-done" className="step-anchor" />}
            {session.plan_confirmed && (session.tokens.length > 0 || session.step === "done") && <ResultCard session={session} masterBrandPath={health?.master_brand_path} />}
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
  if (!health)
    return (
      <span className="chip checking">
        <span className="spinner" aria-hidden />
        Checking setup …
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
    </>
  );
}
function Welcome(props: {
  health: Health | null;
  voiceOn: boolean;
  setVoiceOn: (v: boolean) => void;
  companyName: string;
  companyWebsite: string;
  onChangeName: (v: string) => void;
  onChangeWebsite: (v: string) => void;
  onClearError: () => void;
  onStartVoice: (wantVoice: boolean) => void;
  onStartText: (name: string, website?: string) => void;
  busy: boolean;
  busyLabel: string | null;
  error: string | null;
  switching: boolean;
  onProvider: (p: "spark" | "gemini") => void;
}) {
  const h = props.health;
  const isGemini = h?.provider === "gemini";
  const modelReady = h ? (isGemini ? h.gemini.configured && h.gemini.reachable : h.spark.reachable) : false;
  const [explicitMute, setExplicitMute] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const presets = useMemo<QuickStartPreset[]>(() => {
    const merged: QuickStartPreset[] = [...QUICKSTART_PRESETS];
    const seen = new Set(merged.map((p) => p.companyName.toLowerCase()));
    for (const s of h?.examples ?? []) {
      if (!s.company?.name) continue;
      const key = s.company.name.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push({
        id: `example-${s.id}`,
        label: s.company.name,
        companyName: s.company.name,
        website: s.company.website,
      });
    }
    return merged;
  }, [h?.examples]);

  const liveUnsafeError =
    hasUnsafeUrlScheme(props.companyName) || hasUnsafeUrlScheme(props.companyWebsite)
      ? normalizeQuickStartInput(props.companyName, props.companyWebsite).error
      : null;
  const inlineError = validationError ?? liveUnsafeError;
  const hasInput = Boolean(props.companyName.trim() || props.companyWebsite.trim());

  return (
    <section className="welcome">
      <HeroWash />
      <WelcomeArt />
      <p className="eyebrow">Brand onboarding</p>
      <h1>
        Get your <span className="nw">brand in.</span>{" "}
        <em>
          <span className="nw">By link, file, or voice</span> — <span className="nw">zero forms.</span>
        </em>
      </h1>
      <p className="lede">
        Start with your company name and website URL, or talk live with the voice guide. Markedown researches your sector, measures your files and
        pages, asks only where they disagree, and leaves you with one brand file every agent can read.
      </p>

      <div className="welcome-paths">
        <div className="welcome-path welcome-path-text">
          <div className="welcome-path-head">
            <span className="welcome-pill accent">No mic needed</span>
            <h2>Text &amp; Website Link</h2>
            <p>Jump straight in with a company name or website URL — voice stays off unless you turn it on later.</p>
          </div>
          <form
            className="welcome-form"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (props.busy || !h) return;
              const normalized = normalizeQuickStartInput(props.companyName, props.companyWebsite);
              if (normalized.error) {
                setValidationError(normalized.error);
                return;
              }
              setValidationError(null);
              props.onClearError();
              props.onStartText(normalized.companyName, normalized.website);
            }}
          >
            <input
              type="text"
              placeholder="Company name or website URL (e.g. https://telli.com)"
              value={props.companyName}
              onChange={(e) => {
                props.onChangeName(e.target.value);
                setValidationError(null);
              }}
              aria-label="Company name or website URL"
              aria-invalid={Boolean(inlineError)}
              aria-describedby={inlineError ? "welcome-validation-error" : undefined}
              disabled={props.busy}
            />
            <input
              type="text"
              inputMode="url"
              placeholder="Website URL (optional, e.g. https://acme.com)"
              value={props.companyWebsite}
              onChange={(e) => {
                props.onChangeWebsite(e.target.value);
                setValidationError(null);
              }}
              aria-label="Website URL (optional)"
              aria-invalid={Boolean(inlineError)}
              aria-describedby={inlineError ? "welcome-validation-error" : undefined}
              disabled={props.busy}
            />
            {inlineError && (
              <p id="welcome-validation-error" className="welcome-validation" role="alert">
                {inlineError}
              </p>
            )}
            <button type="submit" className={`primary big welcome-submit ${props.busy ? "busy" : ""}`} disabled={props.busy || !h || !hasInput}>
              {props.busy && <span className="spinner" aria-hidden />}
              {props.busy ? (props.busyLabel || "Starting …") : "Start with Text & URL"}
              {!props.busy && <ArrowRight size={16} />}
            </button>
          </form>
          <div className="welcome-presets" role="group" aria-label="Example companies">
            <span className="welcome-presets-label">Try example:</span>
            <div className="welcome-preset-chips">
              {presets.map((preset) => {
                const active =
                  props.companyName.trim().toLowerCase() === preset.companyName.toLowerCase() &&
                  props.companyWebsite.trim().toLowerCase() === (preset.website ?? "").toLowerCase();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`welcome-preset-chip${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    disabled={props.busy}
                    onClick={() => {
                      props.onChangeName(preset.companyName);
                      props.onChangeWebsite(preset.website ?? "");
                      setValidationError(null);
                      props.onClearError();
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="welcome-path welcome-path-voice">
          <div className="welcome-path-head">
            <span className="welcome-pill sage">Spoken conversation</span>
            <h2>Voice-Guided Onboarding</h2>
            <p>Talk with the guide out loud — it asks what matters, opens your mic, and walks through every decision with you.</p>
          </div>
          <div className="welcome-voice-actions">
            <button
              type="button"
              className={`big welcome-voice-btn ${props.busy ? "busy" : ""}`}
              onClick={() => props.onStartVoice(!explicitMute)}
              disabled={props.busy || !h}
            >
              {props.busy && <span className="spinner" aria-hidden />}
              {props.busy ? "Starting …" : "Start with Voice Guide"}
              {!props.busy && <ArrowRight size={16} />}
            </button>
            <label className="switch">
              <input
                type="checkbox"
                checked={props.voiceOn}
                onChange={(e) => {
                  setExplicitMute(!e.target.checked);
                  props.setVoiceOn(e.target.checked);
                }}
              />
              <span>Talk with the guide (voice and microphone)</span>
            </label>
          </div>
        </div>
      </div>

      <p className="welcome-step2-note">
        <b>In Step 2 (“Your files and pages”):</b> paste <b>website links</b>, <b>brand guidelines URLs</b>, or <b>Instagram @handles</b>, drop{" "}
        <b>PDF, PPTX, or DOCX</b> files — or click <b>Continue without files</b>.
      </p>

      {props.error && (
        <div className="alert" role="alert">
          {props.error}
        </div>
      )}
      {h && (
        <details className="devs">
          <summary>Model &amp; connection settings</summary>
          <ul className="setup">
            <li className={modelReady ? "ok" : "bad"}>
              <b>Models</b>
              <div className="setup-models">
                <ProviderToggle provider={h.provider} disabled={props.switching} onChange={props.onProvider} />
                {isGemini ? (
                  h.gemini.configured && h.gemini.reachable ? (
                    <span>
                      Google Gemini API — {Object.entries(h.gemini.models).map(([role, m]) => `${role}: ${m.name}`).join(", ")}.
                    </span>
                  ) : (
                    <span>
                      {h.gemini.error || "Gemini API is not configured."} Add <code>GEMINI_API_KEY</code> to <code>onboarding/.env.local</code> (or <code>.env</code>) and restart, or switch to Local (Spark).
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
        </details>
      )}
    </section>
  );
}
