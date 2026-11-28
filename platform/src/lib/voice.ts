// Copilot's voice engine in the browser (ported from onboarding).
//
// With GRADIUM_API_KEY on the server:
//   speaking  -> Gradium realtime TTS (wss://api.gradium.ai/api/speech/tts, 48 kHz PCM)
//   listening -> Gradium realtime ASR (wss://api.gradium.ai/api/speech/asr, 24 kHz PCM)
// Without a key: browser SpeechSynthesis + Web SpeechRecognition.

export type VoiceMode = "gradium" | "browser" | "text";

export type VoiceState = {
  mode: VoiceMode;
  speaking: boolean;
  micOn: boolean;
  listening: boolean;
  partial: string;
  level: number;
  error: string | null;
};

type Listener = (s: VoiceState) => void;

const STT_URL = "wss://api.gradium.ai/api/speech/asr";
const TTS_URL = "wss://api.gradium.ai/api/speech/tts";
const STT_RATES = [8000, 16000, 22050, 24000, 44100, 48000];
const VAD_HORIZON = 2;
const VAD_THRESHOLD = 0.5;

/** Strip Markdown syntax and tables so TTS reads natural spoken prose. */
export function markdownToSpeech(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^\|.*\|$/gm, " ")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_~]/g, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export class VoiceEngine {
  state: VoiceState = { mode: "text", speaking: false, micOn: false, listening: false, partial: "", level: 0, error: null };
  onUtterance: (text: string) => void = () => {};
  private listeners = new Set<Listener>();
  private gradium = false;
  private language = "en";
  private voiceId = "";
  private muted = false;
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
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private meterRaf: number | null = null;
  private transcribing = false;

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

  async unlock() {
    if (this.state.mode === "text") return;
    try {
      if (!this.playCtx) this.playCtx = new AudioContext();
      if (this.playCtx.state === "suspended") await this.playCtx.resume();
    } catch {
      /* fallback to text */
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
    const clean = lines.map(markdownToSpeech).filter(Boolean);
    for (const line of clean) {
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
      let carry: number | null = null;
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        if (err && !gotAudio) return reject(err);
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
      u.rate = 1.18;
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
    if (this.state.micOn) {
      if (this.recorder) return this.finishRecordedTurn();
      return this.stopMic();
    }
    if (this.transcribing) return;
    this.set({ error: null });
    try {
      if (this.state.mode === "gradium") await this.startGradiumMic();
      else await this.startGeminiMic();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.stopMic();
      this.set({ error: /Permission|NotAllowed/i.test(msg) ? "Microphone access was blocked. Check browser mic permissions." : `Microphone: ${msg}` });
    }
  }

  stopMic() {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    if (this.meterRaf !== null) {
      cancelAnimationFrame(this.meterRaf);
      this.meterRaf = null;
    }
    try {
      if (this.stt?.readyState === WebSocket.OPEN) this.stt.send(JSON.stringify({ type: "end_of_stream" }));
      this.stt?.close();
    } catch {}
    this.stt = null;
    this.sttReady = false;
    try {
      if (this.recorder && this.recorder.state !== "inactive") {
        this.recorder.onstop = null;
        this.recorder.stop();
      }
    } catch {}
    this.recorder = null;
    this.chunks = [];
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.micCtx?.close().catch(() => {});
    this.micCtx = null;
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
      if (this.state.micOn && this.micCtx) setTimeout(() => this.state.micOn && this.openStt(rate).catch(() => this.stopMic()), 600);
    };
  }

  private onWord(word: string) {
    if (this.muted || this.state.speaking) return;
    this.pending.push(word);
    this.set({ partial: this.pending.join(" ") });
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => this.finalizeTurn(), 2800);
  }

  private onVad(vad: { horizon_s: number; inactivity_prob: number }[] | undefined) {
    if (!vad?.length || !this.pending.length || this.flushing || this.muted || this.state.speaking) return;
    const p = (vad[VAD_HORIZON] ?? vad[vad.length - 1]).inactivity_prob;
    if (p <= VAD_THRESHOLD) return;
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

  /**
   * Reliable mic capture when GRADIUM_API_KEY is not set:
   * Records via MediaRecorder with a live volume meter + silence auto-stop (or click mic to send),
   * then transcribes via POST /api/voice/transcribe (Gemini).
   */
  private async startGeminiMic() {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone capture is not supported in this browser.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    this.stream = stream;

    const mimeType =
      typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/mp4")
            ? "audio/mp4"
            : "";

    const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    this.recorder = rec;
    this.chunks = [];
    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };

    // Live audio-level meter + automatic silence detection after speech
    const ctx = new AudioContext();
    this.micCtx = ctx;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    let heardSpeech = false;
    let lastSoundAt = performance.now();

    const tick = () => {
      if (!this.recorder || this.recorder.state !== "recording") return;
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) {
        const v = (buf[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / buf.length);
      const level = Math.min(1, rms * 6);
      if (Math.abs(level - this.state.level) > 0.02) this.set({ level });

      const now = performance.now();
      if (rms > 0.025) {
        heardSpeech = true;
        lastSoundAt = now;
      } else if (heardSpeech && now - lastSoundAt > 950) {
        this.finishRecordedTurn();
        return;
      }
      this.meterRaf = requestAnimationFrame(tick);
    };

    rec.start(100);
    this.set({ micOn: true, partial: "Listening… (speak, or click mic to send)" });
    this.meterRaf = requestAnimationFrame(tick);
  }

  private finishRecordedTurn() {
    const rec = this.recorder;
    if (!rec) return;
    if (this.meterRaf !== null) {
      cancelAnimationFrame(this.meterRaf);
      this.meterRaf = null;
    }
    this.recorder = null;
    const mime = rec.mimeType || "audio/webm";
    this.transcribing = true;
    this.set({ micOn: false, level: 0, partial: "Transcribing…" });

    const transcribe = async () => {
      try {
        const blob = new Blob(this.chunks, { type: mime });
        this.chunks = [];
        this.stream?.getTracks().forEach((t) => t.stop());
        this.stream = null;
        this.micCtx?.close().catch(() => {});
        this.micCtx = null;

        if (blob.size < 400) {
          this.set({ partial: "" });
          return;
        }

        const fd = new FormData();
        fd.append("audio", blob, "speech.webm");
        const res = await fetch("/api/voice/transcribe", { method: "POST", body: fd });
        const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
        this.set({ partial: "" });

        if (!res.ok || data.error) {
          this.set({ error: data.error || `Transcription failed (HTTP ${res.status})` });
          return;
        }
        const text = (data.text ?? "").trim();
        if (text) this.onUtterance(text);
        else this.set({ error: "Didn't catch any speech — try speaking closer to the mic." });
      } catch (err) {
        this.set({
          partial: "",
          error: `Transcription error: ${err instanceof Error ? err.message : String(err)}`,
        });
      } finally {
        this.transcribing = false;
      }
    };

    rec.onstop = () => {
      void transcribe();
    };
    if (rec.state !== "inactive") rec.stop();
    else void transcribe();
  }

  private syncRecognition() {
    // No-op for MediaRecorder/Gradium modes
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
