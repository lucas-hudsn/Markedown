// The team's data contract: master_brand.json (see "Data Contract" in the repo README).
// The generation engine and the dashboard read this file; onboarding produces it.
//
// Rules for this mapping:
//   - Every key of the contract is present. A value onboarding did not find is null (or an empty list).
//     Nothing is invented: no tagline, mission, tone of voice or logo comes from a model.
//   - A colour the sources do not give is never left for a consumer to fill with a stock colour: where a
//     fixed rule can build it from the brand's own colours (no secondary: repeat the primary), that value
//     is written, marked "derived", and the rule is spelled out in onboarding.derived.
//   - Colours and fonts are the declared, measured or human-confirmed tokens.
//   - Mission and tagline are copied word for word from a source that states them, or stay null.
//   - One extra top-level key, `onboarding`, says how sure each value is and carries what the
//     contract has no place for (palette, sector, document plan, rejected values). Pass strict to leave it out.

import { compileV2BrandEnrichment } from "./brand-enrichment";
import { contrast, deltaE00, hexToOklch, hexToRgb, isNeutral, rgbToHex, type RGB } from "./color";
import { config } from "./config";
import { designChoicesExport } from "./design-overrides";
import type { CssFacts, Measurement } from "./measure";
import { sourceTags } from "./scope";
import { variantsExport } from "./variants";
import { readTypeScale } from "./type-scale";
import { loadMeasurement } from "./store";
import { chooseLook } from "./look";
import { slug } from "./taxonomy";
import { scanLogo } from "./logo-choice";
import type { Session, SourceFile, Token, Rule } from "./types";

/** How a value got into the file. */
export type FieldStatus =
  | "confirmed" // a human chose it in onboarding
  | "declared" // a source states it in writing (a brand guide names it); nobody has confirmed it yet
  | "measured" // code measured it in the files; nobody has confirmed it yet
  | "website_headline" // the largest headline on the company's website, used as the tagline
  | "palette_order" // a declared brand colour; its role here is assumed from its place in the palette
  | "flexible" // a human said both candidates are fine
  | "open_question" // the sources disagree and the question is not answered; the value is the current leader
  | "picked_by_model" // code cropped the candidates and a vision model said which one is the logo; nobody has confirmed it yet
  | "guide_text" // words copied from a brand guide's text by code; a model only pointed at them; nobody has confirmed them yet
  | "social_profile" // counted in the pictures of a social profile's posts and seen nowhere else: approximate; nobody has confirmed it yet
  | "brand_scan" // read by Firecrawl's brand scan of the company's website and by nothing else; nobody has confirmed it yet
  | "css_variable" // the website's stylesheet names it (--radius, --font-mono, --muted-foreground) and the page uses it; a hint, not a brand statement
  | "derived" // not seen in the sources: computed from other values of this brand by a fixed rule (see onboarding.derived)
  | "ai_synthesized" // synthesized from grounded company evidence by Gemini; awaiting owner confirmation
  | "not_found"; // onboarding has no evidence for it

/** Token path to the field of the brand file it fills. */
const CONTRACT_FIELD: Record<string, string> = {
  "color.primary": "visuals.colors.primary",
  "color.secondary": "visuals.colors.secondary",
  "color.accent": "visuals.colors.accent",
  "color.background": "visuals.colors.background",
  "color.text": "visuals.colors.text_primary",
  "font.heading": "visuals.typography.heading_font",
  "font.body": "visuals.typography.body_font",
};

type Loaded = { file: SourceFile; m: Measurement };

