"""
Scrapy downloader middlewares and logging.
"""

from __future__ import annotations

import importlib
from typing import Any

from paper_scraper.middleware.logging import configure_engine_logging

_LAZY_MIDDLEWARES = {
    "AntiSsrfDownloaderMiddleware": ("paper_scraper.middleware.anti_ssrf", "AntiSsrfDownloaderMiddleware"),
    "ScholarRetryMiddleware": ("paper_scraper.middleware.retry", "ScholarRetryMiddleware"),
}

__all__ = ["AntiSsrfDownloaderMiddleware", "ScholarRetryMiddleware", "configure_engine_logging"]


def __getattr__(name: str) -> Any:
    target = _LAZY_MIDDLEWARES.get(name)
    if target is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    module_name, attr_name = target
    mod = importlib.import_module(module_name)
    val = getattr(mod, attr_name)
    globals()[name] = val
    return val
