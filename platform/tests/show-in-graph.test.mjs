// "Show me …" in Copilot selects a node in the Brand Graph: the request has to land on the node a person means.
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const platformRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL?.startsWith("file:") ? fileURLToPath(context.parentURL) : null;
    const ours = parent && !parent.includes(`${path.sep}node_modules${path.sep}`);
    let base = null;
    if (specifier.startsWith("@/")) base = path.join(platformRoot, "src", specifier.slice(2));
    else if (ours && /^\.{1,2}\//.test(specifier) && !path.extname(specifier)) base = path.resolve(path.dirname(parent), specifier);
    if (base) for (const ext of [".ts", ".tsx", "/index.ts"]) if (fs.existsSync(base + ext)) return nextResolve(pathToFileURL(base + ext).href, context);
    return nextResolve(specifier, context);
  },
});

const { matchGraphNodes } = await import("../src/lib/graph-tools.ts");

// shaped like the telli graph the Unified Studio shows
const nodes = [
  { id: "token:color:primary", layer: "token", kind: "color_token", label: "Primary Color (Hero blue)", value: "#004FE1", blast_radius: 17 },
  { id: "token:color:secondary", layer: "token", kind: "color_token", label: "Secondary Color (Medium blue)", value: "#2C72F5", blast_radius: 17 },
  { id: "token:color:accent", layer: "token", kind: "color_token", label: "Accent Color (Orange)", value: "#FF480B", blast_radius: 17 },
  { id: "token:avoid:color:000000", layer: "token", kind: "avoid_color", label: "Avoid Color: #000000", value: "#000000", status: "confirmed" },
  { id: "token:avoid:font:arial", layer: "token", kind: "avoid_font", label: "Avoid Font: Arial", value: "Arial", status: "confirmed" },
  { id: "token:font:body", layer: "token", kind: "font_token", label: "Body Font: ABC Diatype", value: "ABC Diatype", blast_radius: 17 },
  { id: "rule:presentation_rules:0-94c6c0", layer: "rule", kind: "presentation_rules", label: "[Presentation] Set body text in ABC Diatype; avoid Arial.", value: "Set body text in ABC Diatype; avoid Arial." },
  { id: "design_system:pitch-deck", layer: "design_system", kind: "design_system", label: "Pitch / sales deck", value: "Slide deck · screen" },
  { id: "source:brand.telli.com/colors", layer: "source", kind: "web", label: "brand.telli.com/colors", value: "https://brand.telli.com/colors" },
];
const top = (q) => matchGraphNodes(nodes, q)[0]?.id;

test("a node id, a hex value or a name each select the node a person means", () => {
  assert.equal(top("token:color:accent"), "token:color:accent");
  assert.equal(top("#FF480B"), "token:color:accent");
  assert.equal(top("#ff480b"), "token:color:accent");
  assert.equal(top("accent color"), "token:color:accent");
  assert.equal(top("the orange"), "token:color:accent");
  assert.equal(top("hero blue"), "token:color:primary");
  assert.equal(top("pitch deck"), "design_system:pitch-deck");
  assert.equal(top("brand.telli.com/colors"), "source:brand.telli.com/colors");
});

test("a request for the rejected font finds the avoid token, the Arial rule comes next", () => {
  const ids = matchGraphNodes(nodes, "Arial").map((n) => n.id);
  assert.equal(ids[0], "token:avoid:font:arial");
  assert.ok(ids.includes("rule:presentation_rules:0-94c6c0"));
});

test("nothing matching selects nothing", () => {
  assert.deepEqual(matchGraphNodes(nodes, "zzzz"), []);
  assert.deepEqual(matchGraphNodes(nodes, "   "), []);
});
