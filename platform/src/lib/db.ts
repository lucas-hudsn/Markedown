// Server-only: Hybrid ClickHouse + Local Filesystem CRUD layer for all Markedown platform entities.
// ClickHouse is always the primary store whenever reachable; if ClickHouse is offline, reads and writes
// fall back gracefully to local onboarding/presentation master_brand.json fixtures + an in-memory mutation map.

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileHealth, fmtTime } from "./brand";
import { CH_DB, chCommand, chInsert, chQuery } from "./clickhouse";
import type { ChatImageAttachment, Message, ToolCallSummary } from "./copilot";
import { ARTIFACTS, artifactCategory, seedActivity, type ActivityEntry, type Artifact, type Tone } from "./demo";
import {
  buildSourcePayload,
  discoverLocalBrandSources,
  ensureSeeded,
  findLocalDocument,
  normalizeBrand,
  readExampleMeta,
  type LocalBrandSource,
  type RawMasterBrand,
} from "./seed";
import type { BrandSource, MasterBrand } from "./types";

// --------------------------------------------------------------------------- Hybrid Offline Circuit-Breaker & Local Store

interface LocalFallbackStore {
  chOfflineUntil: number;
  lastWarnAt: number;
  brands: Map<string, MasterBrand>;
  artifacts: Map<string, Artifact[]>;
  chat: Map<string, Message[]>;
  activity: Map<string, ActivityEntry[]>;
  files: Map<string, { data: Buffer; contentType: string }>;
}

const globalStore = globalThis as unknown as { __markedownLocalStore?: LocalFallbackStore };

function getLocalStore(): LocalFallbackStore {
  if (!globalStore.__markedownLocalStore) {
    globalStore.__markedownLocalStore = {
      chOfflineUntil: 0,
      lastWarnAt: 0,
      brands: new Map(),
      artifacts: new Map(),
      chat: new Map(),
      activity: new Map(),
      files: new Map(),
    };
  }
  return globalStore.__markedownLocalStore;
}

const OFFLINE_RETRY_MS = 10_000;

export function isLocalFallbackActive(): boolean {
  return Date.now() < getLocalStore().chOfflineUntil;
}

async function withClickHouseFallback<T>(primary: () => Promise<T>, fallback: () => Promise<T>): Promise<T> {
  const store = getLocalStore();
  if (Date.now() < store.chOfflineUntil) {
    return fallback();
  }
  try {
    const result = await primary();
    store.chOfflineUntil = 0;
    return result;
  } catch (err) {
    store.chOfflineUntil = Date.now() + OFFLINE_RETRY_MS;
    const now = Date.now();
    if (now - store.lastWarnAt > 30_000) {
      store.lastWarnAt = now;
      console.warn(
        `[db] ClickHouse unavailable (${err instanceof Error ? err.message : String(err)}); using local filesystem fallback.`,
      );
    }
    return fallback();
  }
}

async function getLocalBrandIndex(): Promise<Map<string, LocalBrandSource>> {
  const sources = await discoverLocalBrandSources();
  const map = new Map<string, LocalBrandSource>();
  for (const s of sources) map.set(s.brandId, s);
  return map;
}

async function localListBrands(): Promise<MasterBrand[]> {
  const store = getLocalStore();
  const discovered = await getLocalBrandIndex();
  const merged = new Map<string, MasterBrand>();
  for (const [id, src] of discovered.entries()) {
    merged.set(id, src.brand);
  }
  for (const [id, edited] of store.brands.entries()) {
    merged.set(id, edited);
  }
  return [...merged.values()].sort((a, b) => a.identity.name.localeCompare(b.identity.name));
}

async function localGetBrand(brandId?: string | null): Promise<MasterBrand | null> {
  const list = await localListBrands();
  if (!brandId) return list[0] ?? null;
  return list.find((b) => b.brand_id === brandId) ?? null;
}

