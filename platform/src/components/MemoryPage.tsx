import { paletteName } from "@/lib/brand";
import type { ActivityEntry } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import type { OpenEditor } from "./Dashboard";
import { TONE } from "./Overview";

interface Props {
  brand: MasterBrand;
  /** Rules with an index below this came in the brand file; the rest were added on the platform. */
  fileRuleCount: number;
  paused: Record<number, boolean>;
  onTogglePause: (i: number) => void;
  onEdit: OpenEditor;
  activity: ActivityEntry[];
}

export function MemoryPage({ brand, fileRuleCount, paused, onTogglePause, onEdit, activity }: Props) {
  const ob = brand.onboarding;
  const rules = brand.learned_preferences.presentation_rules;
  const active = rules.filter((_, i) => !paused[i]).length;
  const text = brand.visuals.colors.text_primary;
  const body = brand.visuals.typography.body_font;
  const kpis = [
    ["Active rules", `${active} / ${rules.length}`],
    ["Avoid items", String(ob.avoid.colors.length + ob.avoid.fonts.length)],
    ["Confirmed fields", String(Object.values(ob.field_status).filter((s) => s === "confirmed").length)],
    ["Indexed sources", String(ob.sources.length)],
  ];
  const addRule = () => onEdit(`learned_preferences.presentation_rules.${rules.length}`, "New rule", "");

  return (
    <div className="page" data-screen-label="Memory">
      <section className="page-head">
        <div>
          <div className="sync-line">What every agent remembers about {brand.identity.name} · stored in master_brand.json</div>
          <h1>Memory</h1>
        </div>
        <button className="btn btn-dark" style={{ padding: "10px 18px" }} onClick={addRule}>Add rule</button>
      </section>

      <section className="kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
        {kpis.map(([label, value]) => (
          <div className="kpi" key={label} style={{ padding: "16px 20px" }}>
            <div className="eyebrow">{label}</div>
            <div className="kpi-value" style={{ fontSize: 26 }}>{value}</div>
          </div>
        ))}
      </section>

      <section className="panel" style={{ gap: 0 }}>
        <div className="panel-title" style={{ marginBottom: 10 }}>Rules</div>
        <div className="divided">
          {rules.map((r, i) => {
            const off = !!paused[i];
            return (
              <div className="memory-rule" key={i} style={{ opacity: off ? 0.55 : 1 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{r}</div>
                  <div className="muted" style={{ fontSize: 12 }}>{off ? "Paused — agents ignore this rule" : "Scope: slides & documents"}</div>
                </div>
                <span className="tag tag-neutral">{i < fileRuleCount ? "Onboarding" : "You"}</span>
                <button className="plain switch" role="switch" aria-checked={!off} title={off ? "Resume" : "Pause"} onClick={() => onTogglePause(i)}>
                  <span />
                </button>
                <button className="btn btn-ghost btn-sm" onClick={() => onEdit(`learned_preferences.presentation_rules.${i}`, `Rule ${i + 1}`)}>Edit</button>
              </div>
            );
          })}
          {!rules.length && <div className="muted" style={{ fontSize: 13, padding: "10px 0", borderTop: 0 }}>No rules yet.</div>}
        </div>
      </section>

      <section className="grid-2">
        <div className="panel" style={{ gap: 10 }}>
          <div className="panel-title">Avoid</div>
          <div className="divided">
            {[...new Set(ob.avoid.colors)].map((c, i) => (
              <div className="avoid-row" key={`${c}-${i}`}>
                <span className="dot" style={{ width: 18, height: 18, background: c }} />
                <b>{c}</b>
                <span className="muted" style={{ marginLeft: "auto" }}>Color{text ? ` · use ${paletteName(brand, text) ?? "text color"} ${text}` : ""}</span>
              </div>
            ))}
            {[...new Set(ob.avoid.fonts)].map((f, i) => (
              <div className="avoid-row" key={`${f}-${i}`}>
                <b>{f}</b>
                <span className="muted" style={{ marginLeft: "auto" }}>Font{body ? ` · use ${body}` : ""}</span>
              </div>
            ))}
            {!ob.avoid.colors.length && !ob.avoid.fonts.length && <div className="muted" style={{ fontSize: 13, borderTop: 0 }}>Nothing on the avoid list.</div>}
          </div>
        </div>

        <div className="panel" style={{ gap: 4 }}>
          <div className="panel-title" style={{ marginBottom: 6 }}>Recent learning</div>
          {activity.map((e, i) => (
            <div className="activity-row" key={i}>
              <span className="time">{e.time}</span>
              <span className="dot" style={{ background: TONE[e.tone] }} />
              <div><b>{e.agent}</b> <span style={{ color: "var(--color-neutral-800)" }}>{e.text}</span></div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
