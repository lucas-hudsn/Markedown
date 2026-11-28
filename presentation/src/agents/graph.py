"""Main LangGraph Presentation Generator Workflow & CLI Entrypoint (Step 1.4).

Pipeline:
    LoadBrandContext
      -> BuildAndLintDesignMD (`DESIGN.md` Compiler, Spec Linter & WCAG Audit)
      -> NarrativePlanner (Gemini 4 Argon `gemini-4-argon`)
      -> SlideDesigner (Gemini 3.1 Flash `gemini-3.1-flash`)
      -> OptionalNanoBanana (Nano Banana 2 `gemini-3.1-flash-image`)
      -> BrandCritic (Gemini 3.1 Flash `gemini-3.1-flash` + `lint_artifact_against_design_md`)
      -> [Conditional Loop back to SlideDesigner (max 2 retries) OR RenderArtifacts]
      -> SyncMemoryToQontext
"""

from __future__ import annotations

import argparse
import json
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

from src.agents.nodes.brand_critic import brand_critic
from src.agents.nodes.context_loader import load_brand_context
from src.agents.nodes.planner import narrative_planner
from src.agents.nodes.slide_designer import slide_designer
from src.agents.nodes.visual_editor import visual_editor
from src.agents.state import PresentationState
from src.agents.tool_use_engine import (
    invoke_load_design_skill_tool,
    invoke_resolve_sebastian_tokens_tool,
)
from src.context.brand_store import DEFAULT_BRAND_PATH
from src.context.qontext_client import record_artifact_memory
from src.design_tools.design_md import lint_artifact_against_design_md
from src.design_tools.kit_builder import build_brand_design_kit
from src.renderers.html_deck import save_rendered_artifacts


def build_brand_design_tools_node(state: PresentationState) -> dict[str, Any]:
    """Node 1b — Compile per-brand `DESIGN.md`, resolve Sebastian's DTCG tokens via tool calls, and build Design System Kit."""
    brand = state["brand"]
    output_dir = state.get("output_dir")
    kits_dir = f"{output_dir}/brand_kits" if output_dir else None
    kit_info = build_brand_design_kit(brand=brand, output_dir=kits_dir)

    _, skill_call = invoke_load_design_skill_tool(
        skill_id="sebastian-design-tokens",
        model="gemini-4-argon",
        node="build_brand_design_tools",
    )
    token_bundle, token_call = invoke_resolve_sebastian_tokens_tool(
        brand=brand,
        model="gemini-4-argon",
        node="build_brand_design_tools",
    )

    design_md_path = Path(kit_info["design_md_path"])
    design_md_text = design_md_path.read_text(encoding="utf-8") if design_md_path.exists() else ""
    design_md_lint = kit_info.get("design_md_lint", {})

    tool_calls = list(state.get("tool_calls", []))
    tool_calls.extend([skill_call.model_dump(mode="json"), token_call.model_dump(mode="json")])

    events = list(state.get("events", []))
    events.append(
        {
            "node": "build_brand_design_tools",
            "status": "completed",
            "design_kit": kit_info,
            "design_md_lint": design_md_lint,
            "sebastian_tokens_count": len(token_bundle.tokens),
            "tool_calls": [skill_call.tool_name, token_call.tool_name],
            "message": (
                f"Compiled & linted DESIGN.md + {len(token_bundle.tokens)} Sebastian DTCG tokens "
                f"(valid={design_md_lint.get('valid', True)}, WCAG score={kit_info['wcag_score']}/100) "
                f"at {kit_info['design_md_path']}."
            ),
        }
    )
    return {
        "design_kit": kit_info,
        "design_md": design_md_text,
        "design_md_lint": design_md_lint,
        "sebastian_token_bundle": token_bundle.model_dump(mode="json"),
        "tool_calls": tool_calls,
        "events": events,
    }


