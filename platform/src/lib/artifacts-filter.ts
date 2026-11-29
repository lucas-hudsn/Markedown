// Pure, testable filtering, classification, status counting, and sorting helpers for Platform Artifacts.

import { artifactCategory, type Artifact, type ArtifactCategory, type ArtifactStatus } from "./demo";

export type ExtendedArtifactCategory =
  | "Decks"
  | "Documents"
  | "Collateral"
  | "Landing Pages"
  | "Merch"
  | "Visuals"
  | "Motion";

export type ArtifactCategoryFilter = "All" | ExtendedArtifactCategory;
export type ArtifactStatusFilter = "all" | "needs_review" | "approved" | "draft";
export type ArtifactSortOrder = "newest" | "score_desc" | "name_asc";

export const ARTIFACT_CATEGORY_FILTERS: ArtifactCategoryFilter[] = [
  "All",
  "Decks",
  "Documents",
  "Collateral",
  "Landing Pages",
  "Merch",
  "Visuals",
  "Motion",
];

/**
 * Minimal artifact shape compatible with Platform `Artifact`, ClickHouse `EngineArtifact`,
 * and engine workflow outputs (which may carry `pipelineType`, `notes`, or raw HITL statuses).
 */
export interface FilterableArtifact extends Omit<Artifact, "status" | "category"> {
  status: ArtifactStatus | string;
  category?: ArtifactCategory | ExtendedArtifactCategory;
  pipelineType?: string | null;
  previewUrl?: string | null;
  runId?: string | null;
  notes?: string | null;
  updatedAt?: string | null;
}

export interface ArtifactFilterOptions {
  category?: ArtifactCategoryFilter;
  status?: ArtifactStatusFilter;
  query?: string;
  sort?: ArtifactSortOrder;
}

/**
 * Maps an artifact to one of the 7 extended Platform artifact categories.
 * Checks explicit `pipelineType` first, then signature heuristics, then fallback `artifactCategory`.
 */
export function classifyArtifactCategory(artifact: FilterableArtifact): ExtendedArtifactCategory {
  const pipeline = (artifact.pipelineType ?? "").toLowerCase();
  if (pipeline === "presentation") return "Decks";
  if (pipeline === "business_document") return "Documents";
  if (pipeline === "sales_collateral") return "Collateral";
  if (pipeline === "landing_page") return "Landing Pages";
  if (pipeline === "merch_pack") return "Merch";
  if (pipeline === "motion_reel") return "Motion";
  if (pipeline === "visual_asset" || pipeline === "brand_svg") return "Visuals";

  const signature = `${artifact.type} ${artifact.designSystemId ?? ""} ${artifact.name}`.toLowerCase();
  if (/\b(landing[\s-]?page|microsite|web[\s-]?page)\b/.test(signature)) return "Landing Pages";
  if (/\b(merch|merch[\s-]?pack|hoodie|tote|mug|apparel|swag|packaging|t-shirt)\b/.test(signature)) return "Merch";
  if (/\b(motion|motion[\s-]?reel|reel|video|veo|animation|voiceover)\b/.test(signature)) return "Motion";
  if (
    /\b(collateral|sales[\s-]?collateral|brochure|flyer|one[\s-]?pager|datasheet|battle[\s-]?card|case[\s-]?study|email[\s-]?signature)\b/.test(
      signature,
    )
  ) {
    return "Collateral";
  }
  if (/\b(deck|slide|slides|pitch|presentation)\b/.test(signature)) return "Decks";
  if (/\b(visual|generated|image|svg|logo|hero|banner|illustration)\b/.test(signature)) return "Visuals";

  return artifact.category ?? artifactCategory(artifact as Artifact);
}

