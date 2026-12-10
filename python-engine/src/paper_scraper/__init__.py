"""
Research Paper Scraping Engine.
High-coverage academic research paper discovery and extraction powered by Scrapy.
"""

from __future__ import annotations

import importlib
from typing import Any

__version__ = "0.2.0"

_LAZY_EXPORTS = {
    "ScrapySearchEngine": ("paper_scraper.engine", "ScrapySearchEngine"),
    "SearchEngine": ("paper_scraper.engine", "SearchEngine"),
    "JobStorage": ("paper_scraper.jobs.state", "JobStorage"),
    "PaperResult": ("paper_scraper.models", "PaperResult"),
    "QueryFilter": ("paper_scraper.models", "QueryFilter"),
    "SourceDescriptor": ("paper_scraper.models", "SourceDescriptor"),
    "RelevanceScorer": ("paper_scraper.ranking.relevance", "RelevanceScorer"),
    "Deduplicator": ("paper_scraper.deduplication.dedup", "Deduplicator"),
    "validate_url": ("paper_scraper.security", "validate_url"),
    "is_safe_redirect": ("paper_scraper.security", "is_safe_redirect"),
}

__all__ = list(_LAZY_EXPORTS.keys())


def __getattr__(name: str) -> Any:
    target = _LAZY_EXPORTS.get(name)
    if target is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    module_name, attr_name = target
    mod = importlib.import_module(module_name)
    val = getattr(mod, attr_name)
    globals()[name] = val
    return val