def render_artifacts_node(state: PresentationState) -> dict[str, Any]:
    """Node 6 — Compile the approved `SlideDeck` into HTML/Reveal.js and JSON artifacts, then post-render lint."""
    deck = state["deck"]
    brand = state["brand"]
    design_md_text = state.get("design_md", "")
    output_dir = state.get("output_dir")
    paths = save_rendered_artifacts(deck=deck, brand=brand, output_dir=output_dir)

    html_content = Path(paths["html_path"]).read_text(encoding="utf-8")
    post_render_lint = lint_artifact_against_design_md(
        brand=brand,
        deck=deck,
        html_content=html_content,
        design_md_text=design_md_text,
    )
    paths_with_lint: dict[str, Any] = {
        **paths,
        "design_md_path": state.get("design_kit", {}).get("design_md_path", ""),
        "artifact_lint_passed": post_render_lint.passed,
        "artifact_lint_score": post_render_lint.score,
    }

    events = list(state.get("events", []))
    events.append(
        {
            "node": "render_artifacts",
            "status": "completed",
            "artifacts": paths_with_lint,
            "artifact_lint": post_render_lint.model_dump(mode="json"),
            "message": (
                f"Rendered HTML deck ({paths['html_path']}) and JSON payload ({paths['json_path']}); "
                f"DESIGN.md artifact lint score: {post_render_lint.score}/100."
            ),
        }
    )
    return {
        "rendered_artifacts": paths_with_lint,
        "artifact_lint": post_render_lint.model_dump(mode="json"),
        "events": events,
    }


def sync_memory_to_qontext_node(state: PresentationState) -> dict[str, Any]:
    """Final Node — Save deck summary, DESIGN.md lint receipt & brand decisions back to Qontext memory."""
    brand = state["brand"]
    deck = state["deck"]
    critique = state.get("critique")
    artifact_lint = state.get("artifact_lint", {})
    score_str = f"{critique.score}/100" if critique else "N/A"
    lint_score_str = f"{artifact_lint.get('score', 100)}/100"

    summary = (
        f"Generated {len(deck.slides)}-slide presentation '{deck.title}' "
        f"(deck_id={deck.deck_id}, critic_score={score_str}, design_md_lint={lint_score_str}) "
        f"for prompt: '{deck.user_prompt}'."
    )
    receipt = record_artifact_memory(
        brand_id=brand.brand_id,
        artifact_type="presentation",
        summary=summary,
    )

    events = list(state.get("events", []))
    events.append(
        {
            "node": "sync_memory_to_qontext",
            "status": "completed",
            "receipt": receipt,
            "message": f"Synced presentation summary & DESIGN.md receipt to Qontext memory ({receipt['history_file']}).",
        }
    )
    return {
        "qontext_sync_receipt": receipt,
        "events": events,
    }


def _route_after_critic(state: PresentationState) -> str:
    """Route back to `slide_designer` if violations exist and retries remain."""
    critique = state.get("critique")
    revision_count = state.get("revision_count", 0)
    max_revisions = state.get("max_revisions", 2)

    if critique and not critique.passed and revision_count < max_revisions:
        return "slide_designer"
    return "render_artifacts"


class _FallbackDrawableGraph:
    """Implements LangGraph's `get_graph().draw_mermaid()` interface for offline environments."""

    def __init__(
        self,
        nodes: dict[str, Callable[[PresentationState], dict[str, Any]]],
        edges: dict[str, str],
        conditional_edges: dict[str, tuple[Callable[[PresentationState], str], dict[str, str]]],
        entry_point: str,
    ) -> None:
        self.nodes = nodes
        self.edges = edges
        self.conditional_edges = conditional_edges
        self.entry_point = entry_point

    def draw_mermaid(self) -> str:
        lines = [
            "---",
            "config:",
            "  flowchart:",
            "    curve: linear",
            "---",
            "graph TD;",
            "\t__start__([<p>__start__</p>]):::first",
        ]
        for node_name in self.nodes:
            lines.append(f"\t{node_name}({node_name})")
        lines.append("\t__end__([<p>__end__</p>]):::last")

        lines.append(f"\t__start__ --> {self.entry_point};")
        for src, dst in self.edges.items():
            target = "__end__" if dst == "__end__" else dst
            lines.append(f"\t{src} --> {target};")

        for src, (_, mapping) in self.conditional_edges.items():
            for route_label, dst in mapping.items():
                target = "__end__" if dst == "__end__" else dst
                if route_label == dst:
                    lines.append(f"\t{src} -.-> {target};")
                else:
                    lines.append(f"\t{src} -. &nbsp;{route_label}&nbsp; .-> {target};")

        lines.extend(
            [
                "\tclassDef default fill:#f2f0ff,line-height:1.2",
                "\tclassDef first fill-opacity:0",
                "\tclassDef last fill:#bfb6fc",
            ]
        )
        return "\n".join(lines) + "\n"