async function localGetBrandFile(brandId: string): Promise<Record<string, unknown> | null> {
  const discovered = await getLocalBrandIndex();
  const outDir = discovered.get(brandId)?.outDir;
  if (!outDir) return null;
  const raw = await fs
    .readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ outDir, "brand-file.json"), "utf8")
    .catch(() => "");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function appendLocalActivity(brandId: string, entry: ActivityEntry): void {
  const store = getLocalStore();
  const current = store.activity.get(brandId) ?? [];
  store.activity.set(brandId, [entry, ...current].slice(0, 100));
}

function ensureLocalArtifacts(brandId: string): Artifact[] {
  const store = getLocalStore();
  let list = store.artifacts.get(brandId);
  if (!list) {
    list = structuredClone(ARTIFACTS);
    store.artifacts.set(brandId, list);
  }
  return list;
}

async function ensureLocalActivity(brandId: string): Promise<ActivityEntry[]> {
  const store = getLocalStore();
  let list = store.activity.get(brandId);
  if (!list) {
    const brand = await localGetBrand(brandId);
    list = brand ? seedActivity(brand) : [];
    store.activity.set(brandId, list);
  }
  return list;
}

// --------------------------------------------------------------------------- Brands

export async function dbListBrands(): Promise<MasterBrand[]> {
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const rows = await chQuery<{ payload: string }>(
        `SELECT payload FROM ${CH_DB}.brands FINAL WHERE is_deleted = 0 ORDER BY name ASC`,
      );
      const out: MasterBrand[] = [];
      for (const r of rows) {
        try {
          const parsed = JSON.parse(r.payload) as RawMasterBrand;
          out.push(normalizeBrand(parsed));
        } catch {
          // Skip malformed row
        }
      }
      return out;
    },
    () => localListBrands(),
  );
}

export async function dbGetBrand(brandId?: string | null): Promise<MasterBrand | null> {
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const rows = brandId
        ? await chQuery<{ payload: string }>(
            `SELECT payload FROM ${CH_DB}.brands FINAL WHERE brand_id = {brandId: String} AND is_deleted = 0 LIMIT 1`,
            { brandId },
          )
        : await chQuery<{ payload: string }>(
            `SELECT payload FROM ${CH_DB}.brands FINAL WHERE is_deleted = 0 ORDER BY name ASC LIMIT 1`,
          );
      if (!rows[0]?.payload) return null;
      const parsed = JSON.parse(rows[0].payload) as RawMasterBrand;
      return normalizeBrand(parsed);
    },
    () => localGetBrand(brandId),
  );
}

export async function dbGetBrandFile(brandId: string): Promise<Record<string, unknown> | null> {
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const rows = await chQuery<{ brand_file_json: string }>(
        `SELECT brand_file_json FROM ${CH_DB}.brands FINAL WHERE brand_id = {brandId: String} AND is_deleted = 0 LIMIT 1`,
        { brandId },
      );
      const raw = rows[0]?.brand_file_json;
      if (!raw) return null;
      try {
        return JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return null;
      }
    },
    () => localGetBrandFile(brandId),
  );
}

