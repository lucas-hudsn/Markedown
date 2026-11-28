// Server-only: single source of truth for Gemini tool declarations and their executors.
// Every tool reads/validates against the brand's JSON files and emits ClientActions for Dashboard.tsx.

import {
  applyPending,
  contrast,
  fieldType,
  fileHealth,
  fmt,
  get,
  isHex,
  LABEL,
  paletteName,
  publishPending,
  type Pending,
} from "./brand";
import type { ChatImageAttachment, ClientAction, PageName } from "./copilot";
import { ARTIFACTS } from "./demo";
import { generateBrandAssetImage, type AssetKind } from "./image-gen";
import type { GeminiFunctionDeclaration } from "./llm";
import { loadBrandEvidenceFile, loadDesignSystemFile, saveBrand } from "./load-brand";
import type { MasterBrand } from "./types";

export interface ToolContext {
  /** Published brand on disk (updated in-place if publish_pending_edits runs). */
  brand: MasterBrand;
  /** Mutable pending drafts map (synced with client). */
  pending: Pending;
  /** Client-side UI/state actions accumulated during the turn. */
  actions: ClientAction[];
  /** Reference tags to display under the agent reply. */
  refs: Set<string>;
  /** Images generated during this turn (rendered directly inside the chat bubble). */
  images: ChatImageAttachment[];
}

const VALID_PAGES: PageName[] = ["Brands", "Overview", "Brand kit", "Artifacts", "Assets", "Memory"];