export async function buildMasterBrand(session: Session, opts: { strict?: boolean } = {}) {
  const c = session.company;
  const tokens = Array.isArray(session.tokens) ? session.tokens : [];
  const evidence = Array.isArray(session.evidence) ? session.evidence : [];
  const files = Array.isArray(session.files) ? session.files : [];
  const questions = Array.isArray(session.questions) ? session.questions : [];
  const rules = Array.isArray(session.rules) ? session.rules : [];
  const plan = Array.isArray(session.plan) ? session.plan : [];
  const status: Record<string, FieldStatus> = {};
  const token = (p: string) => tokens.find((t) => t.path === p && t.status !== "accident");
  // A value whose only evidence is the pictures of a social profile's posts: approximate pixel counts, not a
  // measurement in the owner's files and pages. It gets a status of its own, like a value only the brand scan read.
  const fromSocial = new Set(evidence.filter((e) => e.source_doc_type === "social-profile").map((e) => e.id));
  const onlySocial = (t: Token) => t.evidence.length > 0 && t.evidence.every((id) => fromSocial.has(id));
  const pick = (field: string, t: Token | undefined): string | null => {
    status[field] = !t
      ? "not_found"
      : t.status === "confirmed"
        ? "confirmed"
        : t.status === "flexible"
          ? "flexible"
          : t.status === "conflict" || t.status === "question"
            ? "open_question"
            : t.declared
              ? "declared"
              : onlySocial(t)
                ? "social_profile"
                : "measured";
    return t ? t.value : null;
  };
  const missing = (...fields: string[]) => fields.forEach((f) => (status[f] = "not_found"));

  const loaded: Loaded[] = [];
  for (const file of files) {
    const m = await loadMeasurement(session.id, file.id);
    if (m) loaded.push({ file, m });
  }
  const typeOf = (f: SourceFile) => f.labels?.[0]?.doc_type ?? "";
  const guides = loaded.filter((l) => typeOf(l.file) === "brand-guideline");
  const websites = loaded.filter((l) => typeOf(l.file) === "website");

  // ---- colours
  const derived: Record<string, string> = {};
  const derive = (field: string, value: string, rule: string) => {
    status[field] = "derived";
    derived[field] = rule;
    return value;
  };
  const text = token("color.text");
  // Secondary: a colour the brand names as such; else the declared colour listed right after the primary
  // (a consumer would otherwise fill the gap with a default that is not a brand colour at all).
  const chromaticDeclared = tokens.filter((t) => t.$type === "color" && t.declared && t.status !== "accident" && !/^color\.(text|background|surface|accent|primary)$/.test(t.path) && hasHue(t.value));
  const afterPrimary = token("color.secondary") ? null : (token("color.primary")?.declared ? (chromaticDeclared[0] ?? null) : null);
  const colors = {
    primary: pick("visuals.colors.primary", token("color.primary")),
    secondary: pick("visuals.colors.secondary", token("color.secondary") ?? afterPrimary ?? undefined),
    accent: pick("visuals.colors.accent", token("color.accent")),
    background: pick("visuals.colors.background", token("color.background")),
    surface: pick("visuals.colors.surface", token("color.surface")),
    text_primary: pick("visuals.colors.text_primary", text),
    text_secondary: null as string | null,
  };
  if (afterPrimary) status["visuals.colors.secondary"] = "palette_order";

  // Secondary text: the next dark neutral that text is set in. A value the owner was asked about and
  // rejected is not it; neither is a trace below half a percent of the text evidence.
  const asked = new Set(questions.filter((q) => q.token_path === "color.text").flatMap((q) => (q.options ?? []).map((o) => o.value)));
  const measuredSecondary = text?.score_breakdown.find((x) => x.value !== text.value && !asked.has(x.value) && x.share >= 0.005)?.value ?? null;
  colors.text_secondary = measuredSecondary;
  status["visuals.colors.text_secondary"] = measuredSecondary ? "measured" : "not_found";
  // What the company's own website says by name. A brand guide's page is left out: its stylesheet styles the guide.
  const css = websites.map((w) => w.m.css).filter((c): c is CssFacts => !!c);
  const cssVar = (role: string, kind: "color" | "radius" | "font") => css.flatMap((c) => c.vars).find((v) => v.role === role && v.kind === kind && v.scope === "root" && (kind !== "color" || v.used));
  const mutedVar = cssVar("text-secondary", "color");
  if (mutedVar && mutedVar.value !== colors.text_primary && !asked.has(mutedVar.value)) {
    colors.text_secondary = mutedVar.value;
    status["visuals.colors.text_secondary"] = "css_variable";
  }
  // experiment (FEATURE_BRAND_IMPORT): what Firecrawl's scan read and nothing else did fills a gap, marked as such
  const scans = files.filter((f) => f.read_by === "firecrawl" && f.scan).map((f) => ({ file: f, scan: f.scan! }));
  const scanMuted = scans.map((s) => s.scan.colors.textMuted).find((v): v is string => !!v);
  if (!colors.text_secondary && scanMuted && scanMuted !== colors.text_primary && !asked.has(scanMuted)) {
    colors.text_secondary = scanMuted;
    status["visuals.colors.text_secondary"] = "brand_scan";
  }

  // Gaps a fixed rule can close with the brand's own colours. Many brands have no secondary or accent
  // colour at all; repeating the primary keeps a stock blue or amber out of their documents.
  if (colors.primary) {
    if (!colors.secondary) colors.secondary = derive("visuals.colors.secondary", colors.primary, "No secondary colour in the sources: repeats the primary.");
    if (!colors.accent) colors.accent = derive("visuals.colors.accent", colors.primary, "No accent colour in the sources: repeats the primary.");
  }
  if (colors.background && !colors.surface) {
    if (opts.strict) {
      colors.surface = derive("visuals.colors.surface", colors.background, "No second light neutral in the sources: repeats the background.");
    } else {
      const lifted = deriveSubtleSurface(colors.background, colors.text_primary);
      colors.surface = derive(
        "visuals.colors.surface",
        lifted,
        lifted === colors.background
          ? "No second light neutral in the sources: repeats the background."
          : `No second neutral in the sources: subtle tonal lift from background (${colors.background} → ${lifted}) for card and panel separation.`,
      );
    }
  }
  if (colors.text_primary && !colors.text_secondary) {
    const paper = colors.background ?? "#FFFFFF";
    colors.text_secondary = derive(
      "visuals.colors.text_secondary",
      mutedText(colors.text_primary, paper),
      `No second text colour in the sources: the text colour mixed towards the background${colors.background ? "" : " (white assumed, no background found)"}, kept at 4.5:1 or more against it.`,
    );
  }

  // ---- typography: families from the tokens; sizes from a declared type scale, else measured
  const heading = token("font.heading");
  const body = token("font.body");
  const mono = token("font.mono");
  // every family name onboarding knows, declared ones first: "Diatype" in a type scale is "ABC Diatype"
  const knownFonts = [heading, body, mono]
    .flatMap((t) => t?.score_breakdown ?? [])
    .sort((a, b) => Number(b.declared) - Number(a.declared))
    .map((c) => c.value);
  const fullName = (font: string) => canonical(font, ...knownFonts);
  const found = guides.map((g) => readTypeScale(g.m.text.join("\n"), g.m.unit ?? "px")).find((s) => s.rows.length) ?? null;
  const declaredScale = found ? { unit: found.unit, rows: found.rows.map((r) => ({ ...r, font: fullName(r.font) })) } : null;
  const levelRow = (k: "h1" | "h2" | "body") => {
    if (!declaredScale) return undefined;
    for (const re of LEVEL_NAMES[k]) {
      const r = declaredScale.rows.find((x) => re.test(x.role));
      if (r) return r;
    }
    return undefined;
  };
  // What the sources state wins; a level they do not state is measured, in the same unit.
  const measured = measuredScale(loaded, heading?.value, body?.value, declaredScale?.unit);
  const scale = { h1: null as string | null, h2: null as string | null, body: null as string | null };
  for (const k of ["h1", "h2", "body"] as const) {
    const r = levelRow(k);
    scale[k] = r ? `${r.size}${declaredScale!.unit}` : measured[k];
    status[`visuals.typography.scale.${k}`] = r ? "declared" : measured[k] ? "measured" : "not_found";
  }
  const monoFromToken = pick("visuals.typography.mono_font", mono);
  const monoCssVar = cssVar("mono", "font");
  const monoFromScan = scans.map((s) => s.scan.typography.monoFont).find((v): v is string => !!v) ?? null;
  const monoFont = monoFromToken ?? monoCssVar?.value ?? monoFromScan ?? null;
  if (!monoFromToken) {
    status["visuals.typography.mono_font"] = monoCssVar ? "css_variable" : monoFromScan ? "brand_scan" : "not_found";
  }
  const typography = {
    heading_font: pick("visuals.typography.heading_font", heading),
    body_font: pick("visuals.typography.body_font", body),
    mono_font: monoFont,
    scale,
  };
  // heading_font and scale.h1 describe the same thing, the top heading. When the brand's own type scale
  // sets that level in another face than the heading token (a serif for the main headline only), the
  // stated face is exported, unless the owner chose the heading face in an A/B answer.
  const h1Row = levelRow("h1");
  if (h1Row && heading && heading.status !== "confirmed" && h1Row.font !== heading.value && knownFonts.includes(h1Row.font)) {
    typography.heading_font = h1Row.font;
    status["visuals.typography.heading_font"] = "declared";
  }
  const level = (k: "h1" | "h2" | "body") => {
    const r = levelRow(k);
    return r ? { role: r.role, font: r.font, weight: r.weight, size: `${r.size}${declaredScale!.unit}`, line_height: r.size > 0 ? Math.round((r.line / r.size) * 100) / 100 : null } : null;
  };

  // ---- identity: only what a source states word for word
  const statement = (label: RegExp) => {
    for (const l of [...guides, ...websites, ...loaded]) {
      const d = l.m.declared.find((x) => x.kind === "statement" && label.test(x.label));
      if (d) return d.value;
    }
    return null;
  };
  const mission = statement(/^mission$/);
  const vision = statement(/^vision$/);
  const values = statement(/^values$/);
  const purpose = statement(/^purpose$/);
  const declaredTagline = statement(/^(tagline|claim|slogan)$/);
  // A website headline is a tagline only if it is the front page's and a local model read it as one.
  // Any headline used to be taken: for Zalando that put a news item into the brand file.
  const headlines = files.filter((f) => f.headline && typeOf(f) !== "brand-guideline" && f.read_by !== "firecrawl").map((f) => ({ ...f.headline!, source: f.name }));
  const headline = headlines.find((h) => h.home && h.kind === "tagline")?.text ?? null;
  const tagline = declaredTagline ?? headline;
  status["identity.tagline"] = declaredTagline ? "declared" : headline ? "website_headline" : "not_found";
  status["identity.mission"] = mission ? "declared" : "not_found";
  status["onboarding.values"] = values ? "declared" : "not_found";
  status["onboarding.purpose"] = purpose ? "declared" : "not_found";
  const voice = session.voice;
  // voice a model pointed at in the guide's own text: counted only after the owner's yes (they sit with the rules)
  const isVoiceFact = (r: Rule) => typeof r.check_spec.voice === "object" && r.check_spec.voice !== null;
  // "Confirmed" is said per value, from the sentences the owner said yes to: one yes to a tone word does not
  // confirm an audience the owner never saw, nor the words a guide states next to it. A tone list that mixes
  // confirmed and unconfirmed words stays "guide_text" as a whole.
  const saidYes = rules.filter((r) => r.status === "confirmed" && isVoiceFact(r));
  const voiceFact = (r: Rule) => r.check_spec.voice as { kind: string; words?: string[] };
  const yesWords = new Set(saidYes.flatMap((r) => (voiceFact(r).words ?? []).map((w) => w.toLowerCase())));
  const audienceYes = saidYes.some((r) => voiceFact(r).kind === "audience" && r.statement === voice?.target_audience);
  const toneYes = !!(voice?.tone_of_voice ?? []).length && (voice?.tone_of_voice ?? []).every((w) => yesWords.has(w.toLowerCase()));
  status["identity.target_audience"] = voice?.target_audience ? (audienceYes ? "confirmed" : "guide_text") : "not_found";
  status["identity.tone_of_voice"] = (voice?.tone_of_voice ?? []).length ? (toneYes ? "confirmed" : "guide_text") : "not_found";
  status["identity.keywords"] = (voice?.keywords ?? []).length ? "guide_text" : "not_found";
  const voiceCandidates = rules
    .filter((r) => r.status === "candidate" && isVoiceFact(r))
    .map((r) => {
      const fact = r.check_spec.voice as { kind: string; words?: string[] };
      return { kind: fact.kind, words: fact.words ?? [], quote: r.statement, source: String(r.check_spec.source_name ?? "") };
    });
  // Marked unsure by the owner: kept for a later decision, with who said so and when. An unsure sentence is not a
  // rule and its words are not the brand's voice, so it appears in these two lists and nowhere else in this file.
  const unsure = rules.filter((r) => r.status === "unsure");
  const markedBy = (r: Rule) => ({ unsure_by: r.unsure_by ?? null, unsure_at: r.unsure_at ?? null });
  const voiceToReview = unsure.filter(isVoiceFact).map((r) => {
    const fact = r.check_spec.voice as { kind: string; words?: string[] };
    return { kind: fact.kind, words: fact.words ?? [], quote: r.statement, source: String(r.check_spec.source_name ?? ""), ...markedBy(r) };
  });
  const rulesToReview = unsure
    .filter((r) => !isVoiceFact(r))
    .map((r) => ({ id: r.id, statement: r.statement, about: r.check_spec.topic ?? null, kind: r.check_spec.polarity ?? null, source: r.check_spec.source_name ?? null, ...markedBy(r) }));
  // ---- assets: the logo found in the sources, by the background it is for; the website's own icon
  // a crop taken behind a cookie banner is dimmed: any clean mark goes before it (seen with deutschebahn.com)
  // a social profile's picture comes last: it is a small copy, often on a coloured ground, and never confirmed by "looks right"
  const fileRank = (f: SourceFile) => (typeOf(f) === "website" ? 0 : typeOf(f) === "brand-guideline" ? 1 : 2) + (f.logo?.picked_by === "model" ? 0 : 3) + (/overlay/i.test(f.logo?.how ?? "") ? 8 : 0) + (f.kind === "social" ? 6 : 0);
  const withLogo = files.filter((f) => f.logo).sort((a, b) => fileRank(a) - fileRank(b));
  const logoRef = (f?: SourceFile) => (f?.logo ? (f.logo.url ?? `/api/file?sessionId=${session.id}&name=${f.logo.image}`) : null);
  // The logo Firecrawl's brand scan named, by address (no crop: MuPDF cannot draw SVG). It stands in only where
  // no crop of our own fits light backgrounds, and it is never marked as confirmed.
  const scanLogos = files.flatMap((f) => (f.logo ? [] : [{ f, s: scanLogo(f) }]).filter((x) => x.s));
  // a light mark is made for dark backgrounds; a dark or coloured one for light backgrounds
  const forLight = withLogo.find((f) => f.logo!.tone !== "light");
  const forDark = withLogo.find((f) => f.logo!.tone === "light");
  const favicon = files.find((f) => f.favicon)?.favicon ?? null;
  const logoStatus = (f?: SourceFile): FieldStatus => (!f ? "not_found" : f.logo!.confirmed ? "confirmed" : f.logo!.picked_by === "model" ? "picked_by_model" : "measured");
  const scanForLight = forLight ? undefined : scanLogos[0];
  status["visuals.assets.logo_light"] = scanForLight ? "brand_scan" : logoStatus(forLight);
  status["visuals.assets.logo_dark"] = logoStatus(forDark);
  status["visuals.assets.favicon"] = favicon ? "declared" : "not_found";
  missing("visuals.assets.hero_images");

  // ---- shape: the corner radius the website names, else the one most of its boxes have
  const radiusVar = cssVar("radius", "radius");
  const boxes = new Map<number, number>();
  for (const c of css) for (const r of c.radii) if (!r.pill) boxes.set(r.radius, (boxes.get(r.radius) ?? 0) + r.count);
  const boxTotal = [...boxes.values()].reduce((a, b) => a + b, 0);
  const commonBox = [...boxes.entries()].sort((a, b) => b[1] - a[1])[0];
  const borderRadius = radiusVar ? radiusVar.value : boxTotal >= 5 && commonBox ? `${commonBox[0]}px` : null;
  status["visuals.layout_preferences.border_radius"] = radiusVar ? "css_variable" : borderRadius ? "measured" : "not_found";
  // Style and density: only where a model's pick and the measured density agree (look.ts). Else they stay open.
  const looks = files.filter((f) => f.look && f.read_by !== "firecrawl").map((f) => ({ ...f.look!, source: f.name }));
  const look = chooseLook(looks);
  if (look) status["visuals.layout_preferences.style_archetype"] = status["visuals.layout_preferences.density"] = "picked_by_model";
  else missing("visuals.layout_preferences.style_archetype", "visuals.layout_preferences.density");
  // the button that carries a brand colour, else the one seen most
  const filled = css.flatMap((c) => c.buttons).filter((b) => b.fill).sort((a, b) => b.count - a.count);
  const mainButton = filled.find((b) => !isNeutral(b.fill!)) ?? filled[0] ?? null;
  const shape = css.length
    ? {
        box_radius: borderRadius,
        box_radii: [...boxes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([radius, count]) => ({ radius: `${radius}px`, boxes: count })),
        button_radius: cssVar("radius-button", "radius")?.value ?? (mainButton ? (mainButton.pill ? "pill" : `${mainButton.radius}px`) : null),
        main_button: mainButton ? { fill: mainButton.fill, text: mainButton.text, border: mainButton.border, seen: mainButton.count } : null,
      }
    : null;

  // ---- companions: computed from the values above, never copied from anywhere
  // The colour to set text in on top of a brand colour: the brand's own text or paper colour if it reaches
  // 4.5:1 (WCAG AA), else black or white. A pair that fails is said so, it is not hidden.
  const onColor = (fill: string | null) => {
    if (!fill) return null;
    const own = [colors.text_primary, colors.background, colors.surface].filter((x): x is string => !!x);
    const best = (list: string[]) => list.map((value) => ({ value, ratio: contrast(value, fill) })).sort((a, b) => b.ratio - a.ratio)[0];
    const pick = (own.length && best(own).ratio >= 4.5 ? best(own) : best(["#FFFFFF", "#000000"]))!;
    return { value: pick.value, ratio: Math.round(pick.ratio * 100) / 100, passes_aa: pick.ratio >= 4.5 };
  };
  const pair = (name: string, fg: string | null, bg: string | null) => (fg && bg ? [{ pair: name, ratio: Math.round(contrast(fg, bg) * 100) / 100, passes_aa: contrast(fg, bg) >= 4.5 }] : []);
  // the colour of rules and frames: named by the website, else the grey most thin lines are drawn in
  const lines = new Map<string, number>();
  for (const e of evidence) if (e.kind === "color" && e.role === "divider" && isNeutral(e.raw_value)) lines.set(e.raw_value, (lines.get(e.raw_value) ?? 0) + e.salience * e.authority);
  const borderVar = cssVar("border", "color");
  const commonLine = [...lines.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const companions = {
    on_primary: onColor(colors.primary),
    on_secondary: onColor(colors.secondary),
    on_accent: onColor(colors.accent),
    border: borderVar ? { value: borderVar.value, status: "css_variable" } : commonLine ? { value: commonLine, status: "measured" } : null,
    contrast: [
      ...pair("text_primary on background", colors.text_primary, colors.background),
      ...pair("text_secondary on background", colors.text_secondary, colors.background),
      ...pair("text_primary on surface", colors.text_primary, colors.surface),
      ...pair("primary on background", colors.primary, colors.background),
    ],
  };
  // what the sources print for a colour besides its hex code, and the ink a print file draws it in
  const printOf = (hex: string) => {
    const systems: Record<string, string> = {};
    for (const { m } of loaded) {
      for (const d of m.declared) if (d.kind === "color" && d.systems && deltaE00(d.value, hex) < 1) Object.assign(systems, d.systems);
      const ink = m.fills.find((f) => f.spot && deltaE00(f.color, hex) < 2)?.spot;
      if (ink && !systems.spot_ink) systems.spot_ink = ink;
    }
    return Object.keys(systems).length ? systems : undefined;
  };
  // a guide that prints one value and draws another beside it (more than 3 ΔE00 apart): worth a look by a person
  const sourceNotes = loaded.flatMap(({ file, m }) =>
    m.declared
      .filter((d) => d.kind === "color" && d.drawn && d.drawn.delta_e > 3)
      .map((d) => `${file.name} p.${d.page}: ${d.label || "a colour"} is written as ${d.value} but the swatch beside it is drawn in ${d.drawn!.value} (${d.drawn!.delta_e} ΔE00 apart).`),
  );
  // the dark set a website ships, by role; fonts it loads; names it gives its values
  const darkSet = Object.fromEntries(css.flatMap((c) => c.vars).filter((v) => v.scope === "dark" && v.kind === "color").map((v) => [v.role, v.value]));
  const webFonts = [...new Map(css.flatMap((c) => c.fonts).map((f) => [f.family, f])).values()].map((f) => ({ family: fullName(f.family), weights: f.weights }));

  // ---- what the owner rejected: useful for a critic
  const avoid = { colors: [] as string[], fonts: [] as string[] };
  for (const q of questions) {
    if (q.status !== "answered" || (q.answer?.choice !== "A" && q.answer?.choice !== "B")) continue;
    const rejected = (q.options ?? []).find((o) => o.key !== q.answer!.choice)?.value;
    if (rejected) (q.kind === "color" ? avoid.colors : avoid.fonts).push(rejected);
  }

  const website = c?.website ? (/^https?:\/\//i.test(c.website) ? c.website : `https://${c.website}`) : null;

  // Apply explicit session.enrichment overlay ONLY when present; never alter v1 defaults/statuses when absent.
  const enr = session.enrichment;
  const enrProv = enr?.provenance ?? {};
  const enrStatus = (key: string): FieldStatus => (enrProv[key] === "confirmed" ? "confirmed" : "ai_synthesized");
  const overlayStr = (field: string, current: string | null, next: string | null | undefined, key: string): string | null => {
    const clean = next?.trim() || null;
    if (!clean) return current;
    if (status[field] === "not_found" || enrProv[key] === "confirmed") {
      status[field] = enrStatus(key);
      return clean;
    }
    return current;
  };
  const overlayArr = (field: string, current: string[], next: string[] | undefined, key: string): string[] => {
    const clean = (next ?? []).map((x) => x.trim()).filter(Boolean);
    if (!clean.length) return current;
    if (status[field] === "not_found" || enrProv[key] === "confirmed") {
      status[field] = enrStatus(key);
      return clean;
    }
    return current;
  };

  const finalTagline = enr ? overlayStr("identity.tagline", tagline, enr.tagline, "tagline") : tagline;
  const finalMission = enr ? overlayStr("identity.mission", mission, enr.mission, "mission") : mission;
  const finalAudience = enr
    ? overlayStr("identity.target_audience", voice?.target_audience ?? null, enr.target_audience, "target_audience")
    : (voice?.target_audience ?? null);
  const finalTone = enr ? overlayArr("identity.tone_of_voice", voice?.tone_of_voice ?? [], enr.tone_of_voice, "tone_of_voice") : (voice?.tone_of_voice ?? []);
  const finalKeywords = enr ? overlayArr("identity.keywords", voice?.keywords ?? [], enr.keywords, "keywords") : (voice?.keywords ?? []);
  const finalArchetype = enr?.style_archetype
    ? ((status["visuals.layout_preferences.style_archetype"] = enrStatus("style_archetype")), enr.style_archetype)
    : (look?.style ?? null);
  const finalDensity = enr?.density
    ? ((status["visuals.layout_preferences.density"] = enrStatus("density")), enr.density)
    : (look?.density ?? null);

  const confirmedPresentationRules = rules.filter((r) => r.status === "confirmed" && !isVoiceFact(r)).map((r) => r.statement);

  const contract = {
    brand_id: slug(c?.name ?? "unnamed"),
    source_url: website,
    updated_at: session.updated_at,
    identity: {
      name: c?.name ?? null,
      tagline: finalTagline,
      mission: finalMission,
      target_audience: finalAudience,
      tone_of_voice: finalTone,
      keywords: finalKeywords,
    },
    visuals: {
      colors,
      typography,
      assets: {
        logo_light: logoRef(forLight) ?? scanForLight?.s?.url ?? null,
        logo_dark: logoRef(forDark),
        favicon,
        hero_images: [] as string[],
        generated_assets: [] as string[],
      },
      layout_preferences: {
        border_radius: borderRadius,
        style_archetype: finalArchetype as string | null,
        density: finalDensity as string | null,
      },
    },
    learned_preferences: {
      // Brand-wide rules the owner confirmed in onboarding. They apply to slides as to any other document.
      presentation_rules: confirmedPresentationRules,
      visual_edit_rules: enr?.visual_edit_rules ? [...enr.visual_edit_rules] : ([] as string[]),
    },
  };
  if (opts.strict) return contract;

  // New optional top-level key: values the owner confirmed for one context only ("both, each in its place").
  // Not there at all until that answer is given. The contract fields above stay the master.
  const variants = variantsExport(session);

  const paletteOut = tokens
    .filter((t) => t.$type === "color" && t.status !== "accident")
    .map((t) => ({
      token: t.path,
      name: t.name ?? null,
      value: t.value,
      status: t.status === "derived" ? (t.declared ? "declared" : onlySocial(t) ? "social_profile" : "measured") : t.status,
      ...(printOf(t.value) ? { print: printOf(t.value) } : {}),
    }));
  const printMap: Record<string, Record<string, string>> = {};
  for (const hex of Object.values(colors)) {
    if (!hex) continue;
    const pr = printOf(hex);
    if (pr) printMap[hex.toUpperCase()] = pr;
  }
  const typeScaleOut = declaredScale
    ? declaredScale.rows.map((r) => ({ role: r.role, font: r.font, weight: r.weight, size: `${r.size}${declaredScale.unit}`, line_height: `${r.line}${declaredScale.unit}` }))
    : null;
  const spacingHintsOut = scans
    .filter((s) => s.scan.spacing.baseUnit !== null)
    .map((s) => ({ source: s.file.name, base_unit: `${s.scan.spacing.baseUnit}px` }));

  const learned4Scope = {
    presentation_rules: contract.learned_preferences.presentation_rules,
    visual_edit_rules: contract.learned_preferences.visual_edit_rules,
    document_rules: enr?.document_rules ? [...enr.document_rules] : ([] as string[]),
    copywriting_rules: enr?.copywriting_rules ? [...enr.copywriting_rules] : ([] as string[]),
  };

  const safeSession: Session = { ...session, files, tokens, evidence, questions, rules, plan };

  const compiledV2 = compileV2BrandEnrichment({
    session: safeSession,
    identity: contract.identity,
    colors: contract.visuals.colors,
    typography: contract.visuals.typography,
    assets: contract.visuals.assets,
    layout_preferences: contract.visuals.layout_preferences,
    learned_preferences: learned4Scope,
    avoid,
    derived,
    field_status: status,
    shape,
    border: companions.border,
    palette: paletteOut,
    typeScale: typeScaleOut,
    webFonts: webFonts.length ? webFonts : null,
    spacingHints: spacingHintsOut,
    darkSet,
    printMap,
  });

  return {
    brand_id: contract.brand_id,
    source_url: contract.source_url,
    updated_at: contract.updated_at,
    meta: compiledV2.meta,
    identity: {
      ...contract.identity,
      ...compiledV2.identityV2,
    },
    visuals: {
      colors: contract.visuals.colors,
      color_system: compiledV2.color_system,
      typography: {
        ...contract.visuals.typography,
        ...compiledV2.typographyV2,
      },
      assets: {
        ...contract.visuals.assets,
        logo_guidelines: compiledV2.logo_guidelines,
      },
      layout_preferences: contract.visuals.layout_preferences,
      spatial_and_surface: compiledV2.spatial_and_surface,
      grammar: compiledV2.grammar,
      sonic_motion: compiledV2.sonic_motion,
      component_tokens: compiledV2.component_tokens,
      channel_guidelines: compiledV2.channel_guidelines,
    },
    learned_preferences: learned4Scope,
    ...(variants ? { variants } : {}),
    onboarding: {
      note:
        "Extension written by the onboarding app; not part of the master_brand.json contract. " +
        "null means onboarding found no evidence, not that the brand has none: a reader that fills a null with its own default must not treat that default as the brand's. " +
        "A field marked derived in field_status was computed by the rule in derived, not seen in a source. Sizes carry the unit of the source they come from (px on web pages, pt in PDFs).",
      // Set when the owner went on without a usable source: the visual fields are null because nothing was
      // measured, not because the brand has none. null as soon as one source gave a colour or a typeface.
      nothing_measured: tokens.length
        ? null
        : files.length
          ? `${files.length} ${files.length === 1 ? "source was" : "sources were"} read, but no colour and no typeface could be taken from ${files.length === 1 ? "it" : "them"}. Add a file or a web page in onboarding to fill the visual fields.`
          : "No file and no web page was measured. This file holds the company, its sector and the document plan. Add a file or a web page in onboarding to fill the visual fields.",
      // Why the onboarding advisor was offered (a brand with little material), as counted then. Not there for a brand with
      // real material and not there after a session that never reached the end. It holds no brand value.
      ...(session.advisor
        ? {
            advisor: {
              why_offered: {
                level: session.advisor.thin.level,
                signs: session.advisor.thin.signs.filter((x) => x.thin).map((x) => x.says),
                found: session.advisor.thin.found,
                missing: session.advisor.thin.missing,
                ...(c?.size ? { company_size: c.size } : {}),
              },
              // What the owner picked among the directions. A pick is recorded here and nowhere else: no field above changes.
              ...(session.advisor.answers?.length ? { answers: session.advisor.answers } : {}),
              // What the company's own material fixed when the directions were shown (a pick never changes these).
              ...(session.advisor.kept?.length
                ? { kept_from_sources: session.advisor.kept.map((k) => ({ field: CONTRACT_FIELD[k.field] ?? k.field, value: k.value, status: k.status, from: k.from })) }
                : {}),
            },
          }
        : {}),
      summary: c?.summary ?? null,
      vision,
      // what the sources state under "Values" and "Purpose", word for word; null when no source has such a heading
      values,
      purpose,
      // website headlines that were not taken as the tagline, with what a local model read each one as
      // what a model said of each front page and cover, next to the density code measured there
      look_readings: looks.map((l) => ({ source: l.source, style: l.style, density_seen: l.model_density, density_measured: l.measured_density, text_share: l.text_share, agreed: l.agreed, note: l.note })),
      tagline_candidates: headlines.filter((h) => h.text !== tagline).map((h) => ({ text: h.text, source: h.source, front_page: h.home, read_as: h.kind })),
      // tone words and the audience a model pointed at in the brand's own text; they wait for the owner's yes
      voice_candidates: voiceCandidates,
      // tone words and the audience the owner marked unsure: on the review list, not in identity
      voice_to_review: voiceToReview,
      // Firecrawl's reading of the voice from the front page: a model's guess, kept apart and used nowhere else
      voice_hints: scans
        .filter((s) => s.scan.voice.tone || s.scan.voice.energy || s.scan.voice.audience)
        .map((s) => ({ source: s.file.name, tone: s.scan.voice.tone, energy: s.scan.voice.energy, audience: s.scan.voice.audience, note: "A scan's guess from the front page, not the brand's own words." })),
      // the spacing unit the scan read from the website; nothing else measures spacing yet
      spacing_hints: spacingHintsOut,
      sector: c ? { sector: c.sector, family: c.family, category: c.category, confidence: c.confidence } : null,
      // every colour onboarding knows, with the name the brand gives it
      palette: paletteOut,
      // where each logo comes from and how it was found; null when none was found
      logo: withLogo.length || scanLogos.length
        ? [...withLogo.map((f) => ({ source: f.name, how: f.logo!.how, picked_by: f.logo!.picked_by, confidence: f.logo!.confidence, mark_is: f.logo!.tone ?? null, background_seen: f.logo!.background ?? null, clear_space_in_mark_heights: f.logo!.clear_space ?? null, vector_copy: f.logo!.has_svg, candidates_looked_at: f.logo!.candidates })),
            ...scanLogos.map(({ f, s }) => ({ source: f.name, how: "named by Firecrawl's brand scan; no crop was made", picked_by: "brand_scan", confidence: null, mark_is: null, background_seen: null, clear_space_in_mark_heights: null, vector_copy: s!.vector, candidates_looked_at: 1, address: s!.url, confirmed: false }))]
        : null,
      // rules a brand guide states in words that the owner has not confirmed yet (confirmed ones are in learned_preferences)
      rule_candidates: rules.filter((r) => r.status === "candidate" && !isVoiceFact(r)).map((r) => ({ statement: r.statement, about: r.check_spec.topic ?? null, kind: r.check_spec.polarity ?? null, source: r.check_spec.source_name ?? null })),
      // rules from a guide the owner marked unsure: on the review list, not in learned_preferences, and not to be enforced
      rules_to_review: rulesToReview,
      // where a source contradicts itself
      source_notes: sourceNotes,
      type_scale: typeScaleOut,
      // the three contract levels with what the brand's type scale states for each: face, weight, size, line height as a ratio
      typography_roles: declaredScale ? { h1: level("h1"), h2: level("h2"), body: level("body") } : null,
      document_plan: plan.filter((p) => p.selected || (p.covered_by ?? []).length).map((p) => ({ id: p.id, label: p.label, has_example: (p.covered_by ?? []).length > 0 })),
      // values the owner picked by hand for the design of a document (card 6). They change that document's design
      // system only; every value in this file stays as measured.
      design_choices: designChoicesExport(safeSession),
      field_status: status,
      // field → the fixed rule that produced a value marked "derived"
      derived,
      // text colours for use on top of the brand colours, the line colour, and the contrast of the main pairs (WCAG 2.2)
      companions,
      // corner radius and the main button, as the company's website shows them
      shape,
      // typefaces the website ships (@font-face) with their weights, and the dark colour set it defines, by role
      web_fonts: webFonts.length ? webFonts : null,
      dark: Object.keys(darkSet).length ? darkSet : null,
      avoid,
      // a number: the generation engine's loader reads it as an integer
      open_questions: questions.filter((q) => q.status === "open").length,
      open_question_details: questions.filter((q) => q.status === "open").map((q) => ({ token: q.token_path, question: q.title, options: (q.options ?? []).map((o) => o.value) })),
      // disagreements that were not asked: the leading value is exported, unconfirmed
      parked_questions: questions.filter((q) => q.status === "parked").map((q) => ({ token: q.token_path, question: q.title, options: (q.options ?? []).map((o) => o.value), priority: q.priority ?? null })),
      sources: files.map((f) => ({ name: f.name, kind: f.kind ?? "pdf", url: f.url ?? null, pages: f.pages, labelled_as: f.labels?.[0]?.doc_type ?? null, sha256: f.sha256, ...sourceTags(f) })),
      // Social profiles among the sources, as read. Social content, not a brand guide: their colours are in the
      // evidence at low authority, a word of theirs is in the voice only after the owner's yes, and the hashtags
      // are listed here and used for nothing. null when no profile was read.
      social: files.some((f) => f.social)
        ? files.flatMap((f) =>
            f.social
              ? [{ network: f.social.network, handle: f.social.handle, url: f.url ?? null, bio: f.social.bio, link_in_bio: f.social.external_url, link_leads_to_website: f.social.site_match === "match" ? true : f.social.site_match === "other" ? false : null, posts_read: f.social.posts.length, pictures_kept: f.social.pictures, hashtags: f.social.hashtags, specimen: f.social.specimen, read_via: f.social.via, fetched_at: f.social.fetched_at, from_cache: f.social.from_cache, voice_material: f.social.words, weight_note: SOCIAL_WEIGHT_NOTE }]
              : [],
          )
        : null,
      rule_set_version: session.rule_set_version ?? 1,
      completeness: compiledV2.completeness,
    },
  };
}

/** One fixed sentence for the owner: how much a profile counts. */
const SOCIAL_WEIGHT_NOTE = "Colours from these posts are approximate and unconfirmed. A word of theirs reaches the voice only after the owner says yes. Hashtags are listed and not used.";

const hasHue = (hex: string) => !isNeutral(hex);

/** A typeface seen under a shorter name ("Diatype") counts for the token's full name ("ABC Diatype"). */
function canonical(family: string, ...names: (string | undefined)[]): string {
  for (const n of names) if (n && n !== family && new RegExp(`(^|[^a-z0-9])${family.toLowerCase().replace(/[^a-z0-9 ]/g, "")}([^a-z0-9]|$)`).test(n.toLowerCase())) return n;
  return family;
}

/** Subtle tonal lift for a derived surface so cards and panels separate cleanly from the canvas. */
function deriveSubtleSurface(background: string, textPrimary: string | null): string {
  const bg = background.trim().toUpperCase();
  if (!/^#[0-9A-F]{6}$/.test(bg)) return background;
  const { L } = hexToOklch(bg);
  let candidate: string;
  if (L >= 0.82) {
    // Tinted light canvas (e.g. #F5F8FA) lifts cleanly to #FFFFFF; pure/near-white (#FFFFFF) steps to #F7F8FA.
    if (deltaE00(bg, "#FFFFFF") >= 1.2) {
      candidate = "#FFFFFF";
    } else if (bg === "#FFFFFF") {
      candidate = "#F7F8FA";
    } else {
      const a = hexToRgb(bg);
      const b: RGB = [0.94, 0.95, 0.97];
      candidate = rgbToHex(a.map((v, i) => v * 0.25 + b[i] * 0.75) as RGB);
    }
  } else if (L < 0.5) {
    // Dark canvas (e.g. #101D27) elevates subtly while preserving its undertone.
    const [r, g, b] = hexToRgb(bg);
    candidate = rgbToHex([Math.min(1, r * 1.15 + 0.035), Math.min(1, g * 1.15 + 0.035), Math.min(1, b * 1.15 + 0.035)]);
  } else {
    // Mid-tone canvas lifts gently toward white.
    const a = hexToRgb(bg);
    candidate = rgbToHex(a.map((v) => v + (1 - v) * 0.14) as RGB);
  }
  if (textPrimary && /^#[0-9A-F]{6}$/i.test(textPrimary) && contrast(textPrimary, bg) >= 4.5 && contrast(textPrimary, candidate) < 4.5) {
    return bg;
  }
  return deltaE00(candidate, bg) >= 0.8 ? candidate : bg;
}

/** The text colour mixed towards the background, as far as 4.5:1 against the background allows. */
function mutedText(text: string, background: string): string {
  const a = hexToRgb(text);
  const b = hexToRgb(background);
  for (const share of [0.35, 0.3, 0.25, 0.2, 0.15, 0.1, 0.05]) {
    const hex = rgbToHex(a.map((v, i) => v * (1 - share) + b[i] * share) as RGB);
    if (contrast(hex, background) >= 4.5) return hex;
  }
  return text;
}

/** The names a type scale gives the three contract levels, most exact first. */
const LEVEL_NAMES: Record<"h1" | "h2" | "body", RegExp[]> = {
  h1: [/^(heading|headline|title|h) ?1$/i, /^display( ?1| large| l| xl)?$/i, /^(headline|title|hero)$/i],
  h2: [/^(heading|headline|title|h) ?2$/i, /^(subheading|subheadline|subtitle|section title)$/i],
  body: [/^body$/i, /^body ?(text|copy|regular|default|medium|m|1)$/i, /^(paragraph|copy|text|running text)$/i],
};

/** Fewer characters than this at one size is a specimen glyph ("Aa") or one big number, not a heading level. */
const LEVEL_MIN_CHARS = 10;

/**
 * Sizes measured in the sources: the largest size headings are really set in, the most used level below it,
 * and the most common body size. All three in one unit: the given one, else the unit most body text is measured in.
 */
function measuredScale(loaded: Loaded[], heading: string | undefined, body: string | undefined, unit?: string): { h1: string | null; h2: string | null; body: string | null } {
  const headings = new Map<string, Map<number, number>>(); // unit → size → characters
  const bodies = new Map<string, Map<number, number>>();
  const bump = (into: Map<string, Map<number, number>>, u: string, size: number, chars: number) => {
    const m = into.get(u) ?? new Map<number, number>();
    m.set(size, (m.get(size) ?? 0) + chars);
    into.set(u, m);
  };
  for (const { m } of loaded) {
    const u = m.unit ?? "pt";
    const headingMin = m.body_size * 1.15;
    for (const r of m.runs) {
      const fam = canonical(r.family, heading, body);
      if (heading && fam === heading && r.size >= headingMin) bump(headings, u, r.size, r.chars);
      if (body && fam === body && r.size < headingMin) bump(bodies, u, r.size, r.chars);
    }
  }
  const total = (m?: Map<number, number>) => [...(m?.values() ?? [])].reduce((s, v) => s + v, 0);
  const busiest = (into: Map<string, Map<number, number>>) => [...into.keys()].sort((a, b) => total(into.get(b)) - total(into.get(a)))[0];
  const u = unit ?? busiest(bodies) ?? busiest(headings);
  if (!u) return { h1: null, h2: null, body: null };
  const bodySize = [...(bodies.get(u)?.entries() ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const levels = [...(headings.get(u)?.entries() ?? [])].filter(([, chars]) => chars >= LEVEL_MIN_CHARS);
  const h1 = levels.map(([size]) => size).sort((a, b) => b - a)[0] ?? null;
  // The second level is the heading size used most below the top one (section headings repeat; a size
  // that shows up once is a specimen or a name). Without tags this is an estimate, and is marked measured.
  const h2 =
    h1 === null
      ? null
      : (levels.filter(([size]) => size <= h1 * 0.92 && (bodySize === null || size > bodySize)).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? null);
  const fmt = (v: number | null) => (v === null ? null : `${v}${u}`);
  return { h1: fmt(h1), h2: fmt(h2), body: fmt(bodySize) };
}

/** Optional live push to the Agentic Engine server (no local disk writes). */
export function notifyAgentEngine(payload: Awaited<ReturnType<typeof buildMasterBrand>>): void {
  if (!config.agentEngineUrl) return;
  fetch(`${config.agentEngineUrl}/api/brand/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).catch(() => {
    // Agentic Engine server may not be running yet; ClickHouse already has the latest brand.
  });
}