export async function dbSaveBrand(
  brand: MasterBrand,
  opts?: {
    actor?: string;
    summary?: string;
    tone?: Tone;
    patch?: unknown;
    brandFileJson?: string;
  },
): Promise<MasterBrand> {
  const normalized = normalizeBrand(brand);
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const existing =
        opts?.brandFileJson !== undefined
          ? opts.brandFileJson
          : (
              await chQuery<{ brand_file_json: string }>(
                `SELECT brand_file_json FROM ${CH_DB}.brands FINAL WHERE brand_id = {brandId: String} LIMIT 1`,
                { brandId: normalized.brand_id },
              )
            )[0]?.brand_file_json ?? "";

      const nowMs = Date.now();
      const nowIso = normalized.updated_at || new Date(nowMs).toISOString();
      const health = fileHealth(normalized, {});

      await chInsert("brands", [
        {
          brand_id: normalized.brand_id,
          name: normalized.identity.name,
          sector: normalized.onboarding.sector?.sector ?? "",
          source_url: normalized.source_url ?? "",
          rule_set_version: normalized.onboarding.rule_set_version,
          health_pct: health.pct,
          updated_at: nowIso,
          updated_ms: nowMs,
          is_deleted: 0,
          payload: JSON.stringify(normalized),
          brand_file_json: existing,
        },
      ]);

      const actor = opts?.actor ?? "You";
      const summary =
        opts?.summary ?? `saved brand update to ClickHouse (v${normalized.onboarding.rule_set_version}).`;
      await dbLogEvent({
        brandId: normalized.brand_id,
        eventType: "activity",
        actor,
        tone: opts?.tone ?? "sage",
        summary,
        payload: { rule_set_version: normalized.onboarding.rule_set_version, patch: opts?.patch ?? null },
      });
      await dbLogEvent({
        brandId: normalized.brand_id,
        eventType: "brand_revision",
        actor,
        tone: opts?.tone ?? "sage",
        summary,
        payload: { rule_set_version: normalized.onboarding.rule_set_version, patch: opts?.patch ?? null },
      });

      return normalized;
    },
    async () => {
      const store = getLocalStore();
      store.brands.set(normalized.brand_id, normalized);
      await ensureLocalActivity(normalized.brand_id);
      appendLocalActivity(normalized.brand_id, {
        time: fmtTime(normalized.updated_at || new Date().toISOString()),
        agent: opts?.actor ?? "You",
        text: opts?.summary ?? `saved brand update locally (v${normalized.onboarding.rule_set_version}).`,
        tone: opts?.tone ?? "sage",
      });
      return normalized;
    },
  );
}

// --------------------------------------------------------------------------- Design Systems

export async function dbGetDesignSystem(
  brandId: string,
  docId?: string,
): Promise<Record<string, unknown> | null> {
  const key = docId ? docId.replace(/[^a-z0-9_-]/gi, "") : "_index";
  if (!key) return null;

  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const rows = await chQuery<{ payload: string }>(
        `SELECT payload FROM ${CH_DB}.design_systems FINAL
         WHERE brand_id = {brandId: String} AND doc_id = {docId: String} AND is_deleted = 0
         LIMIT 1`,
        { brandId, docId: key },
      );
      if (!rows[0]?.payload) return null;
      try {
        return JSON.parse(rows[0].payload) as Record<string, unknown>;
      } catch {
        return null;
      }
    },
    async () => {
      const discovered = await getLocalBrandIndex();
      const outDir = discovered.get(brandId)?.outDir;
      if (!outDir) return null;
      const fileName = key === "_index" ? "index.json" : `${key}.json`;
      const raw = await fs
        .readFile(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ outDir, "design-systems", fileName), "utf8")
        .catch(() => "");
      if (!raw) return null;
      try {
        return JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return null;
      }
    },
  );
}

// --------------------------------------------------------------------------- Sources

export interface StoredSourceRecord {
  source_key: string;
  name: string;
  kind: string;
  url: string;
  labelled_as: string;
  pages: number;
  total_evidence: number;
  local_path: string;
  preview: {
    source: BrandSource;
    remoteUrl: string | null;
    originNote: string | null;
    uploadedAt: string | null;
    labels: Array<{ page: number; doc_type: string; confidence: number | null; note: string }>;
    colors: Array<{ value: string; role: string; count: number; salience: number }>;
    fonts: Array<{ value: string; role: string; count: number; salience: number }>;
    samples: Array<{
      page: number;
      location: string;
      kind: string;
      role: string;
      value: string;
      sample: string | null;
      detail: string | null;
    }>;
    coveredDocs: string[];
    totalEvidence: number;
  };
}

