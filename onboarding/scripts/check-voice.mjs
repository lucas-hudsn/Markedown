// Round-trip check of the Gradium realtime voice path, without a microphone or speakers.
//   1. text-to-speech over WebSocket, the way the browser does it (single-use token, 48 kHz PCM)
//   2. the same sentence as 24 kHz PCM, fed into speech-to-text over WebSocket in 80 ms frames,
//      followed by silence, to see the transcript and the semantic VAD end-of-turn signal.
// Needs the app running (npm run dev) with GRADIUM_API_KEY set. Costs about 200 Gradium credits.
// Run: npm run check:voice

const base = process.env.ONBOARDING_URL ?? "http://localhost:3100";
const SENTENCE = "Option A is the darker blue from the brand guide. Which one is right, A or B?";

async function token() {
  const res = await fetch(`${base}/api/voice/token`, { headers: { Origin: new URL(base).origin } });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `token endpoint answered ${res.status}`);
  return data;
}

function open(url, tok) {
  const u = new URL(url);
  u.searchParams.set("token", tok);
  return new WebSocket(u);
}

async function tts(outputFormat) {
  const { token: tok, voice_id } = await token();
  const ws = open("wss://api.gradium.ai/api/speech/tts", tok);
  const started = Date.now();
  let firstAudioMs = null;
  const chunks = [];
  const types = new Map();
  await new Promise((resolve, reject) => {
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "setup", voice_id, model_name: "default", output_format: outputFormat }));
      ws.send(JSON.stringify({ type: "text", text: SENTENCE }));
      ws.send(JSON.stringify({ type: "end_of_stream" }));
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      types.set(msg.type, (types.get(msg.type) ?? 0) + 1);
      if (msg.type === "audio") {
        firstAudioMs ??= Date.now() - started;
        chunks.push(Buffer.from(msg.audio, "base64"));
      } else if (msg.type === "error") reject(new Error(`TTS error: ${msg.message} (${msg.code})`));
      else if (msg.type === "end_of_stream") resolve();
    };
    ws.onerror = () => reject(new Error("TTS socket error"));
    ws.onclose = () => resolve();
  });
  try {
    ws.close();
  } catch {}
  return { pcm: Buffer.concat(chunks), firstAudioMs, totalMs: Date.now() - started, types: Object.fromEntries(types) };
}

async function stt(pcm24k) {
  const { token: tok, language } = await token();
  const ws = open("wss://api.gradium.ai/api/speech/asr", tok);
  const FRAME = 3840; // 1920 samples of 16-bit mono at 24 kHz = 80 ms
  const words = [];
  const types = new Map();
  let ready = null;
  let firstStep = null;
  let turnEndAtS = null; // audio time at which vad[2].inactivity_prob first passes 0.5 after speech
  let maxInactivity = 0;
  let flushed = false;
  await new Promise((resolve, reject) => {
    const guard = setTimeout(() => reject(new Error("STT timed out after 40 s")), 40_000);
    const done = () => (clearTimeout(guard), resolve());
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "setup", model_name: "default", input_format: "pcm", json_config: { language, delay_in_frames: 16 } }));
    };
    ws.onmessage = async (ev) => {
      const msg = JSON.parse(ev.data);
      types.set(msg.type, (types.get(msg.type) ?? 0) + 1);
      if (msg.type === "ready") {
        ready = msg;
        // speech, then 4 s of silence, paced a little faster than real time
        const silence = Buffer.alloc(FRAME * 50);
        const audio = Buffer.concat([pcm24k, silence]);
        for (let i = 0; i + FRAME <= audio.length; i += FRAME) {
          if (ws.readyState !== WebSocket.OPEN) break;
          ws.send(JSON.stringify({ type: "audio", audio: audio.subarray(i, i + FRAME).toString("base64") }));
          await new Promise((r) => setTimeout(r, 20));
        }
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "flush", flush_id: 1 }));
      } else if (msg.type === "text") words.push(msg.text);
      else if (msg.type === "step" || msg.type === "vad") {
        firstStep ??= msg;
        const p = msg.vad?.[2]?.inactivity_prob ?? 0;
        if (words.length) {
          maxInactivity = Math.max(maxInactivity, p);
          if (p > 0.5 && turnEndAtS === null) turnEndAtS = msg.total_duration_s ?? null;
        }
      } else if (msg.type === "flushed") {
        flushed = true;
        ws.send(JSON.stringify({ type: "end_of_stream" }));
      } else if (msg.type === "end_of_stream") done();
      else if (msg.type === "error") reject(new Error(`STT error: ${msg.message} (${msg.code})`));
    };
    ws.onerror = () => reject(new Error("STT socket error"));
    ws.onclose = () => done();
  });
  return { ready, words, firstStep, turnEndAtS, maxInactivity, flushed, types: Object.fromEntries(types) };
}

console.log("1 text-to-speech, browser format (pcm = 48 kHz)");
const a = await tts("pcm");
const seconds48 = a.pcm.length / 2 / 48000;
console.log(`  first audio after ${a.firstAudioMs} ms, ${seconds48.toFixed(2)} s of audio, done in ${a.totalMs} ms, messages:`, a.types);
if (!a.pcm.length) throw new Error("no audio came back");

console.log("2 the same sentence as 24 kHz PCM, into speech-to-text");
const b = await tts("pcm_24000");
const speechS = b.pcm.length / 2 / 24000;
const r = await stt(b.pcm);
console.log("  ready:", JSON.stringify(r.ready));
console.log("  first step message:", JSON.stringify(r.firstStep));
console.log("  messages:", r.types);
console.log(`  said:  "${SENTENCE}"`);
console.log(`  heard: "${r.words.join(" ")}"`);
console.log(`  speech lasted ${speechS.toFixed(2)} s; end of turn (vad[2].inactivity_prob > 0.5) at ${r.turnEndAtS ?? "never"} s of audio; highest value ${r.maxInactivity.toFixed(2)}; flushed: ${r.flushed}`);
if (!r.words.length) throw new Error("speech-to-text returned no words");
if (r.turnEndAtS === null) console.warn("  WARNING: the end-of-turn threshold was never reached; the page would fall back to its silence timer.");
console.log("voice round trip ok");
