// Session and upload persistence backed by ClickHouse (zero local disk storage).
//   ClickHouse: onboarding_sessions, chat_messages, events (model calls), files (uploads/thumbnails/logos/measurements)
//   Offline unit tests set ONBOARDING_MEMORY_FALLBACK=1 to use an in-process Map with no network or disk I/O.

import { randomBytes } from "node:crypto";
import { chLoadModelCalls, chLoadSession, chReadFile, chSaveFile, chSaveSession } from "./clickhouse";
import type { Measurement } from "./measure";
import { slug } from "./taxonomy";
import type { ModelCall, Session } from "./types";

const ID = /^[a-z0-9]{8,32}$/;
const FILE = /^[A-Za-z0-9._-]{1,120}$/;

const useMemoryFallback = () => process.env.ONBOARDING_MEMORY_FALLBACK === "1";

const globalMem = globalThis as unknown as {
  __onbMemSessions?: Map<string, Session>;
  __onbMemModelCalls?: Map<string, ModelCall[]>;
  __onbMemFiles?: Map<string, Buffer>;
  __onbFallbackWarned?: boolean;
};

const memSessions = (globalMem.__onbMemSessions ??= new Map<string, Session>());
const memModelCalls = (globalMem.__onbMemModelCalls ??= new Map<string, ModelCall[]>());
const memFiles = (globalMem.__onbMemFiles ??= new Map<string, Buffer>());

function saveToMemory(session: Session): void {
  const fresh = session.model_calls.filter((c) => !c.logged);
  if (fresh.length) {
    const list = memModelCalls.get(session.id) ?? [];
    list.push(...fresh.map((c) => structuredClone(c)));
    memModelCalls.set(session.id, list);
    for (const c of fresh) c.logged = true;
  }
  if (session.model_calls.length > 60) session.model_calls = session.model_calls.slice(-60);
  memSessions.set(session.id, structuredClone(session));
}

function warnFallbackOnce(err: unknown): void {
  if (globalMem.__onbFallbackWarned) return;
  globalMem.__onbFallbackWarned = true;
  const msg = err instanceof Error ? err.message : String(err);
  console.warn(`[store] ClickHouse unavailable (${msg}); using in-memory session fallback.`);
}

export function newId(prefix = ""): string {
  return prefix + randomBytes(8).toString("hex");
}

function fileKey(sessionId: string, name: string): string {
  if (!ID.test(sessionId)) throw new Error("invalid session id");
  if (!FILE.test(name) || name.includes("..")) throw new Error("invalid file name");
  return `${sessionId}/${name}`;
}

function contentTypeFor(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  return "application/octet-stream";
}

export function createSession(): Session {
  const now = new Date().toISOString();
  return {
    id: newId(),
    created_at: now,
    updated_at: now,
    step: "company",
    plan: [],
    plan_confirmed: false,
    files: [],
    evidence: [],
    tokens: [],
    questions: [],
    rules: [],
    exemplars: [],
    rule_set_version: 0,
    transcript: [],
    model_calls: [],
  };
}

export async function loadSession(id: string): Promise<Session | null> {
  if (!ID.test(id)) return null;
  if (useMemoryFallback() || memSessions.has(id)) {
    const hit = memSessions.get(id);
    return hit ? structuredClone(hit) : null;
  }
  return chLoadSession(id);
}

export async function loadModelCalls(sessionId: string): Promise<ModelCall[]> {
  if (!ID.test(sessionId)) return [];
  if (useMemoryFallback() || memSessions.has(sessionId)) {
    return structuredClone(memModelCalls.get(sessionId) ?? []);
  }
  return chLoadModelCalls(sessionId);
}

export async function saveSession(session: Session): Promise<void> {
  session.updated_at = new Date().toISOString();
  const brandId = session.company?.name ? slug(session.company.name) : "";

  if (useMemoryFallback()) {
    saveToMemory(session);
    return;
  }

  try {
    await chSaveSession(session, brandId);
    for (const c of session.model_calls) c.logged = true;
    if (session.model_calls.length > 60) session.model_calls = session.model_calls.slice(-60);
  } catch (err) {
    warnFallbackOnce(err);
    saveToMemory(session);
  }
}

export async function saveUpload(sessionId: string, name: string, data: Uint8Array | string): Promise<void> {
  const key = fileKey(sessionId, name);
  const buf = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
  if (useMemoryFallback()) {
    memFiles.set(key, buf);
    return;
  }
  try {
    await chSaveFile("upload", key, buf, contentTypeFor(name));
  } catch (err) {
    warnFallbackOnce(err);
    memFiles.set(key, buf);
  }
}

export async function readUpload(sessionId: string, name: string): Promise<Buffer> {
  const key = fileKey(sessionId, name);
  if (useMemoryFallback() || memFiles.has(key)) {
    const hit = memFiles.get(key);
    if (!hit) throw new Error("upload not found");
    return hit;
  }
  const hit = await chReadFile("upload", key);
  if (!hit) throw new Error("upload not found");
  return hit.data;
}

export async function loadMeasurement(sessionId: string, fileId: string): Promise<Measurement | null> {
  try {
    return JSON.parse((await readUpload(sessionId, `${fileId}.measure.json`)).toString("utf8")) as Measurement;
  } catch {
    return null;
  }
}
