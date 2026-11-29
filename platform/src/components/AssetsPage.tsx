import { Check, Images, Layers, Link2, PenLine, Plus, Sparkle, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { contrast, isHex } from "@/lib/brand";
import type { GeneratedVisual } from "@/lib/demo";
import type { AssetKind } from "@/lib/image-gen";
import type { BackgroundImageAsset, BrandV2Patch, MasterBrand } from "@/lib/types";
import type { OpenEditor } from "./Dashboard";
import { Icon } from "./Icon";
import { ImagePreview, isImageRef } from "./ImagePreview";
import { EmptyGlyph } from "./Illustrations";

type SaveV2Patch = (v2Patch: BrandV2Patch, summary?: string, actor?: string) => Promise<MasterBrand | null>;

const MARKS: [string, "logo_light" | "logo_dark" | "favicon"][] = [
  ["Logo (light)", "logo_light"],
  ["Logo (dark)", "logo_dark"],
  ["Favicon", "favicon"],
];

const STATUS_CLS: Record<GeneratedVisual["status"], string> = {
  Published: "tag tag-accent-2",
  Draft: "tag tag-neutral",
  Generating: "tag tag-purple",
  Error: "tag tag-red",
};

const EMPTY_BG_ASSET: BackgroundImageAsset = {
  asset_id: "",
  url: "",
  category: "hero_photo",
  title: "",
  alt_text: "",
  aspect_ratio: "16:9",
  dominant_surface: "light",
  recommended_contexts: [],
  overlay_scrim_rule: "",
  provenance: "brand_studio",
};

function slugAsset(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36) || `asset-${Date.now()}`
  );
}

interface Props {
  brand: MasterBrand;
  generated: GeneratedVisual[];
  generatingKinds: Record<AssetKind, number>;
  onGenerate: (prompt: string, kind?: AssetKind) => void;
  onAssignAsset: (slot: "logo_light" | "logo_dark" | "favicon", url: string, label: string) => void;
  onEdit: OpenEditor;
  onSaveV2Patch: SaveV2Patch;
}

