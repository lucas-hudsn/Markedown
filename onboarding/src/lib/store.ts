// One local JSON store on the laptop, nothing hosted (BUILD_PLAN D3).
//   .data/sessions/<id>.json          the session
//   .data/uploads/<id>/<file>         the uploaded file, its page images and its measurement

import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config";
import type { Measurement } from "./measure";
import type { Session } from "./types";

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
  try {
    return JSON.parse(await fs.readFile(sessionPath(id), "utf8")) as Session;
  } catch {
    return null;
  }
}

export async function saveSession(session: Session): Promise<void> {
  session.updated_at = new Date().toISOString();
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