function normalizeStatusToken(status: string | null | undefined): string {
  return String(status ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

/** Returns true when an artifact status indicates pending human review, approval, or required fixes. */
export function isPendingReviewStatus(status: string | null | undefined): boolean {
  const norm = normalizeStatusToken(status);
  if (!norm) return false;
  return (
    norm === "in_review" ||
    norm === "needs_review" ||
    norm === "needs_fixes" ||
    norm === "pending_review" ||
    norm === "review" ||
    norm === "escalated_to_human" ||
    norm === "awaiting_approval" ||
    norm.startsWith("awaiting_")
  );
}

/** Counts artifacts awaiting review or fixes across Platform and Agentic Engine status conventions. */
export function countPendingReviewArtifacts(artifacts: readonly FilterableArtifact[]): number {
  let count = 0;
  for (const artifact of artifacts) {
    if (isPendingReviewStatus(artifact.status)) count += 1;
  }
  return count;
}

export function matchesArtifactStatus(
  status: string | null | undefined,
  filter: ArtifactStatusFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "needs_review") return isPendingReviewStatus(status);
  const norm = normalizeStatusToken(status);
  if (filter === "approved") {
    return norm === "approved" || norm.startsWith("approved_") || norm === "published" || norm === "completed";
  }
  if (filter === "draft") {
    return norm === "draft" || norm.startsWith("draft_");
  }
  return true;
}

function matchesArtifactQuery(artifact: FilterableArtifact, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  const fields = [
    artifact.name,
    artifact.type,
    artifact.designSystemId,
    artifact.pipelineType,
    artifact.status,
    artifact.summary,
    artifact.notes,
  ];
  return fields.some((value) => typeof value === "string" && value.toLowerCase().includes(normalizedQuery));
}

function parseIsoTimestamp(raw: string | null | undefined): number | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Guard against loose Date.parse matches on non-date prose (require date/time punctuation or 4-digit year).
  if (!/(?:\d{4}|\d{1,2}[-/]\d{1,2}|T\d{2}:\d{2})/.test(trimmed)) return null;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseRelativeUpdatedMs(raw: string | null | undefined, nowMs: number): number | null {
  if (!raw || typeof raw !== "string") return null;
  const clean = raw.trim().toLowerCase();
  if (!clean) return null;
  if (clean === "just now" || clean === "now") return nowMs;
  if (clean === "yesterday") return nowMs - 24 * 60 * 60 * 1000;
  if (clean === "last week") return nowMs - 7 * 24 * 60 * 60 * 1000;
  if (clean === "last month") return nowMs - 30 * 24 * 60 * 60 * 1000;

  const match = clean.match(/^(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|month|months)\s+ago$/);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  const unit = match[2];
  if (unit.startsWith("s")) return nowMs - amount * 1000;
  if (unit === "m" || unit.startsWith("min")) return nowMs - amount * 60 * 1000;
  if (unit.startsWith("h")) return nowMs - amount * 60 * 60 * 1000;
  if (unit.startsWith("d")) return nowMs - amount * 24 * 60 * 60 * 1000;
  if (unit.startsWith("w")) return nowMs - amount * 7 * 24 * 60 * 60 * 1000;
  if (unit.startsWith("mo")) return nowMs - amount * 30 * 24 * 60 * 60 * 1000;
  return null;
}

function artifactRecencyMs(artifact: FilterableArtifact, nowMs: number): number | null {
  return (
    parseIsoTimestamp(artifact.updatedAt) ??
    parseIsoTimestamp(artifact.createdAt) ??
    parseIsoTimestamp(artifact.updated) ??
    parseRelativeUpdatedMs(artifact.updated, nowMs)
  );
}

/**
 * Filters artifacts by category, status bucket, and case-insensitive search query,
 * then returns a new sorted array without mutating the input.
 */
export function filterAndSortArtifacts<T extends FilterableArtifact>(
  artifacts: readonly T[],
  opts: ArtifactFilterOptions = {},
): T[] {
  const category = opts.category ?? "All";
  const status = opts.status ?? "all";
  const normalizedQuery = (opts.query ?? "").trim().toLowerCase();
  const sort = opts.sort ?? "newest";

  const indexed: Array<{ item: T; index: number }> = [];
  for (let index = 0; index < artifacts.length; index += 1) {
    const item = artifacts[index];
    if (category !== "All" && classifyArtifactCategory(item) !== category) continue;
    if (!matchesArtifactStatus(item.status, status)) continue;
    if (!matchesArtifactQuery(item, normalizedQuery)) continue;
    indexed.push({ item, index });
  }

  if (sort === "score_desc") {
    indexed.sort((a, b) => {
      const scoreDiff = (b.item.score ?? 0) - (a.item.score ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      const nameDiff = a.item.name.localeCompare(b.item.name, undefined, { sensitivity: "base" });
      return nameDiff !== 0 ? nameDiff : a.index - b.index;
    });
  } else if (sort === "name_asc") {
    indexed.sort((a, b) => {
      const nameDiff = a.item.name.localeCompare(b.item.name, undefined, { sensitivity: "base" });
      return nameDiff !== 0 ? nameDiff : a.index - b.index;
    });
  } else {
    const nowMs = Date.now();
    indexed.sort((a, b) => {
      const ta = artifactRecencyMs(a.item, nowMs);
      const tb = artifactRecencyMs(b.item, nowMs);
      if (ta !== null && tb !== null && ta !== tb) return tb - ta;
      if (ta !== null && tb === null) return -1;
      if (ta === null && tb !== null) return 1;
      return a.index - b.index;
    });
  }

  return indexed.map((entry) => entry.item);
}
