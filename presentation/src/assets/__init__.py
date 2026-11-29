"""Curated Studio Blank Base Templates & Custom Brand Upload Catalog (`src/assets`)."""

from src.assets.base_catalog import (
    ALLOWED_ITEM_TYPES,
    BUILTIN_BASE_TEMPLATES_DIR,
    CUSTOM_BASE_TEMPLATES_DIR,
    PROJECT_ROOT,
    BaseTemplateCatalog,
    BaseTemplateEntry,
    PrintZoneSpec,
    compose_base_template_preview,
    list_base_templates,
    resolve_base_template,
    save_custom_base_template,
)

__all__ = [
    "ALLOWED_ITEM_TYPES",
    "BUILTIN_BASE_TEMPLATES_DIR",
    "CUSTOM_BASE_TEMPLATES_DIR",
    "PROJECT_ROOT",
    "BaseTemplateCatalog",
    "BaseTemplateEntry",
    "PrintZoneSpec",
    "compose_base_template_preview",
    "list_base_templates",
    "resolve_base_template",
    "save_custom_base_template",
]
