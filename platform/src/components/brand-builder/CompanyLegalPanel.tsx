"use client";

import { Building2, Check, FileText, Package, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { BrandV2Patch, CompanyProfile, FlagshipOffering, LegalImprint, MasterBrand } from "@/lib/types";

type SaveV2Patch = (v2Patch: BrandV2Patch, summary?: string, actor?: string) => Promise<MasterBrand | null>;

interface Props {
  brand: MasterBrand;
  onSaveV2Patch: SaveV2Patch;
  onAsk: (q: string) => void;
}

const DEFAULT_COMPANY: CompanyProfile = {
  legal_name: "",
  founded_year: null,
  headquarters: "",
  employee_band: "",
  brand_archetype: "",
  brand_values: [],
  certifications: [],
  flagship_offerings: [],
  boilerplate_short: "",
  boilerplate_long: "",
};

const DEFAULT_LEGAL: LegalImprint = {
  street_address: "",
  postal_code: "",
  city: "",
  country: "",
  commercial_register: "",
  managing_directors: [],
  vat_id: "",
  phone: "",
  email_sales: "",
  terms_url: "",
  copyright_template: "",
};

const EMPTY_OFFERING: FlagshipOffering = {
  offering_id: "",
  name: "",
  drawing_or_sku: "",
  materials: [],
  key_specs: [],
  qa_standard: "",
  typical_lead_time: "",
  reference_unit_price: "",
};

function slugOffering(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36) || `offering-${Date.now()}`
  );
}