class _CompiledFallbackGraph:
    """Lightweight LangGraph-compatible compiled state machine for offline environments."""

    def __init__(
        self,
        nodes: dict[str, Callable[[PresentationState], dict[str, Any]]],
        edges: dict[str, str],
        conditional_edges: dict[str, tuple[Callable[[PresentationState], str], dict[str, str]]],
        entry_point: str,
    ) -> None:
        self.nodes = nodes
        self.edges = edges
        self.conditional_edges = conditional_edges
        self.entry_point = entry_point

    def get_graph(self, xray: bool = False) -> _FallbackDrawableGraph:
        return _FallbackDrawableGraph(
            nodes=self.nodes,
            edges=self.edges,
            conditional_edges=self.conditional_edges,
            entry_point=self.entry_point,
        )

    def stream(self, initial_state: PresentationState) -> Iterator[dict[str, PresentationState]]:
        state: PresentationState = dict(initial_state)  # type: ignore[assignment]
        current: str | None = self.entry_point

        while current and current != "__end__":
            node_fn = self.nodes[current]
            updates = node_fn(state)
            state.update(updates)  # type: ignore[typeddict-item]
            yield {current: dict(state)}  # type: ignore[misc]

            if current in self.conditional_edges:
                router_fn, mapping = self.conditional_edges[current]
                route_key = router_fn(state)
                current = mapping.get(route_key, route_key)
            else:
                current = self.edges.get(current, "__end__")

    def invoke(self, initial_state: PresentationState) -> PresentationState:
        final_state: PresentationState = dict(initial_state)  # type: ignore[assignment]
        for step_output in self.stream(initial_state):
            for node_state in step_output.values():
                final_state = node_state
        return final_state


def build_presentation_graph() -> Any:
    """Build and compile the LangGraph `StateGraph` for the Presentation Generator."""
    try:
        from langgraph.graph import END, START, StateGraph  # type: ignore

        workflow = StateGraph(PresentationState)
        workflow.add_node("load_brand_context", load_brand_context)
        workflow.add_node("build_brand_design_tools", build_brand_design_tools_node)
        workflow.add_node("narrative_planner", narrative_planner)
        workflow.add_node("slide_designer", slide_designer)
        workflow.add_node("visual_editor", visual_editor)
        workflow.add_node("brand_critic", brand_critic)
        workflow.add_node("render_artifacts", render_artifacts_node)
        workflow.add_node("sync_memory_to_qontext", sync_memory_to_qontext_node)

        workflow.add_edge(START, "load_brand_context")
        workflow.add_edge("load_brand_context", "build_brand_design_tools")
        workflow.add_edge("build_brand_design_tools", "narrative_planner")
        workflow.add_edge("narrative_planner", "slide_designer")
        workflow.add_edge("slide_designer", "visual_editor")
        workflow.add_edge("visual_editor", "brand_critic")
        workflow.add_conditional_edges(
            "brand_critic",
            _route_after_critic,
            {
                "slide_designer": "slide_designer",
                "render_artifacts": "render_artifacts",
            },
        )
        workflow.add_edge("render_artifacts", "sync_memory_to_qontext")
        workflow.add_edge("sync_memory_to_qontext", END)
        return workflow.compile()
    except ImportError:
        nodes = {
            "load_brand_context": load_brand_context,
            "build_brand_design_tools": build_brand_design_tools_node,
            "narrative_planner": narrative_planner,
            "slide_designer": slide_designer,
            "visual_editor": visual_editor,
            "brand_critic": brand_critic,
            "render_artifacts": render_artifacts_node,
            "sync_memory_to_qontext": sync_memory_to_qontext_node,
        }
        edges = {
            "load_brand_context": "build_brand_design_tools",
            "build_brand_design_tools": "narrative_planner",
            "narrative_planner": "slide_designer",
            "slide_designer": "visual_editor",
            "visual_editor": "brand_critic",
            "render_artifacts": "sync_memory_to_qontext",
            "sync_memory_to_qontext": "__end__",
        }
        conditional_edges = {
            "brand_critic": (
                _route_after_critic,
                {
                    "slide_designer": "slide_designer",
                    "render_artifacts": "render_artifacts",
                },
            )
        }
        return _CompiledFallbackGraph(
            nodes=nodes,
            edges=edges,
            conditional_edges=conditional_edges,
            entry_point="load_brand_context",
        )