export async function dbGetSource(
  brandId: string,
  sha256: string,
  name: string,
): Promise<StoredSourceRecord | null> {
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const rows = await chQuery<{
        source_key: string;
        name: string;
        kind: string;
        url: string;
        labelled_as: string;
        pages: number;
        total_evidence: number;
        local_path: string;
        payload: string;
      }>(
        `SELECT source_key, name, kind, url, labelled_as, pages, total_evidence, local_path, payload
         FROM ${CH_DB}.sources FINAL
         WHERE brand_id = {brandId: String}
           AND is_deleted = 0
           AND (({sha256: String} != '' AND source_key = {sha256: String}) OR ({name: String} != '' AND name = {name: String}))
         LIMIT 1`,
        { brandId, sha256, name },
      );
      const r = rows[0];
      if (!r) return null;
      return {
        source_key: r.source_key,
        name: r.name,
        kind: r.kind,
        url: r.url,
        labelled_as: r.labelled_as,
        pages: Number(r.pages),
        total_evidence: Number(r.total_evidence),
        local_path: r.local_path,
        preview: JSON.parse(r.payload) as StoredSourceRecord["preview"],
      };
    },
    async () => {
      const brand = await localGetBrand(brandId);
      if (!brand) return null;
      const src = brand.onboarding.sources.find(
        (s) => (sha256 && s.sha256 === sha256) || (name && s.name === name),
      );
      if (!src) return null;
      const discovered = await getLocalBrandIndex();
      const brandRoot = discovered.get(brandId)?.brandRoot ?? null;
      const brandFile = await localGetBrandFile(brandId);
      const meta = brandRoot ? await readExampleMeta(brandRoot, src.name) : { remoteUrl: null, originNote: null };
      const preview = buildSourcePayload(src, brandFile, meta);
      return {
        source_key: src.sha256 || src.name,
        name: src.name,
        kind: src.kind || "other",
        url: src.url ?? "",
        labelled_as: src.labelled_as || "other",
        pages: src.pages || 0,
        total_evidence: preview.totalEvidence,
        local_path: "",
        preview,
      };
    },
  );
}

// --------------------------------------------------------------------------- Artifacts

export async function dbListArtifacts(brandId: string): Promise<Artifact[]> {
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const rows = await chQuery<{ payload: string; updated_at: string }>(
        `SELECT payload, updated_at FROM ${CH_DB}.artifacts FINAL
         WHERE brand_id = {brandId: String} AND is_deleted = 0
         ORDER BY updated_ms DESC`,
        { brandId },
      );
      const out: Artifact[] = [];
      for (const r of rows) {
        try {
          const a = JSON.parse(r.payload) as Artifact;
          out.push(a);
        } catch {
          // Skip malformed row
        }
      }
      return out;
    },
    async () => [...ensureLocalArtifacts(brandId)],
  );
}

export async function dbGetArtifact(brandId: string, query: string): Promise<Artifact | null> {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const list = await dbListArtifacts(brandId);
  return (
    list.find((a) => a.id.toLowerCase() === q || a.name.toLowerCase() === q) ??
    list.find((a) => a.name.toLowerCase().includes(q) || a.id.toLowerCase().includes(q)) ??
    null
  );
}

