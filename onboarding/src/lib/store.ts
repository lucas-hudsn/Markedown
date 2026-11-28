// Session persistence backed by ClickHouse (with local JSON/JSONL fallback for offline tests & binary uploads).
//   ClickHouse: onboarding_sessions, chat_messages (onboarding transcript), events (model calls)
//   Disk:       .data/uploads/<id>/<file>            the uploaded file, its page images and its measurement
//               .data/uploads/<id>/model-calls.jsonl local fallback log of every model call

import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { chLoadModelCalls, chLoadSession, chSaveSession } from "./clickhouse";
import { config } from "./config";
import type { Measurement } from "./measure";
import { slug } from "./taxonomy";
import type { ModelCall, Session } from "./types";

const ID = /^[a-z0-9]{8,32}$/;
const FILE = /^[A-Za-z0-9._-]{1,120}$/;

export function newId(prefix = ""): string {
  return prefix + randomBytes(8).toString("hex");
}

function sessionPath(id: string): string {
  if (!ID.test(id)) throw new Error("invalid session id");
  return path.join(config.dataDir, "sessions", `${id}.json`);
}

export function uploadDir(id: string): string {
  if (!ID.test(id)) throw new Error("invalid session id");
  return path.join(config.dataDir, "uploads", id);
}

export function uploadPath(id: string, name: string): string {
  if (!FILE.test(name) || name.includes("..")) throw new Error("invalid file name");
  return path.join(uploadDir(id), name);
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
  const fromDb = await chLoadSession(id);
  if (fromDb) return fromDb;
  try {
    return JSON.parse(await fs.readFile(sessionPath(id), "utf8")) as Session;
  } catch {
    return null;
  }
}

/** Keeps every model call of a session on disk as fallback in addition to ClickHouse `events`. */
async function logModelCalls(session: Session): Promise<void> {
  const fresh = session.model_calls.filter((c) => !c.logged);
  if (!fresh.length) return;
  await fs.mkdir(uploadDir(session.id), { recursive: true });
  await fs.appendFile(path.join(uploadDir(session.id), "model-calls.jsonl"), fresh.map((c) => JSON.stringify(c)).join("\n") + "\n");
  for (const c of fresh) c.logged = true;
}

export async function loadModelCalls(sessionId: string): Promise<ModelCall[]> {
  const fromDb = await chLoadModelCalls(sessionId);
  if (fromDb.length > 0) return fromDb;
  try {
    const text = await fs.readFile(path.join(uploadDir(sessionId), "model-calls.jsonl"), "utf8");
    return text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as ModelCall);
  } catch {
    return [];
  }
}

export async function saveSession(session: Session): Promise<void> {
  session.updated_at = new Date().toISOString();
  const brandId = session.company?.name ? slug(session.company.name) : "";

  await chSaveSession(session, brandId).catch((err) => {
    console.error("[store] ClickHouse saveSession failed:", err instanceof Error ? err.message : err);
  });

  await logModelCalls(session).catch((err) => console.error("[store] could not log model calls:", err instanceof Error ? err.message : err));
  if (session.model_calls.length > 60) session.model_calls = session.model_calls.slice(-60);
  const file = sessionPath(session.id);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(session, null, 2));
  await fs.rename(tmp, file);
}

export async function saveUpload(sessionId: string, name: string, data: Uint8Array | string): Promise<void> {
  await fs.mkdir(uploadDir(sessionId), { recursive: true });
  await fs.writeFile(uploadPath(sessionId, name), data);
}

export async function readUpload(sessionId: string, name: string): Promise<Buffer> {
  return fs.readFile(uploadPath(sessionId, name));
}

export async function loadMeasurement(sessionId: string, fileId: string): Promise<Measurement | null> {
  try {
    return JSON.parse((await readUpload(sessionId, `${fileId}.measure.json`)).toString("utf8")) as Measurement;
  } catch {
    return null;
  }
}
