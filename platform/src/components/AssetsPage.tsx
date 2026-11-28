import { useState } from "react";
import { contrast, isHex } from "@/lib/brand";
import type { GeneratedVisual } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import type { OpenEditor } from "./Dashboard";

const MARKS: [string, "logo_light" | "logo_dark" | "favicon"][] = [
  ["Logo (light)", "logo_light"],
  ["Logo (dark)", "logo_dark"],
  ["Favicon", "favicon"],
];

const isImageRef = (v: string) => /^(https?:|data:image\/|\/)/.test(v);
const STATUS_CLS: Record<GeneratedVisual["status"], string> = { Published: "tag tag-accent-2", Draft: "tag tag-neutral", Generating: "tag tag-accent" };

interface Props {
  brand: MasterBrand;
  generated: GeneratedVisual[];
  onGenerate: (prompt: string) => void;
  onEdit: OpenEditor;
}

export function AssetsPage({ brand, generated, onGenerate, onEdit }: Props) {
  const [prompt, setPrompt] = useState("");
  const a = brand.visuals.assets;
  const missing = MARKS.filter(([, k]) => !a[k]).length;
  // Visuals already in the brand file come first; the ones made here follow.
  const fromFile: GeneratedVisual[] = a.generated_assets.map((ref, i) => ({ id: -1 - i, title: ref.split("/").pop() || ref, prompt: ref, bg: "var(--color-neutral-200)", status: "Published" }));
  const tiles = [...generated, ...fromFile];

  const submit = () => {
    if (!prompt.trim()) return;
    onGenerate(prompt.trim());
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
            return (
              <div key={k} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="mark-slot" data-empty={!v}>
                  {v && isImageRef(v) ? <img src={v} alt={label} /> : (v ?? "Not found on any source")}
                </div>
                <div style={{ display: "flex", alignItems: "center" }}>
                  <b style={{ fontSize: 13, flex: 1 }}>{label}</b>
                  <button className="btn btn-ghost btn-sm" onClick={() => onEdit(`visuals.assets.${k}`, label)}>{v ? "Replace" : "Add"}</button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div className="panel-title">Generated</div>
          <span className="tag tag-neutral">Nano Banana</span>
        </div>
        <form className="composer" style={{ maxWidth: 720 }} onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <input className="input" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={`Describe a visual — it will use ${brand.identity.name}’s palette`} aria-label="Visual prompt" />
          <button type="submit" className="btn btn-dark">Generate</button>
        </form>
        {tiles.length > 0 ? (
          <div className="tile-gallery">
            {tiles.map((t) => {
              const fg = isHex(t.bg) && contrast(t.bg, "#FFFFFF") < 3 ? "var(--color-text)" : isHex(t.bg) ? "#FFFFFF" : "var(--color-neutral-700)";
              return (
                <div key={t.id} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div className="visual" style={{ background: t.bg, color: fg, opacity: t.status === "Generating" ? 0.6 : 1 }}>
                    {t.status === "Generating" ? "Generating…" : isImageRef(t.prompt) ? <img src={t.prompt} alt={t.title} /> : "Image placeholder"}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <b className="ellipsis" style={{ fontSize: 13, flex: 1 }}>{t.title}</b>
                    <span className={STATUS_CLS[t.status]}>{t.status}</span>
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>{t.prompt}</div>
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
