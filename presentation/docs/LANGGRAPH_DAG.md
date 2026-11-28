# Markedown — LangGraph Presentation & Brand Design System DAG

Generated directly from `build_presentation_graph().get_graph().draw_mermaid()` in [src/agents/graph.py](file:///Users/lucashud/projects/Markedown/src/agents/graph.py).

## Mermaid Graph

```mermaid
---
config:
  flowchart:
    curve: linear
---
graph TD;
	__start__([<p>__start__</p>]):::first
	load_brand_context(load_brand_context)
	build_brand_design_tools(build_brand_design_tools)
	narrative_planner(narrative_planner)
	slide_designer(slide_designer)
	visual_editor(visual_editor)
	brand_critic(brand_critic)
	render_artifacts(render_artifacts)
	sync_memory_to_qontext(sync_memory_to_qontext)
	__end__([<p>__end__</p>]):::last
	__start__ --> load_brand_context;
	load_brand_context --> build_brand_design_tools;
	build_brand_design_tools --> narrative_planner;
	narrative_planner --> slide_designer;
	slide_designer --> visual_editor;
	visual_editor --> brand_critic;
	render_artifacts --> sync_memory_to_qontext;
	sync_memory_to_qontext --> __end__;
	brand_critic -.-> slide_designer;
	brand_critic -.-> render_artifacts;
	classDef default fill:#f2f0ff,line-height:1.2
	classDef first fill-opacity:0
	classDef last fill:#bfb6fc
```

## Node & Model Routing Summary

| Node | Role | Gemini Model / Backing Service |
| :--- | :--- | :--- |
| `load_brand_context` | Loads `master_brand.json` & queries Qontext rules | `BrandStore` + `QontextClient` |
| `build_brand_design_tools` | Compiles per-brand CSS tokens, Tailwind config, W3C tokens, WCAG 2.1 contrast audit & interactive Component Workbench | `kit_builder.py` + `consistency_tools.py` |
| `narrative_planner` | Plans slide-by-slide narrative arc & layout archetypes | **Gemini 4 Argon** (`gemini-4-argon`) |
| `slide_designer` | Generates structured `SlideDeck` AST & handles critic revisions | **Gemini 3.1 Flash** (`gemini-3.1-flash`) |
| `visual_editor` | Optional visual generation & brand color harmonization | **Nano Banana 2 / Pro** (`gemini-3.1-flash-image` / `gemini-3-pro-image`) |
| `brand_critic` | Audits WCAG contrast, copy consistency, ≤4 bullet density, and layout variety (loops max 2x if score < 85) | **Gemini 3.1 Flash** (`gemini-3.1-flash`) + `consistency_tools.py` |
| `render_artifacts` | Compiles `SlideDeck` AST into Reveal.js HTML & JSON | `html_deck.py` |
| `sync_memory_to_qontext` | Records presentation summary & learned rules to Qontext | `QontextClient` |