export async function dbUpsertArtifact(
  brandId: string,
  artifact: Artifact,
  opts?: { actor?: string; logActivity?: boolean },
): Promise<Artifact> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const normalized: Artifact = {
    ...artifact,
    id: artifact.id || `art-${nowMs.toString(36)}-${crypto.randomBytes(2).toString("hex")}`,
    updated: artifact.updated || "Just now",
    createdAt: artifact.createdAt || nowIso,
    category: artifact.category || artifactCategory(artifact),
  };

  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      await chInsert("artifacts", [
        {
          brand_id: brandId,
          artifact_id: normalized.id,
          name: normalized.name,
          type: normalized.type,
          category: normalized.category ?? artifactCategory(normalized),
          design_system_id: normalized.designSystemId ?? "",
          score: Math.max(0, Math.min(100, Math.round(normalized.score))),
          status: normalized.status,
          updated_at: nowIso,
          updated_ms: nowMs,
          is_deleted: 0,
          payload: JSON.stringify(normalized),
        },
      ]);

      if (opts?.logActivity !== false) {
        await dbLogEvent({
          brandId,
          eventType: "activity",
          actor: opts?.actor ?? "Platform",
          tone: normalized.status === "Needs fixes" ? "accent" : "sage",
          summary: `saved artifact "${normalized.name}" (${normalized.type}, score ${normalized.score}).`,
          payload: { artifact_id: normalized.id, status: normalized.status, score: normalized.score },
        });
      }

      return normalized;
    },
    async () => {
      const list = ensureLocalArtifacts(brandId);
      const filtered = list.filter((a) => a.id !== normalized.id);
      getLocalStore().artifacts.set(brandId, [normalized, ...filtered]);
      if (opts?.logActivity !== false) {
        await ensureLocalActivity(brandId);
        appendLocalActivity(brandId, {
          time: fmtTime(nowIso),
          agent: opts?.actor ?? "Platform",
          text: `saved artifact "${normalized.name}" (${normalized.type}, score ${normalized.score}).`,
          tone: normalized.status === "Needs fixes" ? "accent" : "sage",
        });
      }
      return normalized;
    },
  );
}

export async function dbDeleteArtifact(brandId: string, artifactId: string): Promise<void> {
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const nowMs = Date.now();
      await chInsert("artifacts", [
        {
          brand_id: brandId,
          artifact_id: artifactId,
          name: "",
          type: "",
          category: "",
          design_system_id: "",
          score: 0,
          status: "Draft",
          updated_at: new Date(nowMs).toISOString(),
          updated_ms: nowMs,
          is_deleted: 1,
          payload: "{}",
        },
      ]);
    },
    async () => {
      const list = ensureLocalArtifacts(brandId);
      getLocalStore().artifacts.set(
        brandId,
        list.filter((a) => a.id !== artifactId),
      );
    },
  );
}

// --------------------------------------------------------------------------- Chat History

interface ChatRow {
  msg_id: string;
  role: string;
  text: string;
  model: string;
  payload: string;
  created_at: string;
}

export async function dbGetChatMessages(brandId: string, channel = "copilot"): Promise<Message[]> {
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const rows = await chQuery<ChatRow>(
        `SELECT msg_id, role, text, model, payload, created_at
         FROM ${CH_DB}.chat_messages
         WHERE brand_id = {brandId: String} AND channel = {channel: String}
         ORDER BY created_at ASC, seq ASC
         LIMIT 200`,
        { brandId, channel },
      );
      return rows.map((r) => {
        let extra: { refs?: string[]; tools?: ToolCallSummary[]; images?: ChatImageAttachment[] } = {};
        try {
          extra = JSON.parse(r.payload) as typeof extra;
        } catch {
          // Ignore invalid metadata
        }
        return {
          from: r.role === "user" ? "user" : "agent",
          text: r.text,
          ...(extra.refs?.length ? { refs: extra.refs } : {}),
          ...(extra.tools?.length ? { tools: extra.tools } : {}),
          ...(extra.images?.length ? { images: extra.images } : {}),
        };
      });
    },
    async () => [...(getLocalStore().chat.get(`${brandId}:${channel}`) ?? [])],
  );
}

let chatSeq = 0;