export function AssetsPage({
  brand,
  generated,
  generatingKinds,
  onGenerate,
  onAssignAsset,
  onEdit,
  onSaveV2Patch,
}: Props) {
  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState<AssetKind>("visual");

  const [bgAssets, setBgAssets] = useState<BackgroundImageAsset[]>(
    () => brand.visuals.assets.background_images ?? [],
  );
  const [editingBgIdx, setEditingBgIdx] = useState<number | "new" | null>(null);
  const [bgDraft, setBgDraft] = useState<BackgroundImageAsset>(EMPTY_BG_ASSET);
  const [ctxInput, setCtxInput] = useState("");
  const [savingBg, setSavingBg] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    setBgAssets(brand.visuals.assets.background_images ?? []);
  }, [brand]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  };

  const a = brand.visuals.assets;
  const missing = MARKS.filter(([, k]) => !a[k]).length;
  const packBusy =
    generatingKinds.hero_image > 0 || generatingKinds.logo_light > 0 || generatingKinds.logo_dark > 0;

  const seenUrls = new Set(generated.map((g) => g.imageUrl).filter(Boolean));
  const fromFile: GeneratedVisual[] = [...new Set([...a.hero_images, ...a.generated_assets])]
    .filter((ref) => !seenUrls.has(ref))
    .map((ref, i) => ({
      id: -1 - i,
      title: ref.split("/").pop() || ref,
      prompt: ref,
      imageUrl: isImageRef(ref) ? ref : undefined,
      bg: "var(--color-neutral-200)",
      status: "Published",
    }));
  const tiles = [...generated, ...fromFile];

  const submit = () => {
    if (!prompt.trim() && kind === "visual") return;
    onGenerate(prompt.trim(), kind);
    setPrompt("");
  };

  const generateStarterPack = () => {
    const photoStyle = brand.visuals.grammar?.photography?.lighting_style ?? "high-craft studio daylight";
    const heroPrompt = `Signature editorial hero visual for ${brand.identity.name}${brand.identity.tagline ? ` — ${brand.identity.tagline}` : ""}, ${photoStyle}, crisp uncluttered area for headline.`;
    onGenerate(heroPrompt, "hero_image");
    onGenerate(`Crisp vector-style primary wordmark & emblem for ${brand.identity.name} on light surface`, "logo_light");
    onGenerate(`High-contrast inverted vector-style logo lockup for ${brand.identity.name} on dark surface`, "logo_dark");
    showToast("Started Starter Visual Pack (Hero + Light & Dark Logos)");
  };

  const openNewBg = (presetUrl = "", presetTitle = "") => {
    setBgDraft({
      ...EMPTY_BG_ASSET,
      url: presetUrl,
      title: presetTitle,
      asset_id: presetTitle ? slugAsset(presetTitle) : "",
    });
    setCtxInput("");
    setEditingBgIdx("new");
  };

  const openEditBg = (idx: number) => {
    setBgDraft(structuredClone(bgAssets[idx]));
    setCtxInput("");
    setEditingBgIdx(idx);
  };

  const saveBgAsset = async () => {
    const url = bgDraft.url.trim();
    if (!url) return;
    const title = bgDraft.title?.trim() || url.split("/").pop() || "Brand asset";
    const item: BackgroundImageAsset = {
      ...bgDraft,
      asset_id: bgDraft.asset_id.trim() || slugAsset(title),
      url,
      title,
      alt_text: bgDraft.alt_text?.trim() || undefined,
      overlay_scrim_rule: bgDraft.overlay_scrim_rule?.trim() || undefined,
    };
    const next =
      editingBgIdx === "new"
        ? [...bgAssets, item]
        : bgAssets.map((entry, i) => (i === editingBgIdx ? item : entry));
    setBgAssets(next);
    setEditingBgIdx(null);
    setSavingBg(true);
    const saved = await onSaveV2Patch(
      { visuals: { assets: { background_images: next } } },
      `updated structured visual assets (${next.length} items).`,
    );
    setSavingBg(false);
    if (saved) showToast(`Saved structured asset "${title}"`);
  };

  const deleteBgAsset = async (idx: number) => {
    const next = bgAssets.filter((_, i) => i !== idx);
    setBgAssets(next);
    if (editingBgIdx === idx) setEditingBgIdx(null);
    setSavingBg(true);
    const saved = await onSaveV2Patch(
      { visuals: { assets: { background_images: next } } },
      `removed structured visual asset (${next.length} remaining).`,
    );
    setSavingBg(false);
    if (saved) showToast("Removed structured asset");
  };

  const addContextChip = () => {
    const v = ctxInput.trim();
    if (!v) return;
    const cur = bgDraft.recommended_contexts ?? [];
    if (!cur.includes(v)) {
      setBgDraft({ ...bgDraft, recommended_contexts: [...cur, v] });
    }
    setCtxInput("");
  };

  return (
    <div className="page" data-screen-label="Assets">
      <section className="page-head">
        <div>
          <h1>Assets</h1>
          <div className="page-sub">Logos, imagery and structured background assets every agent can use</div>
        </div>
        <button
          type="button"
          className="btn btn-accent"
          disabled={packBusy}
          onClick={generateStarterPack}
        >
          <Icon icon={Sparkle} size={14} /> {packBusy ? "Generating Pack…" : "Generate Starter Visual Pack"}
        </button>
      </section>

      {toast && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <span className="bb-toast">
            <Check size={12} /> {toast}
          </span>
        </div>
      )}

      <section className="panel">
        <div className="panel-head">
          <div className="panel-title">Brand marks</div>
          {missing > 0 && <span className="tag tag-accent">{missing} missing</span>}
          <span className="end muted" style={{ fontSize: 12 }}>Starter pack generates hero photo + light &amp; dark lockups</span>
        </div>
        <div className="mark-grid">
          {MARKS.map(([label, k]) => {
            const v = a[k];
            const busy = generatingKinds[k] > 0;
            return (
              <div key={k} className="mark-cell">
                {busy ? (
                  <div className="mark-slot mark-slot-busy" data-empty={false}>
                    <span className="tag tag-purple busy-pill">
                      <span className="loading-line">
                        <span className="thinking-spinner" /> Generating…
                      </span>
                    </span>
                  </div>
                ) : v && isImageRef(v) ? (
                  <ImagePreview
                    src={v}
                    alt={label}
                    darkBg={k === "logo_dark"}
                    className="mark-preview"
                  />
                ) : (
                  <div className="mark-slot" data-empty={!v}>
                    {v ?? "Not found on any source"}
                  </div>
                )}
                <div className="mark-cell-foot">
                  <b className="ellipsis">{label}</b>
                  {/* one pair, one weight: two 24px ghost actions with leading glyphs; the group's trailing padding is
                      pulled back so "Edit" ends on the stage's right edge */}
                  <span className="mark-actions">
                  <button
                    className="btn btn-ghost btn-xs"
                    disabled={busy}
                    onClick={() => onGenerate("", k)}
                  >
                    <Icon icon={Sparkle} size={12} />
                    {busy ? "Generating…" : "Generate"}
                  </button>
                  <button className="btn btn-ghost btn-xs" onClick={() => onEdit(`visuals.assets.${k}`, label)}>
                    <Icon icon={v ? PenLine : Link2} size={12} />
                    {v ? "Edit" : "URL"}
                  </button>
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Structured Background & Visual Assets (v2 background_images[]) */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Layers size={15} />
              <span className="panel-title">Structured Background &amp; Visual Assets</span>
              <span className="tag tag-neutral">{bgAssets.length}</span>
            </div>
            <div className="bb-section-sub">
              Curated hero photos, patterns, and diagrams with surface contrast, scrim rules, and recommended placement slots.
            </div>
          </div>
          <button type="button" className="btn btn-dark btn-sm" onClick={() => openNewBg()} disabled={savingBg}>
            <Plus size={13} /> Add asset metadata
          </button>
        </div>

        {editingBgIdx !== null && (
          <div className="bb-card bb-card-white" style={{ gap: 12 }}>
            <div className="eyebrow">
              {editingBgIdx === "new" ? "New structured asset" : "Edit structured asset"}
            </div>
            <div className="bb-form-grid">
              <div className="field">
                <label>Title</label>
                <input
                  className="input bb-input-rect"
                  value={bgDraft.title ?? ""}
                  placeholder="e.g. Precision CNC Studio Hero"
                  onChange={(e) => setBgDraft({ ...bgDraft, title: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Image URL / path *</label>
                <input
                  className="input bb-input-rect mono"
                  value={bgDraft.url}
                  placeholder="/generated/... or /outputs/assets/..."
                  onChange={(e) => setBgDraft({ ...bgDraft, url: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Category</label>
                <select
                  className="input bb-input-rect"
                  value={bgDraft.category ?? "hero_photo"}
                  onChange={(e) => setBgDraft({ ...bgDraft, category: e.target.value })}
                >
                  <option value="hero_photo">Hero photo</option>
                  <option value="background_photo">Background photo</option>
                  <option value="background_pattern">Background pattern</option>
                  <option value="surface_texture">Surface texture</option>
                  <option value="technical_diagram">Technical diagram</option>
                  <option value="metrology_photo">Product / detail photo</option>
                </select>
              </div>
              <div className="field">
                <label>Dominant surface</label>
                <select
                  className="input bb-input-rect"
                  value={bgDraft.dominant_surface ?? "light"}
                  onChange={(e) => setBgDraft({ ...bgDraft, dominant_surface: e.target.value })}
                >
                  <option value="light">Light (dark text safe)</option>
                  <option value="dark">Dark (light text safe)</option>
                  <option value="neutral">Neutral</option>
                </select>
              </div>
              <div className="field">
                <label>Aspect ratio</label>
                <input
                  className="input bb-input-rect mono"
                  value={bgDraft.aspect_ratio ?? "16:9"}
                  placeholder="16:9, 4:3, 1:1"
                  onChange={(e) => setBgDraft({ ...bgDraft, aspect_ratio: e.target.value })}
                />
              </div>
            </div>
            <div className="field">
              <label>Overlay scrim rule</label>
              <input
                className="input bb-input-rect"
                value={bgDraft.overlay_scrim_rule ?? ""}
                placeholder="e.g. Place text in left 40% over solid #FFFFFF 90% panel (no gradient scrim)"
                onChange={(e) => setBgDraft({ ...bgDraft, overlay_scrim_rule: e.target.value })}
              />
            </div>
            <div className="field">
              <label>Recommended contexts (Enter to add)</label>
              <div className="list-input" style={{ background: "var(--color-neutral-200)", borderRadius: 12 }}>
                {(bgDraft.recommended_contexts ?? []).map((ctx, idx) => (
                  <span className="pill" key={`${ctx}-${idx}`}>
                    {ctx}
                    <button
                      type="button"
                      className="plain"
                      onClick={() =>
                        setBgDraft({
                          ...bgDraft,
                          recommended_contexts: (bgDraft.recommended_contexts ?? []).filter((_, i) => i !== idx),
                        })
                      }
                    >
                      ×
                    </button>
                  </span>
                ))}
                <input
                  value={ctxInput}
                  placeholder="e.g. hero_title slide, web landing showcase, datasheet header…"
                  onChange={(e) => setCtxInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addContextChip();
                    }
                  }}
                />
              </div>
            </div>
            <div className="inline-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditingBgIdx(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-dark btn-sm"
                disabled={savingBg || !bgDraft.url.trim()}
                onClick={() => void saveBgAsset()}
              >
                {savingBg ? "Saving…" : "Save asset"}
              </button>
            </div>
          </div>
        )}

        {bgAssets.length > 0 ? (
          <div className="bb-cards-grid">
            {bgAssets.map((item, idx) => (
              <article className="bb-card" key={`${item.asset_id}-${idx}`}>
                {isImageRef(item.url) && (
                  <ImagePreview
                    src={item.url}
                    alt={item.title || item.asset_id}
                    darkBg={item.dominant_surface === "dark"}
                    className="visual-preview"
                  />
                )}
                <div className="bb-card-head">
                  <div style={{ minWidth: 0 }}>
                    <div className="bb-card-title">{item.title || item.asset_id}</div>
                    <div className="chips" style={{ marginTop: 5 }}>
                      {item.category && <span className="tag tag-neutral">{item.category.replace(/_/g, " ")}</span>}
                      {item.dominant_surface && (
                        <span className={item.dominant_surface === "dark" ? "tag tag-outline" : "tag tag-accent-2"}>
                          surface: {item.dominant_surface}
                        </span>
                      )}
                      {item.aspect_ratio && <span className="tag tag-neutral mono">{item.aspect_ratio}</span>}
                    </div>
                  </div>
                  <div className="bb-actions" style={{ gap: 2, flexWrap: "nowrap" }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Edit ${item.title || item.asset_id}`}
                      onClick={() => openEditBg(idx)}
                    >
                      <Icon icon={PenLine} size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Delete ${item.title || item.asset_id}`}
                      onClick={() => void deleteBgAsset(idx)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {item.overlay_scrim_rule && (
                  <div className="bb-sub-block">
                    <span className="eyebrow">Overlay &amp; scrim rule</span>
                    <p style={{ fontSize: 12, color: "var(--color-neutral-800)", lineHeight: 1.4 }}>
                      {item.overlay_scrim_rule}
                    </p>
                  </div>
                )}

                {(item.recommended_contexts?.length ?? 0) > 0 && (
                  <div className="bb-sub-block">
                    <span className="eyebrow">Recommended contexts</span>
                    <div className="chips">
                      {(item.recommended_contexts ?? []).map((ctx, i) => (
                        <span className="tag tag-neutral tag-sm" key={i}>
                          {ctx}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="bb-empty">
            <span>
              No structured background_images metadata yet. Generate a Starter Visual Pack or register an asset with scrim &amp; surface rules.
            </span>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <div className="panel-title">Generate with Google Image AI</div>
          <span className="tag tag-neutral">Nano Banana Pro · Gemini 3 Pro Image</span>
        </div>

        <div className="seg">
          {(
            [
              ["visual", "Brand visual"],
              ["hero_image", "Hero image (16:9)"],
              ["logo_light", "Logo (light)"],
              ["logo_dark", "Logo (dark)"],
              ["favicon", "Favicon"],
            ] as [AssetKind, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className="plain scope"
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
            >
              {label}
            </button>
          ))}
        </div>

        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            className="input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              kind === "visual"
                ? `Describe a visual — it will use ${brand.identity.name}’s palette`
                : `Optional style notes for ${brand.identity.name}’s ${kind.replace("_", " ")} (e.g. geometric monogram, studio daylight)`
            }
            aria-label="Visual prompt"
          />
          <button
            type="submit"
            className="btn btn-accent"
            disabled={kind === "visual" && !prompt.trim()}
          >
            Generate
          </button>
        </form>

        {tiles.length > 0 ? (
          <div className="tile-gallery">
            {tiles.map((t) => {
              const fg =
                isHex(t.bg) && contrast(t.bg, "#FFFFFF") < 3
                  ? "var(--text)"
                  : isHex(t.bg)
                    ? "#FFFFFF"
                    : "var(--text-3)";
              const imgSrc = t.imageUrl || (isImageRef(t.prompt) ? t.prompt : undefined);
              const alreadyCatalogued = imgSrc ? bgAssets.some((b) => b.url === imgSrc) : false;
              return (
                <div key={t.id} className="gallery-cell">
                  {imgSrc && t.status !== "Generating" && t.status !== "Error" ? (
                    <ImagePreview
                      src={imgSrc}
                      alt={t.title}
                      badge={t.status}
                      darkBg={/logo_dark/i.test(imgSrc)}
                      className="visual-preview"
                    />
                  ) : (
                    <div
                      className={`visual${t.status === "Generating" ? " visual-busy" : ""}${t.status === "Error" ? " visual-failed" : ""}`}
                      style={{ background: t.bg, color: fg }}
                    >
                      {t.status === "Generating" ? (
                        <span className="tag tag-purple busy-pill">
                          <span className="loading-line">
                            <span className="thinking-spinner" /> Generating…
                          </span>
                        </span>
                      ) : t.status === "Error" ? (
                        <span className="visual-error">
                          <span className="error-tile"><Icon icon={TriangleAlert} size={14} /></span>
                          {t.error || "Generation failed"}
                        </span>
                      ) : (
                        "Image placeholder"
                      )}
                    </div>
                  )}
                  <div className="gallery-cell-head">
                    <b className="ellipsis">{t.title}</b>
                    <span className={STATUS_CLS[t.status]}>{t.status}</span>
                  </div>
                  <div className="muted gallery-cell-prompt">
                    {t.prompt}
                    {t.model ? ` · ${t.model}` : ""}
                  </div>
                  {imgSrc && t.status !== "Generating" && (
                    <div className="chips chips-tight assign-chips">
                      {(
                        [
                          ["logo_light", "Light logo", "Logo"],
                          ["logo_dark", "Dark logo", "Logo (dark)"],
                          ["favicon", "Favicon", "Favicon"],
                        ] as const
                      ).map(([slot, btnLabel, fieldLabel]) => {
                        const active = a[slot] === imgSrc;
                        return (
                          <button
                            key={slot}
                            type="button"
                            className="plain scope"
                            aria-pressed={active}
                            onClick={() => onAssignAsset(slot, imgSrc, fieldLabel)}
                          >
                            <Icon icon={active ? Check : Plus} size={active ? 10 : 12} />
                            {btnLabel}
                          </button>
                        );
                      })}
                      {!alreadyCatalogued && (
                        <button
                          type="button"
                          className="plain scope"
                          onClick={() => openNewBg(imgSrc, t.title)}
                        >
                          + Background catalog
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty-line"><EmptyGlyph icon={Images} />No generated visuals yet.</div>
        )}
      </section>
    </div>
  );
}
