import { Check, Images, Info, Link2, PenLine, Plus, Sparkle, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { contrast, isHex } from "@/lib/brand";
import type { GeneratedVisual } from "@/lib/demo";
import type { AssetKind } from "@/lib/image-gen";
import type { MasterBrand } from "@/lib/types";
import type { OpenEditor } from "./Dashboard";
import { Icon } from "./Icon";
import { ImagePreview, isImageRef } from "./ImagePreview";
import { EmptyGlyph } from "./Illustrations";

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

interface Props {
  brand: MasterBrand;
  generated: GeneratedVisual[];
  generatingKinds: Record<AssetKind, number>;
  onGenerate: (prompt: string, kind?: AssetKind) => void;
  onAssignAsset: (slot: "logo_light" | "logo_dark" | "favicon", url: string, label: string) => void;
  onEdit: OpenEditor;
}

export function AssetsPage({ brand, generated, generatingKinds, onGenerate, onAssignAsset, onEdit }: Props) {
  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState<AssetKind>("visual");
  const a = brand.visuals.assets;
  const missing = MARKS.filter(([, k]) => !a[k]).length;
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

  return (
    <div className="page" data-screen-label="Assets">
      <section className="page-head">
        <div>
          <h1>Assets</h1>
          <div className="page-sub">Logos, imagery and generated visuals every agent can use</div>
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div className="panel-title">Brand marks</div>
          {missing > 0 && <span className="tag tag-accent">{missing} missing</span>}
        </div>
        <div className="mark-grid">
          {MARKS.map(([label, k]) => {
            const v = a[k];
            const busy = generatingKinds[k] > 0;
            return (
              <div key={k} className="mark-cell">
                {busy ? (
                  <div className="mark-slot mark-slot-busy" data-empty={false} data-dark={k === "logo_dark" && !!v && isImageRef(v)}>
                    {/* the current mark stays in place (dimmed) while a new one is generated */}
                    {v && isImageRef(v) && <img src={v} alt="" aria-hidden="true" className="mark-slot-ghost" />}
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

      <section className="panel">
        <div className="panel-head">
          <div className="panel-title">Generate with Google Image AI</div>
          {/* the model names are a detail, not chrome: an info glyph with a tooltip */}
          <span
            className="tip end"
            tabIndex={0}
            aria-label="Nano Banana Pro · Gemini 3 Pro Image"
            data-tip="Nano Banana Pro · Gemini 3 Pro Image"
            data-tip-align="end"
          >
            <Icon icon={Info} size={14} />
          </span>
        </div>

        <div className="seg" role="group" aria-label="What to generate">
          {(
            [
              ["visual", "Brand visual"],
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
                : `Optional style notes for ${brand.identity.name}’s ${kind.replace("_", " ")} (e.g. geometric monogram, minimalist)`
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

        {tiles.length > 0 && (
          <div className="gallery-kicker eyebrow eyebrow-count">Generated <span className="count">{tiles.length}</span></div>
        )}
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
              return (
                <div key={t.id} className="gallery-cell">
                  {imgSrc && t.status !== "Generating" && t.status !== "Error" ? (
                    <ImagePreview
                      src={imgSrc}
                      alt={t.title}
                      darkBg={/logo_dark/i.test(imgSrc)}
                      className="visual-preview"
                    />
                  ) : (
                    <div
                      className={`visual${t.status === "Generating" ? " visual-busy" : ""}${t.status === "Error" ? " visual-failed" : ""}`}
                      style={{ background: t.status === "Generating" ? "var(--bg-muted)" : t.bg, color: fg }}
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
                      <span className="assign-label">Use as</span>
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
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty-line"><EmptyGlyph icon={Images} />No generated visuals yet</div>
        )}
      </section>
    </div>
  );
}