export async function dbAppendChatMessages(
  brandId: string,
  entries: Array<{
    role: "user" | "agent";
    text: string;
    via?: string;
    model?: string;
    refs?: string[];
    tools?: ToolCallSummary[];
    images?: ChatImageAttachment[];
    actions?: unknown[];
    createdAt?: string;
  }>,
  opts?: { sessionId?: string; channel?: string },
): Promise<void> {
  if (entries.length === 0) return;
  const channel = opts?.channel ?? "copilot";
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const baseMs = Date.now();
      const rows = entries.map((m, i) => ({
        msg_id: crypto.randomUUID(),
        brand_id: brandId,
        session_id: opts?.sessionId ?? "default",
        channel,
        seq: ++chatSeq + i,
        role: m.role,
        text: m.text,
        via: m.via ?? "text",
        model: m.model ?? "",
        payload: JSON.stringify({
          ...(m.refs?.length ? { refs: m.refs } : {}),
          ...(m.tools?.length ? { tools: m.tools } : {}),
          ...(m.images?.length ? { images: m.images } : {}),
          ...(m.actions?.length ? { actions: m.actions } : {}),
        }),
        created_at: m.createdAt ?? new Date(baseMs + i).toISOString(),
      }));
      await chInsert("chat_messages", rows);
    },
    async () => {
      const key = `${brandId}:${channel}`;
      const existing = getLocalStore().chat.get(key) ?? [];
      const next: Message[] = [
        ...existing,
        ...entries.map((m) => ({
          from: m.role === "user" ? ("user" as const) : ("agent" as const),
          text: m.text,
          ...(m.refs?.length ? { refs: m.refs } : {}),
          ...(m.tools?.length ? { tools: m.tools } : {}),
          ...(m.images?.length ? { images: m.images } : {}),
        })),
      ];
      getLocalStore().chat.set(key, next.slice(-200));
    },
  );
}

export async function dbClearChatMessages(brandId: string, channel = "copilot"): Promise<void> {
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      await chCommand(
        `DELETE FROM ${CH_DB}.chat_messages WHERE brand_id = {brandId: String} AND channel = {channel: String}`,
        { brandId, channel },
      );
    },
    async () => {
      getLocalStore().chat.delete(`${brandId}:${channel}`);
    },
  );
}

// --------------------------------------------------------------------------- Events & Telemetry

export async function dbListActivity(brandId: string, limit = 40): Promise<ActivityEntry[]> {
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const rows = await chQuery<{
        actor: string;
        tone: string;
        summary: string;
        payload: string;
        created_at: string;
      }>(
        `SELECT actor, tone, summary, payload, created_at
         FROM ${CH_DB}.events
         WHERE brand_id = {brandId: String} AND event_type = 'activity'
         ORDER BY created_at DESC
         LIMIT {limit: UInt32}`,
        { brandId, limit },
      );
      return rows.map((r) => {
        const tone: Tone = r.tone === "sage" || r.tone === "accent" ? r.tone : "neutral";
        // Preserve friendly seeded timestamps (like "13:40") if stored in payload, else format UTC HH:MM.
        let time = "";
        try {
          const p = JSON.parse(r.payload) as { time?: string };
          if (p.time) time = p.time;
        } catch {
          // Ignore
        }
        if (!time) {
          const iso = r.created_at.includes("T") ? r.created_at : r.created_at.replace(" ", "T") + "Z";
          time = fmtTime(iso);
        }
        return { time, agent: r.actor, text: r.summary, tone };
      });
    },
    async () => (await ensureLocalActivity(brandId)).slice(0, limit),
  );
}

export async function dbLogEvent(opts: {
  brandId: string;
  eventType: "activity" | "brand_revision" | "model_call";
  actor: string;
  tone?: Tone;
  summary: string;
  durationMs?: number;
  ok?: boolean;
  payload?: unknown;
}): Promise<void> {
  if (isLocalFallbackActive()) {
    if (opts.eventType === "activity") {
      appendLocalActivity(opts.brandId, {
        time: fmtTime(new Date().toISOString()),
        agent: opts.actor,
        text: opts.summary,
        tone: opts.tone ?? "neutral",
      });
    }
    return;
  }
  try {
    await chInsert("events", [
      {
        event_id: crypto.randomUUID(),
        brand_id: opts.brandId,
        event_type: opts.eventType,
        actor: opts.actor,
        tone: opts.tone ?? "neutral",
        summary: opts.summary,
        duration_ms: Math.max(0, Math.round(opts.durationMs ?? 0)),
        ok: opts.ok === false ? 0 : 1,
        payload: JSON.stringify(opts.payload ?? {}),
        created_at: new Date().toISOString(),
      },
    ]);
  } catch (err) {
    getLocalStore().chOfflineUntil = Date.now() + OFFLINE_RETRY_MS;
    if (opts.eventType === "activity") {
      appendLocalActivity(opts.brandId, {
        time: fmtTime(new Date().toISOString()),
        agent: opts.actor,
        text: opts.summary,
        tone: opts.tone ?? "neutral",
      });
    } else {
      console.error("[clickhouse] failed to log event:", err instanceof Error ? err.message : err);
    }
  }
}