export function CompanyLegalPanel({ brand, onSaveV2Patch, onAsk }: Props) {
  const [company, setCompany] = useState<CompanyProfile>(() => ({
    ...DEFAULT_COMPANY,
    ...(brand.identity.company_profile ?? {}),
  }));
  const [legal, setLegal] = useState<LegalImprint>(() => ({
    ...DEFAULT_LEGAL,
    ...(brand.identity.legal ?? {}),
  }));

  const [valueInput, setValueInput] = useState("");
  const [certInput, setCertInput] = useState("");
  const [directorInput, setDirectorInput] = useState("");

  const [editingOfferingIdx, setEditingOfferingIdx] = useState<number | "new" | null>(null);
  const [offeringDraft, setOfferingDraft] = useState<FlagshipOffering>(EMPTY_OFFERING);
  const [specInput, setSpecInput] = useState("");

  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);

  useEffect(() => {
    setCompany({ ...DEFAULT_COMPANY, ...(brand.identity.company_profile ?? {}) });
    setLegal({ ...DEFAULT_LEGAL, ...(brand.identity.legal ?? {}) });
  }, [brand]);

  const showToast = (text: string, err = false) => {
    setToast({ text, err });
    window.setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 2800);
  };

  const saveCompany = async (nextCompany = company, summary = "updated company profile & heritage.") => {
    setSaving(true);
    const saved = await onSaveV2Patch({ identity: { company_profile: nextCompany } }, summary);
    setSaving(false);
    if (saved) showToast("Saved company profile");
    else showToast("Failed to save company profile.", true);
  };

  const saveLegal = async (nextLegal = legal) => {
    setSaving(true);
    const saved = await onSaveV2Patch(
      { identity: { legal: nextLegal } },
      "updated legal imprint & commercial footer.",
    );
    setSaving(false);
    if (saved) showToast("Saved legal imprint");
    else showToast("Failed to save legal imprint.", true);
  };

  const openNewOffering = () => {
    setOfferingDraft({ ...EMPTY_OFFERING });
    setSpecInput("");
    setEditingOfferingIdx("new");
  };

  const openEditOffering = (idx: number) => {
    setOfferingDraft(structuredClone(company.flagship_offerings[idx]));
    setSpecInput("");
    setEditingOfferingIdx(idx);
  };

  const saveOffering = async () => {
    const name = offeringDraft.name.trim();
    if (!name) return;
    const item: FlagshipOffering = {
      ...offeringDraft,
      offering_id: offeringDraft.offering_id.trim() || slugOffering(name),
      name,
      drawing_or_sku: offeringDraft.drawing_or_sku?.trim() || undefined,
      qa_standard: offeringDraft.qa_standard?.trim() || undefined,
      typical_lead_time: offeringDraft.typical_lead_time?.trim() || undefined,
      reference_unit_price: offeringDraft.reference_unit_price?.trim() || undefined,
    };
    const nextOfferings =
      editingOfferingIdx === "new"
        ? [...company.flagship_offerings, item]
        : company.flagship_offerings.map((o, i) => (i === editingOfferingIdx ? item : o));
    const nextCompany = { ...company, flagship_offerings: nextOfferings };
    setCompany(nextCompany);
    setEditingOfferingIdx(null);
    await saveCompany(nextCompany, `updated flagship offerings (${nextOfferings.length} items).`);
  };

  const deleteOffering = async (idx: number) => {
    const nextOfferings = company.flagship_offerings.filter((_, i) => i !== idx);
    const nextCompany = { ...company, flagship_offerings: nextOfferings };
    setCompany(nextCompany);
    if (editingOfferingIdx === idx) setEditingOfferingIdx(null);
    await saveCompany(nextCompany, `removed flagship offering (${nextOfferings.length} remaining).`);
  };

  const addSpecToDraft = () => {
    const v = specInput.trim();
    if (!v) return;
    setOfferingDraft({ ...offeringDraft, key_specs: [...offeringDraft.key_specs, v] });
    setSpecInput("");
  };

  const renderedCopyright = (legal.copyright_template || "").replace(
    /\{year\}/gi,
    String(new Date().getUTCFullYear()),
  );

  return (
    <div className="bb-stack">
      {toast && (
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <span className={`bb-toast ${toast.err ? "bb-toast-err" : ""}`}>
            <Check size={12} /> {toast.text}
          </span>
        </div>
      )}

      {/* 1. Company Profile & Boilerplates */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Building2 size={15} />
              <span className="panel-title">Company Profile &amp; Heritage</span>
            </div>
            <div className="bb-section-sub">
              Canonical legal name, archetype, values, certifications, and press/proposal boilerplates.
            </div>
          </div>
          <div className="bb-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                onAsk(
                  `Draft the structured company_profile (brand_archetype, brand_values, certifications, boilerplate_short, boilerplate_long) for ${brand.identity.name} grounded in our sources and save to identity.company_profile.`,
                )
              }
            >
              <Sparkles size={13} /> Draft with Copilot
            </button>
            <button
              type="button"
              className="btn btn-dark btn-sm"
              disabled={saving}
              onClick={() => void saveCompany()}
            >
              {saving ? "Saving…" : "Save company"}
            </button>
          </div>
        </div>

        <div className="bb-form-grid">
          <div className="field">
            <label>Legal entity name</label>
            <input
              className="input bb-input-rect"
              value={company.legal_name}
              placeholder="e.g. Mustermann Präzisionstechnik GmbH"
              onChange={(e) => setCompany({ ...company, legal_name: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Founded year</label>
            <input
              type="number"
              className="input bb-input-rect"
              value={company.founded_year ?? ""}
              placeholder="e.g. 1987"
              onChange={(e) =>
                setCompany({
                  ...company,
                  founded_year: e.target.value ? Number(e.target.value) : null,
                })
              }
            />
          </div>
          <div className="field">
            <label>Headquarters</label>
            <input
              className="input bb-input-rect"
              value={company.headquarters}
              placeholder="e.g. Musterstadt, Germany"
              onChange={(e) => setCompany({ ...company, headquarters: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Employee band</label>
            <input
              className="input bb-input-rect"
              value={company.employee_band ?? ""}
              placeholder="e.g. 50–150 specialists"
              onChange={(e) => setCompany({ ...company, employee_band: e.target.value })}
            />
          </div>
        </div>

        <div className="field">
          <label>Brand archetype</label>
          <input
            className="input bb-input-rect"
            value={company.brand_archetype ?? ""}
            placeholder="e.g. The Master Craftsman & Metrology Engineer"
            onChange={(e) => setCompany({ ...company, brand_archetype: e.target.value })}
          />
        </div>

        <div className="grid-2">
          <div className="field">
            <label>Brand values ({company.brand_values.length})</label>
            <div className="divided" style={{ marginBottom: 8 }}>
              {company.brand_values.map((v, idx) => (
                <div className="rule-row" key={idx} style={{ alignItems: "center", padding: "7px 0" }}>
                  <span style={{ flex: 1, fontSize: 12.5 }}>{v}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      setCompany({
                        ...company,
                        brand_values: company.brand_values.filter((_, i) => i !== idx),
                      })
                    }
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="input bb-input-rect"
                value={valueInput}
                placeholder="Add brand value and press Enter…"
                onChange={(e) => setValueInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && valueInput.trim()) {
                    e.preventDefault();
                    setCompany({ ...company, brand_values: [...company.brand_values, valueInput.trim()] });
                    setValueInput("");
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!valueInput.trim()}
                onClick={() => {
                  if (!valueInput.trim()) return;
                  setCompany({ ...company, brand_values: [...company.brand_values, valueInput.trim()] });
                  setValueInput("");
                }}
              >
                Add
              </button>
            </div>
          </div>

          <div className="field">
            <label>Certifications &amp; standards ({company.certifications.length})</label>
            <div className="list-input" style={{ background: "var(--color-neutral-200)", borderRadius: 12 }}>
              {company.certifications.map((cert, idx) => (
                <span className="pill" key={`${cert}-${idx}`}>
                  {cert}
                  <button
                    type="button"
                    className="plain"
                    aria-label={`Remove ${cert}`}
                    onClick={() =>
                      setCompany({
                        ...company,
                        certifications: company.certifications.filter((_, i) => i !== idx),
                      })
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
              <input
                value={certInput}
                placeholder="e.g. ISO 9001:2015, SOC 2 Type II…"
                onChange={(e) => setCertInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && certInput.trim()) {
                    e.preventDefault();
                    setCompany({ ...company, certifications: [...company.certifications, certInput.trim()] });
                    setCertInput("");
                  }
                }}
              />
            </div>
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <label>Short boilerplate (1–2 sentences)</label>
            <textarea
              className="input bb-textarea"
              value={company.boilerplate_short ?? ""}
              placeholder="Concise company description for slide footers and cover sheets…"
              onChange={(e) => setCompany({ ...company, boilerplate_short: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Long boilerplate (press &amp; RFP annex)</label>
            <textarea
              className="input bb-textarea"
              value={company.boilerplate_long ?? ""}
              placeholder="Full institutional paragraph for proposals and press releases…"
              onChange={(e) => setCompany({ ...company, boilerplate_long: e.target.value })}
            />
          </div>
        </div>
      </section>

      {/* 2. Legal Imprint */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <FileText size={15} />
              <span className="panel-title">Legal Imprint &amp; Commercial Footer</span>
            </div>
            <div className="bb-section-sub">
              Automatically injected into DIN 5008 offers, invoices, business letters, and slide legal footers.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-dark btn-sm"
            disabled={saving}
            onClick={() => void saveLegal()}
          >
            {saving ? "Saving…" : "Save legal imprint"}
          </button>
        </div>

        <div className="bb-form-grid">
          <div className="field">
            <label>Street address</label>
            <input
              className="input bb-input-rect"
              value={legal.street_address ?? ""}
              placeholder="e.g. Musterstraße 1"
              onChange={(e) => setLegal({ ...legal, street_address: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Postal code</label>
            <input
              className="input bb-input-rect"
              value={legal.postal_code ?? ""}
              placeholder="e.g. 12345"
              onChange={(e) => setLegal({ ...legal, postal_code: e.target.value })}
            />
          </div>
          <div className="field">
            <label>City</label>
            <input
              className="input bb-input-rect"
              value={legal.city ?? ""}
              placeholder="e.g. Musterstadt"
              onChange={(e) => setLegal({ ...legal, city: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Country</label>
            <input
              className="input bb-input-rect"
              value={legal.country ?? ""}
              placeholder="e.g. Germany"
              onChange={(e) => setLegal({ ...legal, country: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Commercial register</label>
            <input
              className="input bb-input-rect"
              value={legal.commercial_register ?? ""}
              placeholder="e.g. Amtsgericht Musterstadt HRB 00000"
              onChange={(e) => setLegal({ ...legal, commercial_register: e.target.value })}
            />
          </div>
          <div className="field">
            <label>VAT / Tax ID</label>
            <input
              className="input bb-input-rect mono"
              value={legal.vat_id ?? ""}
              placeholder="e.g. DE000000000"
              onChange={(e) => setLegal({ ...legal, vat_id: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Phone</label>
            <input
              className="input bb-input-rect"
              value={legal.phone ?? ""}
              placeholder="+49 (0) 1234 5678-0"
              onChange={(e) => setLegal({ ...legal, phone: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Sales email</label>
            <input
              className="input bb-input-rect"
              value={legal.email_sales ?? ""}
              placeholder="sales@company.example"
              onChange={(e) => setLegal({ ...legal, email_sales: e.target.value })}
            />
          </div>
          <div className="field">
            <label>Terms URL</label>
            <input
              className="input bb-input-rect"
              value={legal.terms_url ?? ""}
              placeholder="https://company.example/terms"
              onChange={(e) => setLegal({ ...legal, terms_url: e.target.value })}
            />
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <label>Managing directors ({legal.managing_directors?.length ?? 0})</label>
            <div className="list-input" style={{ background: "var(--color-neutral-200)", borderRadius: 12 }}>
              {(legal.managing_directors ?? []).map((dir, idx) => (
                <span className="pill" key={`${dir}-${idx}`}>
                  {dir}
                  <button
                    type="button"
                    className="plain"
                    aria-label={`Remove ${dir}`}
                    onClick={() =>
                      setLegal({
                        ...legal,
                        managing_directors: (legal.managing_directors ?? []).filter((_, i) => i !== idx),
                      })
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
              <input
                value={directorInput}
                placeholder="Type full name and press Enter…"
                onChange={(e) => setDirectorInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && directorInput.trim()) {
                    e.preventDefault();
                    setLegal({
                      ...legal,
                      managing_directors: [...(legal.managing_directors ?? []), directorInput.trim()],
                    });
                    setDirectorInput("");
                  }
                }}
              />
            </div>
          </div>

          <div className="field">
            <label>Copyright template (use {"{year}"})</label>
            <input
              className="input bb-input-rect"
              value={legal.copyright_template ?? ""}
              placeholder="© {year} Company GmbH · Street 1 · HRB 00000"
              onChange={(e) => setLegal({ ...legal, copyright_template: e.target.value })}
            />
            {renderedCopyright && (
              <div className="muted" style={{ fontSize: 11.5, marginTop: 5 }}>
                Preview: {renderedCopyright}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 3. Flagship Offerings */}
      <section className="panel">
        <div className="bb-section-head">
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Package size={15} />
              <span className="panel-title">Flagship Offerings</span>
              <span className="tag tag-neutral">{company.flagship_offerings.length}</span>
            </div>
            <div className="bb-section-sub">
              Products, assemblies, or packages with SKUs, specs, QA standards, lead times, and reference pricing.
            </div>
          </div>
          <div className="bb-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                onAsk(
                  `Draft 2–3 structured flagship_offerings for ${brand.identity.name} (name, drawing_or_sku, key_specs, qa_standard, typical_lead_time, reference_unit_price) and save them into identity.company_profile.flagship_offerings.`,
                )
              }
            >
              <Sparkles size={13} /> Draft with Copilot
            </button>
            <button type="button" className="btn btn-dark btn-sm" onClick={openNewOffering} disabled={saving}>
              <Plus size={13} /> Add offering
            </button>
          </div>
        </div>

        {editingOfferingIdx !== null && (
          <div className="bb-card bb-card-white" style={{ gap: 12 }}>
            <div className="eyebrow">
              {editingOfferingIdx === "new" ? "New flagship offering" : "Edit flagship offering"}
            </div>
            <div className="bb-form-grid">
              <div className="field">
                <label>Offering name *</label>
                <input
                  className="input bb-input-rect"
                  value={offeringDraft.name}
                  placeholder="e.g. Precision Turned & Ground Drive Shaft"
                  onChange={(e) => setOfferingDraft({ ...offeringDraft, name: e.target.value })}
                />
              </div>
              <div className="field">
                <label>SKU / Drawing ref</label>
                <input
                  className="input bb-input-rect mono"
                  value={offeringDraft.drawing_or_sku ?? ""}
                  placeholder="e.g. Drawing 7741-B"
                  onChange={(e) => setOfferingDraft({ ...offeringDraft, drawing_or_sku: e.target.value })}
                />
              </div>
              <div className="field">
                <label>QA / Compliance standard</label>
                <input
                  className="input bb-input-rect"
                  value={offeringDraft.qa_standard ?? ""}
                  placeholder="e.g. 100% 3D CMM FAI + EN 10204 3.1"
                  onChange={(e) => setOfferingDraft({ ...offeringDraft, qa_standard: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Typical lead time</label>
                <input
                  className="input bb-input-rect"
                  value={offeringDraft.typical_lead_time ?? ""}
                  placeholder="e.g. 6 weeks EXW Musterstadt"
                  onChange={(e) => setOfferingDraft({ ...offeringDraft, typical_lead_time: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Reference unit price</label>
                <input
                  className="input bb-input-rect mono"
                  value={offeringDraft.reference_unit_price ?? ""}
                  placeholder="e.g. € 38.40 net (lot of 250 pcs)"
                  onChange={(e) => setOfferingDraft({ ...offeringDraft, reference_unit_price: e.target.value })}
                />
              </div>
            </div>

            <div className="field">
              <label>Key specifications ({offeringDraft.key_specs.length})</label>
              <div className="divided" style={{ marginBottom: 6 }}>
                {offeringDraft.key_specs.map((sp, i) => (
                  <div className="rule-row" key={i} style={{ alignItems: "center", padding: "6px 0" }}>
                    <span style={{ flex: 1, fontSize: 12.5 }}>{sp}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() =>
                        setOfferingDraft({
                          ...offeringDraft,
                          key_specs: offeringDraft.key_specs.filter((_, j) => j !== i),
                        })
                      }
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  className="input bb-input-rect"
                  value={specInput}
                  placeholder="Add technical specification (e.g. Ø 28.00 mm ± 0.01 mm)…"
                  onChange={(e) => setSpecInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addSpecToDraft();
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!specInput.trim()}
                  onClick={addSpecToDraft}
                >
                  Add
                </button>
              </div>
            </div>

            <div className="inline-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setEditingOfferingIdx(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-dark btn-sm"
                disabled={saving || !offeringDraft.name.trim()}
                onClick={() => void saveOffering()}
              >
                {saving ? "Saving…" : "Save offering"}
              </button>
            </div>
          </div>
        )}

        {company.flagship_offerings.length > 0 ? (
          <div className="bb-cards-grid">
            {company.flagship_offerings.map((off, idx) => (
              <article className="bb-card" key={`${off.offering_id}-${idx}`}>
                <div className="bb-card-head">
                  <div>
                    <div className="bb-card-title">{off.name}</div>
                    <div className="chips" style={{ marginTop: 5 }}>
                      {off.drawing_or_sku && <span className="tag tag-neutral mono">{off.drawing_or_sku}</span>}
                      {off.reference_unit_price && (
                        <span className="tag tag-accent-2 mono">{off.reference_unit_price}</span>
                      )}
                    </div>
                  </div>
                  <div className="bb-actions" style={{ gap: 2, flexWrap: "nowrap" }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Edit ${off.name}`}
                      onClick={() => openEditOffering(idx)}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Delete ${off.name}`}
                      onClick={() => void deleteOffering(idx)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {off.key_specs.length > 0 && (
                  <div className="bb-sub-block">
                    <span className="eyebrow">Key specs</span>
                    <ul className="bb-bullet-list">
                      {off.key_specs.map((sp, i) => (
                        <li key={i}>{sp}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {(off.qa_standard || off.typical_lead_time) && (
                  <div className="bb-sub-block" style={{ fontSize: 12, color: "var(--color-neutral-800)" }}>
                    {off.qa_standard && (
                      <div>
                        <b>QA:</b> {off.qa_standard}
                      </div>
                    )}
                    {off.typical_lead_time && (
                      <div>
                        <b>Lead time:</b> {off.typical_lead_time}
                      </div>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="bb-empty">
            <span>No flagship offerings recorded yet. Add core SKUs or packages to populate offers and datasheets automatically.</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={openNewOffering}>
              <Plus size={13} /> Add first offering
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
