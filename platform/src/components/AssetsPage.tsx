import { useState } from "react";
import { contrast, isHex } from "@/lib/brand";
import type { GeneratedVisual } from "@/lib/demo";
import type { AssetKind } from "@/lib/image-gen";
import type { MasterBrand } from "@/lib/types";
import type { OpenEditor } from "./Dashboard";
import { ImagePreview, isImageRef } from "./ImagePreview";

const MARKS: [string, "logo_light" | "logo_dark" | "favicon"][] = [
  ["Logo (light)", "logo_light"],
  ["Logo (dark)", "logo_dark"],
  ["Favicon", "favicon"],
];

const STATUS_CLS: Record<GeneratedVisual["status"], string> = {
  Published: "tag tag-accent-2",
  Draft: "tag tag-neutral",
  Generating: "tag tag-accent",
  Error: "tag tag-accent",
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
          <div className="sync-line">Logos, imagery and generated visuals every agent can use</div>
          <h1>Assets</h1>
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
              <div key={k} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {busy ? (
                  <div className="mark-slot" data-empty={false}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <span className="thinking-spinner" /> Generating…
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
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <b style={{ fontSize: 13, flex: 1 }}>{label}</b>
                  <button
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => onGenerate("", k)}
                  >
                    {busy ? "Generating…" : "Generate"}
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => onEdit(`visuals.assets.${k}`, label)}>
                    {v ? "Edit" : "URL"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div className="panel-title">Generate with Google Image AI</div>
          <span className="tag tag-neutral">Nano Banana Pro · Gemini 3 Pro Image</span>
        </div>

        <div className="chips" style={{ gap: 6 }}>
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
          style={{ maxWidth: 760 }}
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
            className="btn btn-dark"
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
                  ? "var(--color-text)"
                  : isHex(t.bg)
                    ? "#FFFFFF"
                    : "var(--color-neutral-700)";
              const imgSrc = t.imageUrl || (isImageRef(t.prompt) ? t.prompt : undefined);
              return (
                <div key={t.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {imgSrc && t.status !== "Generating" && t.status !== "Error" ? (
                    <ImagePreview
                      src={imgSrc}
                      alt={t.title}
                      badge={t.status}
                      darkBg={/logo_dark/i.test(imgSrc)}
                      className="visual-preview"
                    />
                  ) : (
                    <div className="visual" style={{ background: t.bg, color: fg, opacity: t.status === "Generating" ? 0.65 : 1 }}>
                      {t.status === "Generating" ? (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <span className="thinking-spinner" /> Generating…
                        </span>
                      ) : t.status === "Error" ? (
                        <span style={{ padding: 12, textAlign: "center", color: "var(--color-accent-800)" }}>
                          {t.error || "Generation failed"}
                        </span>
                      ) : (
                        "Image placeholder"
                      )}
                    </div>
                  )}
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <b className="ellipsis" style={{ fontSize: 13, flex: 1 }}>{t.title}</b>
                    <span className={STATUS_CLS[t.status]}>{t.status}</span>
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {t.prompt}
                    {t.model ? ` · ${t.model}` : ""}
                  </div>
                  {imgSrc && t.status !== "Generating" && (
                    <div className="chips" style={{ gap: 6 }}>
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
                            {active ? `✓ ${btnLabel}` : btnLabel}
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
          <div className="muted" style={{ fontSize: 13 }}>No generated visuals yet.</div>
        )}
      </section>
    </div>
  );
}