def run_presentation_workflow(
    prompt: str,
    brand_path: str | None = None,
    slide_count: int = 7,
    enable_nano_banana: bool = True,
    output_dir: str | None = None,
) -> PresentationState:
    """Execute the full Phase 1 presentation workflow and return the final state."""
    graph = build_presentation_graph()
    initial_state: PresentationState = {
        "brand_path": brand_path or str(DEFAULT_BRAND_PATH),
        "user_prompt": prompt,
        "slide_count": slide_count,
        "enable_nano_banana": enable_nano_banana,
        "revision_count": 0,
        "max_revisions": 2,
        "events": [],
    }
    if output_dir:
        initial_state["output_dir"] = output_dir
    return graph.invoke(initial_state)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Run the Markedown LangGraph + Gemini Presentation Generator"
    )
    parser.add_argument(
        "--brand",
        type=str,
        default=str(DEFAULT_BRAND_PATH),
        help="Path to master_brand.json",
    )
    parser.add_argument(
        "--prompt",
        type=str,
        default="Precision CNC capabilities & quality assurance pitch deck for machine builders",
        help="Presentation topic or goal",
    )
    parser.add_argument(
        "--slides",
        type=int,
        default=7,
        help="Target number of slides (default: 7)",
    )
    parser.add_argument(
        "--no-nano-banana",
        action="store_true",
        help="Skip optional Nano Banana 2 visual generation pass",
    )
    parser.add_argument(
        "--draw-mermaid",
        action="store_true",
        help="Output the compiled LangGraph Mermaid DAG via graph.get_graph().draw_mermaid() and exit",
    )
    args = parser.parse_args()

    if args.draw_mermaid:
        graph = build_presentation_graph()
        mermaid_str = graph.get_graph().draw_mermaid()
        root = Path(__file__).resolve().parents[2]
        mmd_path = root / "outputs" / "langgraph_dag.mmd"
        mmd_path.parent.mkdir(parents=True, exist_ok=True)
        mmd_path.write_text(mermaid_str, encoding="utf-8")
        print(mermaid_str)
        return

    final_state = run_presentation_workflow(
        prompt=args.prompt,
        brand_path=args.brand,
        slide_count=args.slides,
        enable_nano_banana=not args.no_nano_banana,
    )
    deck = final_state["deck"]
    critique = final_state["critique"]
    artifacts = final_state["rendered_artifacts"]

    print(
        json.dumps(
            {
                "deck_id": deck.deck_id,
                "title": deck.title,
                "slide_count": len(deck.slides),
                "critic_score": critique.score,
                "critic_passed": critique.passed,
                "design_md_lint": final_state.get("design_md_lint"),
                "artifact_lint": final_state.get("artifact_lint"),
                "model_routing": deck.model_routing,
                "artifacts": artifacts,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
