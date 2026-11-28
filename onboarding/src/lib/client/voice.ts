// The guide's voice, in the browser.
//
// With a Gradium key on the server:
//   speaking  → Gradium realtime text-to-speech  (wss://api.gradium.ai/api/speech/tts, 48 kHz PCM, streamed)
//   listening → Gradium realtime speech-to-text  (wss://api.gradium.ai/api/speech/asr, 24 kHz PCM in 80 ms frames)
//               The end of a turn comes from Gradium's semantic VAD (`step.vad[].inactivity_prob`).
//   Each socket uses a single-use token from /api/voice/token; the API key never reaches the browser.
//
// Without a key: the browser's own speech synthesis and (where it exists) speech recognition.
// Without either: text only.

export type VoiceMode = "gradium" | "browser" | "text";

export type VoiceState = {
  mode: VoiceMode;
  speaking: boolean;
  micOn: boolean;
  listening: boolean; // mic on and the guide is not talking or thinking
  partial: string; // words heard so far in this turn
  level: number; // microphone level 0..1
  error: string | null;
};

type Listener = (s: VoiceState) => void;

const STT_URL = "wss://api.gradium.ai/api/speech/asr";
const TTS_URL = "wss://api.gradium.ai/api/speech/tts";
const STT_RATES = [8000, 16000, 22050, 24000, 44100, 48000];
/** Index into `step.vad`: 2 is the 2-second horizon. Above the threshold, the speaker is done. */
const VAD_HORIZON = 2;
const VAD_THRESHOLD = 0.5;

/* eslint-disable @typescript-eslint/no-explicit-any */
export class VoiceEngine {
  state: VoiceState = { mode: "text", speaking: false, micOn: false, listening: false, partial: "", level: 0, error: null };
  onUtterance: (text: string) => void = () => {};
  private listeners = new Set<Listener>();
  private gradium = false;
  private language = "en";
  private voiceId = "";
  private muted = false; // guide is thinking: mic stays open but nothing is sent on
  private queue: Promise<void> = Promise.resolve();
  private generation = 0;

  // playback
  private playCtx: AudioContext | null = null;
  private nextTime = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private ttsSocket: WebSocket | null = null;

  // capture
  private stream: MediaStream | null = null;
  private micCtx: AudioContext | null = null;
  private stt: WebSocket | null = null;
  private sttReady = false;
  private pending: string[] = [];
  private flushing = false;
  private flushId = 0;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private recognition: any = null;

