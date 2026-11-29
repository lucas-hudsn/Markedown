import { Ban, BookOpen, Pause, PenLine, Plus } from "lucide-react";
import { paletteName } from "@/lib/brand";
import type { ActivityEntry } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import { ActivityFeed } from "./ActivityFeed";
import type { OpenEditor } from "./Dashboard";
import { Icon } from "./Icon";
import { EmptyGlyph } from "./Illustrations";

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
  // scope and source are said once under the card header; a row only carries a pill where it differs
  const anyFromFile = rules.some((_, i) => i < fileRuleCount);

  return (
    <div className="page" data-screen-label="Memory">
      <section className="page-head">
        <div>
          <h1>Memory</h1>
          <div className="page-sub">What every agent remembers about {brand.identity.name} · stored in <code className="inline-code">master_brand.json</code></div>
        </div>
        <button className="btn btn-raised" onClick={addRule}><Icon icon={Plus} size={14} />Add rule</button>
      </section>

      <section className="kpis">
        {kpis.map(([label, value]) => (
          <div className="kpi" key={label}>
            <div className="eyebrow">{label}</div>
            <div className="kpi-value">{value}</div>
          </div>
        ))}
      </section>

      <section className="panel panel-list">
        <div className="panel-head">
          <div className="panel-title">Rules</div>
          <button className="btn btn-ghost btn-xs end" onClick={addRule}>
            <Icon icon={Plus} size={12} />Add rule
          </button>
        </div>
        {rules.length > 0 && (
          <div className="panel-caption list-caption">
            Scope: slides &amp; documents{anyFromFile ? " · Onboarding" : ""}
          </div>
        )}
        <div className="memory-list">
          {rules.map((r, i) => {
            const off = !!paused[i];
            const own = i >= fileRuleCount;
            return (
              <div className="memory-rule" key={i} data-paused={off} title={off ? "Paused — agents ignore this rule" : undefined}>
                <div className="memory-rule-body" style={{ minWidth: 0 }}>
                  <div className="memory-rule-text">{r}</div>
                </div>
                <button className="btn btn-ghost btn-xs row-reveal memory-rule-edit" onClick={() => onEdit(`learned_preferences.presentation_rules.${i}`, `Rule ${i + 1}`)}>
                  <Icon icon={PenLine} size={12} />Edit
                </button>
                {off ? (
                  <span className="tag tag-neutral memory-rule-state"><Icon icon={Pause} size={10} />Paused</span>
                ) : own ? (
                  <span className="tag tag-neutral memory-rule-state">You</span>
                ) : null}
                <button className="plain switch" role="switch" aria-checked={!off} title={off ? "Resume" : "Pause"} onClick={() => onTogglePause(i)}>
                  <span />
                </button>
              </div>
            );
          })}
          {!rules.length && <div className="empty-line"><EmptyGlyph icon={BookOpen} />No rules yet</div>}
        </div>
      </section>

      <section className="stack">
        <div className="panel panel-list">
          <div className="panel-head"><div className="panel-title">Avoid</div></div>
          <div className="memory-list">
            {[...new Set(ob.avoid.colors)].map((c, i) => (
              <div className="avoid-row" key={`${c}-${i}`}>
                <span className="dot" style={{ width: 16, height: 16, background: c }} />
                <span className="avoid-name mono">{c}</span>
                <span className="muted avoid-meta">Color{text ? ` · use ${paletteName(brand, text) ?? "text color"} ${text}` : ""}</span>
              </div>
            ))}
            {[...new Set(ob.avoid.fonts)].map((f, i) => (
              <div className="avoid-row" key={`${f}-${i}`}>
                <Icon icon={Ban} size={12} className="avoid-icon" />
                <span className="avoid-name">{f}</span>
                <span className="muted avoid-meta">Font{body ? ` · use ${body}` : ""}</span>
              </div>
            ))}
            {!ob.avoid.colors.length && !ob.avoid.fonts.length && <div className="empty-line"><EmptyGlyph icon={Ban} />Nothing on the avoid list</div>}
          </div>
        </div>

        <div className="panel panel-list panel-feed">
          <div className="panel-head"><div className="panel-title">Recent learning</div></div>
          <ActivityFeed entries={activity} />
        </div>
      </section>
    </div>
  );
}
