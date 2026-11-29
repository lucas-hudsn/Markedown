"use client";

import { ArrowUpDown, Plus, RefreshCw, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { useMemo, useState } from "react";
import {
  ARTIFACT_CATEGORY_FILTERS,
  classifyArtifactCategory,
  countPendingReviewArtifacts,
  filterAndSortArtifacts,
  type ArtifactCategoryFilter,
  type ArtifactSortOrder,
  type ArtifactStatusFilter,
} from "@/lib/artifacts-filter";
import type { Artifact } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import { ArtifactsTable } from "./ArtifactsTable";
import { ArtifactViewer, type EngineArtifact } from "./ArtifactViewer";
import { useDashboard } from "./Dashboard";
import { docIcon } from "./docIcon";
import { Icon } from "./Icon";

const STATUS_FILTERS: Array<{ id: ArtifactStatusFilter; label: string }> = [
  { id: "all", label: "All statuses" },
  { id: "needs_review", label: "Needs review" },
  { id: "approved", label: "Approved" },
  { id: "draft", label: "Draft" },
];

const SORT_OPTIONS: Array<{ id: ArtifactSortOrder; label: string }> = [
  { id: "newest", label: "Newest" },
  { id: "score_desc", label: "Highest score" },
  { id: "name_asc", label: "Name A–Z" },
];

export function ArtifactsPage({
  brand,
  artifacts,
  onAsk,
}: {
  brand: MasterBrand;
  artifacts: Artifact[];
  onAsk: (q: string) => void;
}) {
  const { refreshArtifacts } = useDashboard();
  const [filter, setFilter] = useState<ArtifactCategoryFilter>("All");
  const [statusFilter, setStatusFilter] = useState<ArtifactStatusFilter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ArtifactSortOrder>("newest");
  const [selected, setSelected] = useState<Artifact | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);

  const counts = useMemo(() => {
    const map: Record<ArtifactCategoryFilter, number> = {
      All: artifacts.length,
      Decks: 0,
      Documents: 0,
      Collateral: 0,
      "Landing Pages": 0,
      Merch: 0,
      Visuals: 0,
      Motion: 0,
    };
    for (const a of artifacts) {
      const cat = classifyArtifactCategory(a as EngineArtifact);
      map[cat] += 1;
    }
    return map;
  }, [artifacts]);

  const pendingReviewCount = useMemo(() => countPendingReviewArtifacts(artifacts), [artifacts]);

  const list = useMemo(
    () =>
      filterAndSortArtifacts(artifacts, {
        category: filter,
        status: statusFilter,
        query,
        sort,
      }),
    [artifacts, filter, statusFilter, query, sort],
  );

  const hasActiveFilters = filter !== "All" || statusFilter !== "all" || query.trim().length > 0;
  const resetFilters = () => {
    setFilter("All");
    setStatusFilter("all");
    setQuery("");
  };

  const avg = artifacts.length ? Math.round(artifacts.reduce((s, a) => s + a.score, 0) / artifacts.length) : 0;

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setSyncNote(null);
    try {
      const fresh = await refreshArtifacts();
      setSyncNote(`Synced ${fresh.length} artifact${fresh.length === 1 ? "" : "s"}`);
      setSelected((cur) => (cur ? fresh.find((x) => x.id === cur.id) ?? cur : null));
    } catch {
      setSyncNote("Refresh failed");
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="page" data-screen-label="Artifacts">
      <section className="page-head">
        <div>
          <div className="sync-line">
            {artifacts.length} artifacts{artifacts.length ? ` · avg. critic score ${avg}` : ""}
            {hasActiveFilters ? ` · showing ${list.length}` : ""}
            {syncNote ? ` · ${syncNote}` : ""}
          </div>
          <h1>Artifacts</h1>
        </div>
        <button className="btn btn-accent" onClick={() => onAsk("Start a new artifact")}>New artifact</button>
      </section>

      <div className="artifacts-controls">
        <div className="artifacts-filter-seg" role="radiogroup" aria-label="Filter artifacts">
          {ARTIFACT_CATEGORY_FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              className="plain artifacts-filter-btn"
              role="radio"
              aria-checked={filter === f}
              onClick={() => setFilter(f)}
            >
              <span>{f}</span>
              {counts[f] > 0 && <span className="artifacts-filter-count">{counts[f]}</span>}
            </button>
          ))}
        </div>

        <div className="artifacts-refresh-wrap">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ background: "var(--color-neutral-100)" }}
            disabled={refreshing}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={13} className={refreshing ? "embed-spin" : undefined} aria-hidden="true" />
            {refreshing ? "Refreshing…" : "Refresh from Engine"}
          </button>
        </div>
      </div>

      <div className="artifacts-toolbar" role="region" aria-label="Search, status, and sort artifacts">
        <div className="artifacts-search-wrap">
          <Search size={14} className="artifacts-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="artifacts-search-input"
            aria-label="Search artifacts"
            placeholder="Search name, type, status, or notes…"
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
          />
          {query && (
            <button
              type="button"
              className="plain artifacts-search-clear"
              aria-label="Clear search"
              onClick={() => setQuery("")}
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="artifacts-status-seg" role="radiogroup" aria-label="Filter by status">
          {STATUS_FILTERS.map((st) => (
            <button
              key={st.id}
              type="button"
              className="plain artifacts-status-btn"
              role="radio"
              aria-checked={statusFilter === st.id}
              onClick={() => setStatusFilter(st.id)}
            >
              <span>{st.label}</span>
              {st.id === "needs_review" && pendingReviewCount > 0 && (
                <span className="artifacts-status-badge" aria-label={`${pendingReviewCount} needing review`}>
                  {pendingReviewCount}
                </span>
              )}
            </button>
          ))}
        </div>

        <label className="artifacts-sort-wrap">
          <ArrowUpDown size={13} aria-hidden="true" />
          <span className="muted">Sort</span>
          <select
            className="artifacts-sort-select"
            aria-label="Sort artifacts"
            value={sort}
            onChange={(ev) => setSort(ev.target.value as ArtifactSortOrder)}
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <section className="panel panel-flush">
        {artifacts.length > 0 && list.length === 0 ? (
          <div className="artifacts-empty-state" role="status">
            <div className="artifacts-empty-ico" aria-hidden="true">
              <SlidersHorizontal size={18} />
            </div>
            <div className="artifacts-empty-title">No matching artifacts</div>
            <p className="artifacts-empty-sub">
              {query.trim()
                ? `Nothing matched “${query.trim()}” under the current category and status filters.`
                : "No artifacts match the active category and status filters."}
            </p>
            <button type="button" className="btn btn-primary btn-sm" onClick={resetFilters}>
              <RotateCcw size={13} aria-hidden="true" /> Reset filters
            </button>
          </div>
        ) : (
          <ArtifactsTable artifacts={list} onOpen={setSelected} onAsk={onAsk} />
        )}
      </section>

      {brand.onboarding.document_plan.length > 0 && (
        <section className="panel panel-flush">
          <div className="panel-head">
            <div className="panel-title">Start from your document plan</div>
          </div>
          {/* the same bordered cells as Brand kit › Document plan; a trailing + says "start one" */}
          <div className="list-cells list-cells-start">
            {brand.onboarding.document_plan.map((d) => (
              <button key={d.id} type="button" className="plain list-row" onClick={() => onAsk(`Generate a ${d.label.toLowerCase()}`)}>
                <Icon icon={docIcon(`${d.id} ${d.label}`)} size={14} />
                <span className="list-row-name">{d.label}</span>
                <span className="meta"><Icon icon={Plus} size={14} /></span>
              </button>
            ))}
          </div>
        </section>
      )}

      {selected && (
        <ArtifactViewer
          artifact={selected}
          brand={brand}
          onClose={() => setSelected(null)}
          onFixWithCopilot={onAsk}
        />
      )}
    </div>
  );
}