// --------------------------------------------------------------------------- Binary Files

async function readLocalSourceBinary(fileKey: string): Promise<{ data: Buffer; contentType: string } | null> {
  const slashIdx = fileKey.indexOf("/");
  if (slashIdx <= 0) return null;
  const brandId = fileKey.slice(0, slashIdx);
  const sourceKey = fileKey.slice(slashIdx + 1);
  const discovered = await getLocalBrandIndex();
  const entry = discovered.get(brandId);
  if (!entry?.brandRoot) return null;
  const src = entry.brand.onboarding.sources.find((s) => (s.sha256 || s.name) === sourceKey || s.name === sourceKey);
  if (!src) return null;
  const docsDir = path.resolve(/*turbopackIgnore: true*/ entry.brandRoot, "documents");
  const safeBase = path.basename(src.name);
  if (safeBase !== src.name) return null;
  const hit = await findLocalDocument(docsDir, safeBase);
  if (!hit || !path.resolve(hit).startsWith(docsDir + path.sep)) return null;
  const data = await fs.readFile(/*turbopackIgnore: true*/ hit).catch(() => null);
  if (!data) return null;
  const ext = path.extname(hit).toLowerCase();
  const contentType = ext === ".pdf" ? "application/pdf" : ext === ".png" ? "image/png" : "application/octet-stream";
  return { data, contentType };
}

export async function dbSaveFile(
  scope: string,
  fileKey: string,
  data: Uint8Array | Buffer | string,
  contentType = "application/octet-stream",
): Promise<void> {
  const buf = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const nowMs = Date.now();
      await chInsert("files", [
        {
          scope,
          file_key: fileKey,
          content_type: contentType,
          size_bytes: buf.byteLength,
          updated_at: new Date(nowMs).toISOString(),
          updated_ms: nowMs,
          is_deleted: 0,
          data_base64: buf.toString("base64"),
        },
      ]);
    },
    async () => {
      getLocalStore().files.set(`${scope}:${fileKey}`, { data: buf, contentType });
    },
  );
}

export async function dbReadFile(
  scope: string,
  fileKey: string,
): Promise<{ data: Buffer; contentType: string } | null> {
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const rows = await chQuery<{ data_base64: string; content_type: string }>(
        `SELECT data_base64, content_type FROM ${CH_DB}.files FINAL
         WHERE scope = {scope: String} AND file_key = {fileKey: String} AND is_deleted = 0
         LIMIT 1`,
        { scope, fileKey },
      );
      const r = rows[0];
      if (!r) return null;
      return {
        data: Buffer.from(r.data_base64, "base64"),
        contentType: r.content_type || "application/octet-stream",
      };
    },
    async () => {
      const cached = getLocalStore().files.get(`${scope}:${fileKey}`);
      if (cached) return cached;
      if (scope === "source") return readLocalSourceBinary(fileKey);
      return null;
    },
  );
}

export async function dbHasFile(scope: string, fileKey: string): Promise<boolean> {
  return withClickHouseFallback(
    async () => {
      await ensureSeeded();
      const rows = await chQuery<{ ok: number }>(
        `SELECT 1 AS ok FROM ${CH_DB}.files FINAL
         WHERE scope = {scope: String} AND file_key = {fileKey: String} AND is_deleted = 0
         LIMIT 1`,
        { scope, fileKey },
      );
      return rows.length > 0;
    },
    async () => {
      if (getLocalStore().files.has(`${scope}:${fileKey}`)) return true;
      if (scope === "source") return (await readLocalSourceBinary(fileKey)) !== null;
      return false;
    },
  );
}