  configure(opts: { gradium: boolean; language: string; voiceId: string; enabled: boolean }) {
    this.gradium = opts.gradium;
    this.language = opts.language;
    this.voiceId = opts.voiceId;
    const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;
    this.set({ mode: !opts.enabled ? "text" : opts.gradium ? "gradium" : canSpeak ? "browser" : "text" });
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private set(patch: Partial<VoiceState>) {
    this.state = { ...this.state, ...patch };
    this.state.listening = this.state.micOn && !this.state.speaking && !this.muted;
    this.listeners.forEach((fn) => fn(this.state));
  }

  /** Call from a click: browsers only allow audio after a user gesture. */
  async unlock() {
    if (this.state.mode === "text") return;
    try {
      if (!this.playCtx) this.playCtx = new AudioContext();
      if (this.playCtx.state === "suspended") await this.playCtx.resume();
    } catch {
      /* playback will fall back to text */
    }
  }

  setMuted(muted: boolean) {
    if (this.muted === muted) return;
    this.muted = muted;
    if (!muted) this.resetTurn();
    this.set({});
    this.syncRecognition();
  }

  // ------------------------------------------------------------------ speaking

  speak(lines: string[]): Promise<void> {
    const gen = this.generation;
    for (const line of lines) {
      this.queue = this.queue.then(async () => {
        if (gen !== this.generation || this.state.mode === "text") return;
        this.set({ speaking: true });
        this.syncRecognition();
        try {
          if (this.state.mode === "gradium") await this.gradiumSpeak(line);
          else await this.browserSpeak(line);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn("[voice] speak failed:", msg);
          this.set({ error: `Voice: ${msg}` });
          if (this.state.mode === "gradium") await this.browserSpeak(line).catch(() => {});
        }
      });
    }
    const done = this.queue.then(() => {
      if (gen !== this.generation) return;
      this.set({ speaking: false });
      this.resetTurn();
      this.syncRecognition();
    });
    this.queue = done;
    return done;
  }

  stopSpeaking() {
    this.generation++;
    this.queue = Promise.resolve();
    try {
      this.ttsSocket?.close();
    } catch {}
    this.sources.forEach((s) => {
      try {
        s.stop();
      } catch {}
    });
    this.sources.clear();
    this.nextTime = 0;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    this.set({ speaking: false });
    this.resetTurn();
    this.syncRecognition();
  }

  private async token(): Promise<{ token: string; voice_id: string; language: string }> {
    const res = await fetch("/api/voice/token", { cache: "no-store" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "could not get a Gradium token");
    return data;
  }

  private async gradiumSpeak(text: string): Promise<void> {
    await this.unlock();
    const ctx = this.playCtx;
    if (!ctx) throw new Error("audio is not available");
    const { token, voice_id } = await this.token();
    const url = new URL(TTS_URL);
    url.searchParams.set("token", token);
    const ws = new WebSocket(url);
    this.ttsSocket = ws;
    await new Promise<void>((resolve, reject) => {
      let gotAudio = false;
      let settled = false;
      let carry: number | null = null; // an odd trailing byte between chunks
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        if (err && !gotAudio) return reject(err);
        // resolve when the scheduled audio has finished playing
        const wait = Math.max(0, (this.nextTime - ctx.currentTime) * 1000);
        setTimeout(resolve, wait + 60);
      };
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: "setup", voice_id: voice_id || this.voiceId, model_name: "default", output_format: "pcm" }));
        ws.send(JSON.stringify({ type: "text", text }));
        ws.send(JSON.stringify({ type: "end_of_stream" }));
      };
      ws.onmessage = (ev) => {
        let msg: any;
        try {
          msg = JSON.parse(typeof ev.data === "string" ? ev.data : "");
        } catch {
          return;
        }
        if (msg.type === "audio" && msg.audio) {
          gotAudio = true;
          let bytes = base64ToBytes(msg.audio);
          if (carry !== null) {
            const joined = new Uint8Array(bytes.length + 1);
            joined[0] = carry;
            joined.set(bytes, 1);
            bytes = joined;
            carry = null;
          }
          if (bytes.length % 2) {
            carry = bytes[bytes.length - 1];
            bytes = bytes.subarray(0, bytes.length - 1);
          }
          this.schedulePcm(ctx, bytes, 48000);
        } else if (msg.type === "end_of_stream") {
          finish();
          ws.close();
        } else if (msg.type === "error") {
          finish(new Error(`Gradium: ${msg.message ?? "error"}`));
          ws.close();
        }
      };
      ws.onerror = () => finish(new Error("could not connect to Gradium text-to-speech"));
      ws.onclose = () => finish(gotAudio ? undefined : new Error("Gradium closed the connection before sending audio"));
    });
    if (this.ttsSocket === ws) this.ttsSocket = null;
  }

  private schedulePcm(ctx: AudioContext, bytes: Uint8Array, rate: number) {
    const n = bytes.length >> 1;
    if (!n) return;
    const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
    const buffer = ctx.createBuffer(1, n, rate);
    const out = buffer.getChannelData(0);
    for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true) / 0x8000;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const at = Math.max(ctx.currentTime + 0.04, this.nextTime);
    src.start(at);
    this.nextTime = at + buffer.duration;
    this.sources.add(src);
    src.onended = () => this.sources.delete(src);
  }

  private browserSpeak(text: string): Promise<void> {
    return new Promise((resolve) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) return resolve();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = this.language === "de" ? "de-DE" : "en-GB";
      u.rate = 1.03;
      const voices = window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith(this.language));
      const pick = voices.find((v) => /Samantha|Daniel|Karen|Serena|Anna|Google UK English Female/.test(v.name)) ?? voices[0];
      if (pick) u.voice = pick;
      const guard = setTimeout(resolve, Math.max(4000, text.length * 110));
      u.onend = u.onerror = () => {
        clearTimeout(guard);
        resolve();
      };
      window.speechSynthesis.speak(u);
    });
  }

  // ------------------------------------------------------------------ listening

  async toggleMic(): Promise<void> {
    if (this.state.micOn) return this.stopMic();
    this.set({ error: null });
    try {
      if (this.state.mode === "gradium") await this.startGradiumMic();
      else this.startBrowserMic();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.stopMic();
      this.set({ error: /Permission|NotAllowed/i.test(msg) ? "Microphone access was blocked. You can type instead." : `Microphone: ${msg}` });
    }
  }

  stopMic() {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    try {
      if (this.stt?.readyState === WebSocket.OPEN) this.stt.send(JSON.stringify({ type: "end_of_stream" }));
      this.stt?.close();
    } catch {}
    this.stt = null;
    this.sttReady = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.micCtx?.close().catch(() => {});
    this.micCtx = null;
    try {
      this.recognition?.abort();
    } catch {}
    this.recognition = null;
    this.pending = [];
    this.set({ micOn: false, partial: "", level: 0 });
  }

  private resetTurn() {
    this.pending = [];
    this.flushing = false;
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    if (this.state.partial) this.set({ partial: "" });
  }

  private async startGradiumMic() {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    // Ask for 24 kHz, Gradium's native rate; if the browser picks another rate, tell Gradium which.
    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ sampleRate: 24000 });
    } catch {
      ctx = new AudioContext();
    }
    this.micCtx = ctx;
    const rate = ctx.sampleRate;
    if (!STT_RATES.includes(rate)) throw new Error(`unsupported microphone sample rate ${rate}`);
    await ctx.audioWorklet.addModule("/pcm-worklet.js");
    const node = new AudioWorkletNode(ctx, "pcm-capture", { processorOptions: { frame: Math.round(rate * 0.08) } });
    const sink = ctx.createGain();
    sink.gain.value = 0;
    ctx.createMediaStreamSource(this.stream).connect(node).connect(sink).connect(ctx.destination);
    node.port.onmessage = (ev: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
      const quiet = this.muted || this.state.speaking;
      if (!quiet && Math.abs(ev.data.level - this.state.level) > 0.01) this.set({ level: Math.min(1, ev.data.level * 6) });
      if (!this.stt || !this.sttReady || this.stt.readyState !== WebSocket.OPEN) return;
      // While the guide talks or thinks, send silence so its own voice is not transcribed.
      const bytes = quiet ? new Uint8Array(ev.data.pcm.byteLength) : new Uint8Array(ev.data.pcm);
      this.stt.send(JSON.stringify({ type: "audio", audio: bytesToBase64(bytes) }));
    };
    await this.openStt(rate);
    this.set({ micOn: true });
  }

  private async openStt(rate: number) {
    const { token, language } = await this.token();
    const url = new URL(STT_URL);
    url.searchParams.set("token", token);
    const ws = new WebSocket(url);
    this.stt = ws;
    this.sttReady = false;
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          type: "setup",
          model_name: "default",
          input_format: rate === 24000 ? "pcm" : `pcm_${rate}`,
          json_config: { language: language || this.language, delay_in_frames: 16 },
        }),
      );
    };
    ws.onmessage = (ev) => {
      let msg: any;
      try {
        msg = JSON.parse(typeof ev.data === "string" ? ev.data : "");
      } catch {
        return;
      }
      if (msg.type === "ready") this.sttReady = true;
      else if (msg.type === "text" && msg.text) this.onWord(String(msg.text));
      else if (msg.type === "step" || msg.type === "vad") this.onVad(msg.vad);
      else if (msg.type === "flushed") this.finalizeTurn();
      else if (msg.type === "error") this.set({ error: `Gradium: ${msg.message ?? "speech-to-text error"}` });
    };
    ws.onclose = () => {
      if (this.stt !== ws) return;
      this.sttReady = false;
      // Sessions end after a while; reconnect once if the mic is still on.
      if (this.state.micOn && this.micCtx) setTimeout(() => this.state.micOn && this.openStt(rate).catch(() => this.stopMic()), 600);
    };
  }

  private onWord(word: string) {
    if (this.muted || this.state.speaking) return;
    this.pending.push(word);
    this.set({ partial: this.pending.join(" ") });
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    // Safety net if no VAD step arrives: a long pause ends the turn.
    this.silenceTimer = setTimeout(() => this.finalizeTurn(), 2800);
  }

  private onVad(vad: { horizon_s: number; inactivity_prob: number }[] | undefined) {
    if (!vad?.length || !this.pending.length || this.flushing || this.muted || this.state.speaking) return;
    const p = (vad[VAD_HORIZON] ?? vad[vad.length - 1]).inactivity_prob;
    if (p <= VAD_THRESHOLD) return;
    // The speaker is done: flush so the last words arrive, then hand the turn over.
    this.flushing = true;
    try {
      this.stt?.send(JSON.stringify({ type: "flush", flush_id: ++this.flushId }));
    } catch {}
    setTimeout(() => this.flushing && this.finalizeTurn(), 900);
  }

  private finalizeTurn() {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.flushing = false;
    const text = this.pending.join(" ").replace(/\s+([.,!?])/g, "$1").trim();
    this.pending = [];
    this.set({ partial: "" });
    if (text) this.onUtterance(text);
  }

  private startBrowserMic() {
    const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!SR) throw new Error("this browser has no speech recognition; type your answer, or add a Gradium key");
    const rec = new SR();
    rec.lang = this.language === "de" ? "de-DE" : "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (ev: any) => {
      let finalText = "";
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (ev.results[i].isFinal) finalText += ev.results[i][0].transcript;
        else interim += ev.results[i][0].transcript;
      }
      if (interim) this.set({ partial: interim });
      if (finalText.trim()) {
        this.set({ partial: "" });
        this.onUtterance(finalText.trim());
      }
    };
    rec.onerror = (ev: any) => {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        this.stopMic();
        this.set({ error: "Microphone access was blocked. You can type instead." });
      }
    };
    rec.onend = () => this.syncRecognition();
    this.recognition = rec;
    this.set({ micOn: true });
    this.syncRecognition();
  }

  /** Browser recognition runs only while it is the user's turn. */
  private syncRecognition() {
    const rec = this.recognition;
    if (!rec || !this.state.micOn) return;
    try {
      if (this.state.listening) rec.start();
      else rec.abort();
    } catch {
      /* already started */
    }
  }
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x2000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x2000));
  return btoa(bin);
}
