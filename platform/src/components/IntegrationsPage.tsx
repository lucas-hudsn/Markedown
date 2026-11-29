import { useState } from "react";
import {
  CATEGORY_KIND,
  INTEGRATION_CATEGORIES,
  INTEGRATIONS,
  STATUS_LABEL,
  type IntegrationCategory,
} from "@/lib/integrations";
import type { MasterBrand } from "@/lib/types";
import { IntegrationLogo } from "./IntegrationLogos";

const FILTERS: ("All" | IntegrationCategory)[] = ["All", ...INTEGRATION_CATEGORIES];

const count = (f: (typeof FILTERS)[number]) =>
  f === "All" ? INTEGRATIONS.length : INTEGRATIONS.filter((i) => i.category === f).length;

/** Directory of the tools a brand file can be used in. A preview: the list is mock data, nothing connects yet. */
export function IntegrationsPage({ brand }: { brand: MasterBrand }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All");
  const list = INTEGRATIONS.filter((i) => filter === "All" || i.category === filter);
  const name = brand.identity.name;

  return (
    <div className="page" data-screen-label="Integrations">
      <section className="page-head">
        <div>
          <h1>Integrations</h1>
          <div className="page-sub">
            Use the {name} brand file in the tools your team already works in · preview, nothing is connected yet
          </div>
        </div>
      </section>

      <div className="seg integration-filter" role="radiogroup" aria-label="Filter integrations">
        {FILTERS.map((f) => (
          <button key={f} className="plain seg-opt" role="radio" aria-checked={filter === f} onClick={() => setFilter(f)}>
            {f}
            <span className="seg-count">{count(f)}</span>
          </button>
        ))}
      </div>

      <div className="integration-grid">
        {list.map((i) => (
          <article className="integration-card" key={i.id} data-status={i.status}>
            <div className="integration-top">
              <span className="integration-logo">
                <IntegrationLogo id={i.id} size={24} />
              </span>
              <span className={i.status === "in_progress" ? "tag tag-purple" : "tag tag-neutral"}>{STATUS_LABEL[i.status]}</span>
            </div>
            <div className="integration-body">
              <b className="integration-name">{i.name}</b>
              <div className="muted integration-meta">
                {i.vendor} · {CATEGORY_KIND[i.category]}
              </div>
              <p className="integration-desc">{i.description(name)}</p>
            </div>
            <div className="integration-foot">
              <button className="btn btn-raised" disabled title="Not available yet">
                Connect
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