export const BRAND_TOOL_DECLARATIONS: GeminiFunctionDeclaration[] = [
  {
    name: "get_brand_details",
    description:
      "Read a specific section of the active master_brand.json (with any unpublished drafts applied), including file health and missing fields.",
    parameters: {
      type: "OBJECT",
      properties: {
        section: {
          type: "STRING",
          enum: ["all", "identity", "colors", "palette", "typography", "assets", "layout", "rules", "health", "sources"],
          description: "Which section of master_brand.json to inspect.",
        },
      },
      required: ["section"],
    },
  },
  {
    name: "get_artifact_details",
    description:
      "Inspect generated artifacts (slide decks, documents, templates, visuals), their Brand Critic scores, exact brand violation findings, used tokens, and linked design-system rules. Omit query to list all artifacts, or pass an artifact name/id like 'Insurance sales deck' or 'SaaS agreement restyle'.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: {
          type: "STRING",
          description: "Optional artifact name or id to inspect in detail. Omit to list all artifacts.",
        },
      },
    },
  },
  {
    name: "get_design_system",
    description:
      "Read the extracted design-systems JSON files. Omit doc_id to list all planned documents (index.json), or pass a doc_id like 'presentation', 'pitch-deck', 'sales-proposal', 'one-pager', 'invoice', 'offer', 'business-letter', 'email-signature', 'order-form', or 'saas-agreement'.",
    parameters: {
      type: "OBJECT",
      properties: {
        doc_id: {
          type: "STRING",
          description: "Optional document id (e.g. 'presentation'). Omit to read index.json.",
        },
      },
    },
  },
  {
    name: "get_brand_evidence",
    description:
      "Read raw onboarding evidence from brand-file.json (measured tokens, rules, exemplars, open questions) to explain why a color/font was chosen or suggest values.",
    parameters: {
      type: "OBJECT",
      properties: {
        kind: {
          type: "STRING",
          enum: ["summary", "tokens", "rules", "exemplars", "questions", "evidence"],
          description: "Which part of brand-file.json to inspect.",
        },
        query: {
          type: "STRING",
          description: "Optional keyword filter to narrow results.",
        },
      },
      required: ["kind"],
    },
  },
  {
    name: "check_color_contrast",
    description:
      "Calculate WCAG 2.1 contrast ratios for a foreground hex color against a specific background hex or against the brand's background, surface, and primary colors.",
    parameters: {
      type: "OBJECT",
      properties: {
        foreground_hex: {
          type: "STRING",
          description: "6-digit hex color like #FF480B.",
        },
        background_hex: {
          type: "STRING",
          description: "Optional 6-digit background hex. If omitted, checks against the brand's background, surface, and primary.",
        },
      },
      required: ["foreground_hex"],
    },
  },
  {
    name: "stage_brand_edit",
    description:
      "Stage a draft edit to any field in master_brand.json by dot-path (e.g. 'identity.tagline', 'identity.target_audience', 'identity.tone_of_voice', 'identity.keywords', 'onboarding.vision', 'visuals.colors.primary', 'visuals.typography.mono_font', 'visuals.layout_preferences.border_radius', 'onboarding.palette.0.value'). Drafts appear in the UI preview and Review & publish bar without immediately overwriting disk.",
    parameters: {
      type: "OBJECT",
      properties: {
        path: {
          type: "STRING",
          description: "Dot-path on master_brand.json.",
        },
        value: {
          type: "STRING",
          description: "New string value (for text, hex color, or font fields). Use values_list instead for array fields like tone_of_voice or keywords.",
        },
        values_list: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "New string array value (for list fields like identity.tone_of_voice or identity.keywords).",
        },
        label: {
          type: "STRING",
          description: "Optional human-readable label for the diff view.",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "manage_brand_rule",
    description:
      "Stage an addition, edit, or removal of a rule in learned_preferences.presentation_rules, learned_preferences.visual_edit_rules, onboarding.avoid.colors, or onboarding.avoid.fonts.",
    parameters: {
      type: "OBJECT",
      properties: {
        action: {
          type: "STRING",
          enum: ["add", "edit", "remove"],
          description: "Operation to perform.",
        },
        target: {
          type: "STRING",
          enum: ["presentation_rules", "visual_edit_rules", "avoid_colors", "avoid_fonts"],
          description: "Which list to modify.",
        },
        value: {
          type: "STRING",
          description: "Rule text, hex color, or font name (required for add/edit; optional for remove if index is given).",
        },
        index: {
          type: "INTEGER",
          description: "0-based index for edit or remove.",
        },
      },
      required: ["action", "target"],
    },
  },
  {
    name: "publish_pending_edits",
    description:
      "Publish all currently staged draft edits to master_brand.json on disk, mark edited fields as confirmed, and bump rule_set_version. ONLY call this when the user explicitly asks to publish or save changes to disk.",
    parameters: {
      type: "OBJECT",
      properties: {},
    },
  },
  {
    name: "discard_pending_edits",
    description: "Discard all staged draft edits, or revert a single staged field by dot-path.",
    parameters: {
      type: "OBJECT",
      properties: {
        path: {
          type: "STRING",
          description: "Optional dot-path to revert. Omit to discard all pending drafts.",
        },
      },
    },
  },
  {
    name: "open_field_editor",
    description:
      "Open the dashboard's right-hand FieldEditor panel for a specific field path, optionally pre-filled with a suggested value so the user can review/tweak it manually.",
    parameters: {
      type: "OBJECT",
      properties: {
        path: {
          type: "STRING",
          description: "Dot-path on master_brand.json.",
        },
        preset: {
          type: "STRING",
          description: "Optional pre-filled string value.",
        },
        preset_list: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "Optional pre-filled list value for array fields.",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "navigate_page",
    description: "Switch the active dashboard page.",
    parameters: {
      type: "OBJECT",
      properties: {
        page: {
          type: "STRING",
          enum: VALID_PAGES,
          description: "Target dashboard page.",
        },
      },
      required: ["page"],
    },
  },
  {
    name: "generate_brand_image",
    description:
      "Generate an on-brand logo (logo_light, logo_dark, favicon) or marketing visual using Google's Gemini image models and stage it into the brand's assets.",
    parameters: {
      type: "OBJECT",
      properties: {
        kind: {
          type: "STRING",
          enum: ["visual", "logo_light", "logo_dark", "favicon"],
          description: "Type of asset to generate.",
        },
        prompt: {
          type: "STRING",
          description: "Visual description or optional logo style direction.",
        },
      },
      required: ["kind"],
    },
  },
];

function stageField(ctx: ToolContext, path: string, value: unknown, customLabel?: string) {
  const orig = get(ctx.brand, path);
  const label = customLabel || LABEL[path] || path;
  const from = fmt(orig);
  if (JSON.stringify(orig ?? null) === JSON.stringify(value)) {
    delete ctx.pending[path];
    ctx.actions.push({ type: "discard_edits", path });
    return { status: "unchanged", path, label };
  }
  ctx.pending[path] = { label, from, to: value };
  ctx.actions.push({ type: "stage_edit", path, label, from, to: value });
  return { status: "staged", path, label, from, to: value };
}

export async function executeBrandTool(
  name: string,
  rawArgs: Record<string, unknown> | undefined,
  ctx: ToolContext,
): Promise<Record<string, unknown>> {
  const args = rawArgs ?? {};
  const view = applyPending(ctx.brand, ctx.pending);

  switch (name) {
    case "get_brand_details": {
      const section = String(args.section || "all");
      ctx.refs.add("master_brand.json");
      if (section === "identity") return { identity: view.identity, summary: view.onboarding.summary, vision: view.onboarding.vision, sector: view.onboarding.sector };
      if (section === "colors") return { colors: view.visuals.colors, avoid_colors: view.onboarding.avoid.colors };
      if (section === "palette") return { palette: view.onboarding.palette };
      if (section === "typography") return { typography: view.visuals.typography, type_scale: view.onboarding.type_scale, avoid_fonts: view.onboarding.avoid.fonts };
      if (section === "assets") return { assets: view.visuals.assets };
      if (section === "layout") return { layout_preferences: view.visuals.layout_preferences };
      if (section === "rules") return { learned_preferences: view.learned_preferences, avoid: view.onboarding.avoid, rule_set_version: view.onboarding.rule_set_version };
      if (section === "health") {
        ctx.refs.add("File health");
        return { health: fileHealth(ctx.brand, ctx.pending), pending_count: Object.keys(ctx.pending).length, pending_paths: Object.keys(ctx.pending) };
      }
      if (section === "sources") {
        ctx.refs.add("Sources");
        return { sources: view.onboarding.sources, document_plan: view.onboarding.document_plan };
      }
      return { brand: view, health: fileHealth(ctx.brand, ctx.pending), pending: ctx.pending };
    }

    case "get_artifact_details": {
      const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
      ctx.refs.add("Artifacts");

      if (!q) {
        return {
          count: ARTIFACTS.length,
          artifacts: ARTIFACTS.map((a) => ({
            id: a.id,
            name: a.name,
            type: a.type,
            score: a.score,
            status: a.status,
            updated: a.updated,
            findings_count: a.criticFindings.length,
            design_system_id: a.designSystemId ?? null,
          })),
        };
      }

      const match =
        ARTIFACTS.find((a) => a.id.toLowerCase() === q || a.name.toLowerCase() === q) ??
        ARTIFACTS.find((a) => a.name.toLowerCase().includes(q) || a.id.toLowerCase().includes(q));

      if (!match) {
        return {
          error: `No artifact matching "${args.query}" found.`,
          available: ARTIFACTS.map((a) => a.name),
        };
      }

      ctx.refs.add(match.name);
      const designSystem = match.designSystemId
        ? await loadDesignSystemFile(ctx.brand.brand_id, match.designSystemId)
        : null;
      if (designSystem && match.designSystemId) {
        ctx.refs.add(`design-systems/${match.designSystemId}.json`);
      }

      return {
        artifact: match,
        design_system_summary: designSystem
          ? {
              document: designSystem.document,
              rules: designSystem.rules,
              status: designSystem.status,
              colors: designSystem.colors,
            }
          : null,
      };
    }

    case "get_design_system": {
      const docId = typeof args.doc_id === "string" && args.doc_id.trim() ? args.doc_id.trim() : undefined;
      const data = await loadDesignSystemFile(ctx.brand.brand_id, docId);
      if (!data) {
        return { error: `Design system "${docId ?? "index"}" not found for brand "${ctx.brand.brand_id}".` };
      }
      ctx.refs.add(docId ? `design-systems/${docId}.json` : "design-systems/index.json");
      return { doc_id: docId ?? "index", data };
    }

    case "get_brand_evidence": {
      const file = await loadBrandEvidenceFile(ctx.brand.brand_id);
      if (!file) return { error: `No brand-file.json found for "${ctx.brand.brand_id}".` };
      ctx.refs.add("brand-file.json");
      const kind = String(args.kind || "summary");
      const query = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";

      if (kind === "summary") {
        return {
          schema: file.schema,
          company: file.company,
          tokens_count: Array.isArray(file.tokens) ? file.tokens.length : 0,
          rules_count: Array.isArray(file.rules) ? file.rules.length : 0,
          evidence_count: Array.isArray(file.evidence) ? file.evidence.length : 0,
          questions_count: Array.isArray(file.questions) ? file.questions.length : 0,
          exemplars_count: Array.isArray(file.exemplars) ? file.exemplars.length : 0,
        };
      }

      const rawList = file[kind];
      if (!Array.isArray(rawList)) return { [kind]: rawList ?? null };
      const filtered = query
        ? rawList.filter((item) => JSON.stringify(item).toLowerCase().includes(query))
        : rawList;
      return { kind, total: filtered.length, items: filtered.slice(0, 25) };
    }

    case "check_color_contrast": {
      const fg = String(args.foreground_hex || "").trim().toUpperCase();
      if (!isHex(fg)) return { error: `Invalid foreground_hex "${fg}". Expected 6-digit hex like #004FE1.` };
      ctx.refs.add("Contrast check");

      const c = view.visuals.colors;
      const targets: Array<[string, string]> = [];
      if (typeof args.background_hex === "string" && args.background_hex.trim()) {
        const bg = args.background_hex.trim().toUpperCase();
        if (!isHex(bg)) return { error: `Invalid background_hex "${bg}". Expected 6-digit hex like #FFFFFF.` };
        targets.push([paletteName(view, bg) ?? bg, bg]);
      } else {
        if (isHex(c.background)) targets.push([`background (${paletteName(view, c.background) ?? c.background})`, c.background]);
        if (isHex(c.surface)) targets.push([`surface (${paletteName(view, c.surface) ?? c.surface})`, c.surface]);
        if (isHex(c.primary)) targets.push([`primary (${paletteName(view, c.primary) ?? c.primary})`, c.primary]);
        if (isHex(c.text_primary)) targets.push([`text_primary (${paletteName(view, c.text_primary) ?? c.text_primary})`, c.text_primary]);
      }

      const checks = targets.map(([label, bg]) => {
        const ratio = Number(contrast(fg, bg).toFixed(2));
        return {
          against: label,
          background_hex: bg,
          ratio,
          wcag_aa_normal: ratio >= 4.5,
          wcag_aa_large: ratio >= 3.0,
          wcag_aaa: ratio >= 7.0,
        };
      });

      const onAvoidList = view.onboarding.avoid.colors.some((x) => x.toLowerCase() === fg.toLowerCase());
      return { foreground_hex: fg, palette_name: paletteName(view, fg), on_avoid_list: onAvoidList, checks };
    }

    case "stage_brand_edit": {
      const path = String(args.path || "").trim();
      if (!path) return { error: "path is required." };
      const type = fieldType(path);
      const value = Array.isArray(args.values_list)
        ? args.values_list.map((x) => String(x).trim()).filter(Boolean)
        : type === "list" && typeof args.value === "string"
          ? args.value.split(",").map((x) => x.trim()).filter(Boolean)
          : args.value !== undefined
            ? String(args.value).trim()
            : undefined;

      if (value === undefined) return { error: "Provide value (string) or values_list (string[])." };

      const warnings: string[] = [];
      if (type === "color") {
        const hex = String(value).toUpperCase();
        if (!isHex(hex)) return { error: `Invalid hex color "${value}". Use a 6-digit hex like #004FE1.` };
        if (view.onboarding.avoid.colors.some((c) => c.toLowerCase() === hex.toLowerCase())) {
          warnings.push(`${hex} is on ${view.identity.name}'s avoid list.`);
        }
        const res = stageField(ctx, path, hex, typeof args.label === "string" ? args.label : undefined);
        ctx.refs.add("Drafts");
        return { ...res, warnings };
      }

      if (type === "font" && typeof value === "string") {
        if (view.onboarding.avoid.fonts.some((f) => value.toLowerCase().includes(f.toLowerCase()))) {
          warnings.push(`${value} is on ${view.identity.name}'s avoid list.`);
        }
      }

      const res = stageField(ctx, path, value, typeof args.label === "string" ? args.label : undefined);
      ctx.refs.add("Drafts");
      return { ...res, warnings };
    }

    case "manage_brand_rule": {
      const action = String(args.action || "");
      const target = String(args.target || "");
      const value = typeof args.value === "string" ? args.value.trim() : "";
      const index = typeof args.index === "number" ? args.index : undefined;

      const targetMap: Record<string, { path: string; label: string; isHex?: boolean }> = {
        presentation_rules: { path: "learned_preferences.presentation_rules", label: "Presentation rules" },
        visual_edit_rules: { path: "learned_preferences.visual_edit_rules", label: "Visual edit rules" },
        avoid_colors: { path: "onboarding.avoid.colors", label: "Avoid colors", isHex: true },
        avoid_fonts: { path: "onboarding.avoid.fonts", label: "Avoid fonts" },
      };

      const cfg = targetMap[target];
      if (!cfg) return { error: `Unknown target "${target}".` };

      const current = [...((get(view, cfg.path) as string[] | undefined) ?? [])];

      if (action === "add") {
        if (!value) return { error: "value is required for add." };
        const normalized = cfg.isHex ? value.toUpperCase() : value;
        if (cfg.isHex && !isHex(normalized)) return { error: `Invalid hex color "${value}".` };
        if (!current.includes(normalized)) current.push(normalized);
      } else if (action === "edit") {
        if (index === undefined || index < 0 || index >= current.length) {
          return { error: `Invalid index ${index}. List has ${current.length} items.` };
        }
        if (!value) return { error: "value is required for edit." };
        const normalized = cfg.isHex ? value.toUpperCase() : value;
        if (cfg.isHex && !isHex(normalized)) return { error: `Invalid hex color "${value}".` };
        current[index] = normalized;
      } else if (action === "remove") {
        if (index !== undefined && index >= 0 && index < current.length) {
          current.splice(index, 1);
        } else if (value) {
          const idx = current.findIndex((item) => item.toLowerCase() === value.toLowerCase());
          if (idx === -1) return { error: `"${value}" not found in ${target}.` };
          current.splice(idx, 1);
        } else {
          return { error: "Provide index or value to remove." };
        }
      } else {
        return { error: `Unknown action "${action}".` };
      }

      const res = stageField(ctx, cfg.path, current, cfg.label);
      ctx.refs.add("Rules");
      return { ...res, items: current };
    }

    case "publish_pending_edits": {
      const count = Object.keys(ctx.pending).length;
      if (count === 0) return { status: "no_pending_edits", message: "There are no unpublished drafts to save." };
      const published = publishPending(ctx.brand, ctx.pending);
      await saveBrand(published);
      ctx.brand = published;
      for (const k of Object.keys(ctx.pending)) delete ctx.pending[k];
      ctx.actions.push({ type: "brand_published", brand: published, count });
      ctx.refs.add(`v${published.onboarding.rule_set_version}`);
      return {
        status: "published",
        count,
        rule_set_version: published.onboarding.rule_set_version,
        updated_at: published.updated_at,
      };
    }

    case "discard_pending_edits": {
      const path = typeof args.path === "string" && args.path.trim() ? args.path.trim() : undefined;
      if (path) {
        delete ctx.pending[path];
        ctx.actions.push({ type: "discard_edits", path });
        return { status: "discarded", path };
      }
      const count = Object.keys(ctx.pending).length;
      for (const k of Object.keys(ctx.pending)) delete ctx.pending[k];
      ctx.actions.push({ type: "discard_edits" });
      return { status: "discarded_all", count };
    }

    case "open_field_editor": {
      const path = String(args.path || "").trim();
      if (!path) return { error: "path is required." };
      const preset = Array.isArray(args.preset_list)
        ? args.preset_list.map((x) => String(x))
        : typeof args.preset === "string"
          ? args.preset
          : undefined;
      ctx.actions.push({ type: "open_editor", path, label: LABEL[path] ?? path, preset });
      return { status: "editor_opened", path, preset };
    }

    case "navigate_page": {
      const page = String(args.page || "") as PageName;
      if (!VALID_PAGES.includes(page)) return { error: `Invalid page "${page}".` };
      ctx.actions.push({ type: "navigate", page });
      return { status: "navigated", page };
    }

    case "generate_brand_image": {
      const kind = (String(args.kind || "visual") as AssetKind);
      const prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
      const labelMap: Record<AssetKind, string> = {
        logo_light: "Logo (light)",
        logo_dark: "Logo (dark)",
        favicon: "Favicon",
        visual: prompt ? (prompt.length > 36 ? `${prompt.slice(0, 36)}…` : prompt) : "Generated visual",
      };
      try {
        const result = await generateBrandAssetImage({ brand: view, prompt, kind });
        ctx.refs.add("Nano Banana");
        if (kind === "logo_light" || kind === "logo_dark" || kind === "favicon") {
          stageField(ctx, `visuals.assets.${kind}`, result.url);
        } else {
          const cur = [...view.visuals.assets.generated_assets];
          if (!cur.includes(result.url)) cur.unshift(result.url);
          stageField(ctx, "visuals.assets.generated_assets", cur, "Generated assets");
        }
        const image: ChatImageAttachment = {
          url: result.url,
          label: labelMap[kind],
          kind,
          model: result.model,
        };
        ctx.images.push(image);
        ctx.actions.push({ type: "image_generated", image, prompt: prompt || labelMap[kind] });
        ctx.actions.push({ type: "navigate", page: "Assets" });
        return { status: "generated", url: result.url, model: result.model, kind };
      } catch (err) {
        return { error: err instanceof Error ? err.message : "Image generation failed" };
      }
    }

    default:
      return { error: `Unknown tool "${name}".` };
  }
}
