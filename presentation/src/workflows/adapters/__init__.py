"""Unified Pipeline Adapters Registry (`src/workflows/adapters/__init__.py`).

Registers all 8 Markedown product generation pipeline adapters with
`src.workflows.engine` automatically on import so `get_adapter(pipeline_type)`
immediately resolves every canonical `PipelineType`.
"""

from __future__ import annotations

from src.workflows.adapters.collateral_adapter import SalesCollateralPipelineAdapter
from src.workflows.adapters.document_adapter import BusinessDocumentPipelineAdapter
from src.workflows.adapters.landing_page_adapter import LandingPagePipelineAdapter
from src.workflows.adapters.merch_adapter import MerchPackPipelineAdapter
from src.workflows.adapters.motion_adapter import MotionReelPipelineAdapter
from src.workflows.adapters.presentation_adapter import PresentationPipelineAdapter
from src.workflows.adapters.svg_adapter import BrandSvgPipelineAdapter
from src.workflows.adapters.visual_adapter import VisualAssetPipelineAdapter
from src.workflows.engine import PIPELINE_ADAPTERS, PipelineAdapter, register_adapter
from src.workflows.schemas import PipelineType


def register_all_adapters() -> dict[PipelineType, PipelineAdapter]:
    """Instantiate and register all 8 Markedown `PipelineAdapter` implementations."""
    adapters: tuple[PipelineAdapter, ...] = (
        PresentationPipelineAdapter(),
        MerchPackPipelineAdapter(),
        BusinessDocumentPipelineAdapter(),
        SalesCollateralPipelineAdapter(),
        LandingPagePipelineAdapter(),
        BrandSvgPipelineAdapter(),
        VisualAssetPipelineAdapter(),
        MotionReelPipelineAdapter(),
    )
    for adapter in adapters:
        register_adapter(adapter)
    return dict(PIPELINE_ADAPTERS)


register_all_adapters()

__all__ = [
    "BrandSvgPipelineAdapter",
    "BusinessDocumentPipelineAdapter",
    "LandingPagePipelineAdapter",
    "MerchPackPipelineAdapter",
    "MotionReelPipelineAdapter",
    "PresentationPipelineAdapter",
    "SalesCollateralPipelineAdapter",
    "VisualAssetPipelineAdapter",
    "register_all_adapters",
]
