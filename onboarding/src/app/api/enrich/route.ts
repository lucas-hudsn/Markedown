import { synthesizeBrandIdentity } from "@/lib/brand-synthesis";
import { chSyncBrandOutputs } from "@/lib/clickhouse";
import { assignArchetypes, buildDesignSystems } from "@/lib/design-system";
import { bad, json, sessionFrom } from "@/lib/http";
import { buildMasterBrand, notifyAgentEngine } from "@/lib/master-brand";
import { buildProfile } from "@/lib/profile";
import { saveSession } from "@/lib/store";
import type { BrandEnrichment, BrandEnrichmentProvenance } from "@/lib/types";

export const dynamic = "force-dynamic";

const PILLAR_KEYS: Record<string, Array<keyof BrandEnrichment>> = {
  core_identity: ["tagline", "mission", "company_profile", "legal"],
  target_market_icp: ["target_audience", "personas", "competitor_positioning"],
  visual_accessibility: ["style_archetype", "density", "visual_grammar_notes"],
  typography_hierarchy: ["style_archetype", "density"],
  voice_messaging_proofs: ["tone_of_voice", "keywords", "voice_profile", "messaging_pillars"],
  guardrails_constraints: ["document_rules", "copywriting_rules", "visual_edit_rules"],
};

const ALL_ENRICHMENT_KEYS: Array<keyof BrandEnrichment> = [
  "style_archetype",
  "density",
  "tagline",
  "mission",
  "target_audience",
  "tone_of_voice",
  "keywords",
  "personas",
  "messaging_pillars",
  "competitor_positioning",
  "voice_profile",
  "locale_profile",
  "company_profile",
  "legal",
  "visual_grammar_notes",
  "sonic_motion_notes",
  "document_rules",
  "copywriting_rules",
  "visual_edit_rules",
];

function mergePatch(base: BrandEnrichment | undefined, patch: Partial<BrandEnrichment>, markConfirmed: boolean): BrandEnrichment {
  const prev = base ?? {};
  const nextProv: Record<string, BrandEnrichmentProvenance> = { ...(prev.provenance ?? {}), ...(patch.provenance ?? {}) };
  const merged: BrandEnrichment = {
    ...prev,
    ...patch,
    voice_profile: patch.voice_profile ? { ...(prev.voice_profile ?? {}), ...patch.voice_profile } : prev.voice_profile,
    locale_profile: patch.locale_profile ? { ...(prev.locale_profile ?? {}), ...patch.locale_profile } : prev.locale_profile,
    company_profile: patch.company_profile ? { ...(prev.company_profile ?? {}), ...patch.company_profile } : prev.company_profile,
    legal: patch.legal ? { ...(prev.legal ?? {}), ...patch.legal } : prev.legal,
    visual_grammar_notes: patch.visual_grammar_notes
      ? { ...(prev.visual_grammar_notes ?? {}), ...patch.visual_grammar_notes }
      : prev.visual_grammar_notes,
    sonic_motion_notes: patch.sonic_motion_notes
      ? { ...(prev.sonic_motion_notes ?? {}), ...patch.sonic_motion_notes }
      : prev.sonic_motion_notes,
  };
  if (markConfirmed) {
    for (const k of Object.keys(patch)) {
      if (k !== "provenance" && k !== "synthesized_at" && patch[k as keyof BrandEnrichment] !== undefined) {
        nextProv[k] = "confirmed";
      }
    }
  }
  merged.provenance = nextProv;
  return merged;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const session = await sessionFrom(url.searchParams.get("sessionId"));
  if (!session) return bad("session not found", 404);
  const masterBrand = await buildMasterBrand(session);
  const completeness = "onboarding" in masterBrand ? masterBrand.onboarding.completeness : null;
  return json({
    sessionId: session.id,
    enrichment: session.enrichment ?? null,
    completeness,
  });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as {
    sessionId?: string;
    action?: "synthesize" | "save" | "confirm";
    pillar?: string;
    patch?: Partial<BrandEnrichment>;
  } | null;

  if (!body?.sessionId) return bad("sessionId is required", 400);
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);

  const action = body.action;
  if (action !== "synthesize" && action !== "save" && action !== "confirm") {
    return bad('action must be "synthesize", "save", or "confirm"', 400);
  }

  const say: string[] = [];
  const nowIso = new Date().toISOString();

  if (action === "synthesize") {
    const result = await synthesizeBrandIdentity(session, { pillar: body.pillar });
    session.enrichment = result.enrichment;
    session.rule_set_version += 1;
    const scopeText = body.pillar && body.pillar !== "all" ? ` for ${body.pillar.replace(/_/g, " ")}` : "";
    const line =
      result.mode === "llm"
        ? `Synthesized deep brand identity${scopeText} from your company profile and measured sources. Review and confirm any draft fields below.`
        : `Generated a grounded offline brand draft${scopeText} (${result.note ?? "model unavailable"}). Review and edit any fields below.`;
    say.push(line);
    session.transcript.push({ who: "guide", text: line, at: nowIso });
  } else if (action === "save") {
    if (!body.patch || typeof body.patch !== "object") return bad("patch object is required for save", 400);
    session.enrichment = mergePatch(session.enrichment, body.patch, true);
    session.rule_set_version += 1;
  } else if (action === "confirm") {
    if (body.patch && typeof body.patch === "object") {
      session.enrichment = mergePatch(session.enrichment, body.patch, true);
    }
    const enr = (session.enrichment ??= {});
    const prov: Record<string, BrandEnrichmentProvenance> = { ...(enr.provenance ?? {}) };
    const targetKeys = body.pillar && PILLAR_KEYS[body.pillar] ? PILLAR_KEYS[body.pillar] : ALL_ENRICHMENT_KEYS;
    let count = 0;
    for (const k of targetKeys) {
      if (enr[k] !== undefined && enr[k] !== null) {
        prov[k as string] = "confirmed";
        count += 1;
      }
    }
    enr.provenance = prov;
    session.rule_set_version += 1;
    const line =
      body.pillar && body.pillar !== "all"
        ? `Confirmed ${body.pillar.replace(/_/g, " ")} fields in your master brand profile.`
        : `Confirmed ${count} deep brand identity sections in your master brand profile.`;
    say.push(line);
    session.transcript.push({ who: "guide", text: line, at: nowIso });
  }

  if (session.plan.length) await assignArchetypes(session);
  await saveSession(session);

  const [masterBrand, designSystems] = await Promise.all([
    buildMasterBrand(session),
    session.plan.length ? buildDesignSystems(session) : Promise.resolve(null),
  ]);

  notifyAgentEngine(masterBrand);
  if (session.company) {
    try {
      const profile = buildProfile(session);
      await chSyncBrandOutputs({
        session,
        masterBrand: masterBrand as unknown as Record<string, unknown>,
        profile: profile as unknown as Record<string, unknown>,
        designSystems: designSystems as unknown as {
          index: Record<string, unknown>;
          documents: Record<string, Record<string, unknown>>;
        } | null,
      });
    } catch (err) {
      console.error("[enrich] could not sync brand to ClickHouse:", err instanceof Error ? err.message : err);
    }
  }

  const completeness = "onboarding" in masterBrand ? masterBrand.onboarding.completeness : null;
  return json({
    session,
    say,
    completeness,
    master_brand: masterBrand,
  });
}
