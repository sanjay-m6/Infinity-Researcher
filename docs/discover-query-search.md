# Discover Papers Query Search & Filtering

> **Updated Reference**: For the complete frontend + backend system architecture, Mermaid data-flow diagrams, 5-phase PDF resolution & access-required pipeline, atomic download manager, grounded AI/RAG Paper Assistant, and IPC tables for the **Discover Papers** page, see **[DISCOVER_PAGE_ARCHITECTURE.md](file:///c:/Infinity-Researcher/docs/DISCOVER_PAGE_ARCHITECTURE.md)**.

---

## 1. Overview

The **Discover Papers** page ([`DiscoverView.tsx`](file:///c:/Infinity-Researcher/src/features/discover/DiscoverView.tsx)) implements a live, local-first academic search workflow combining:
- **Dual Streaming Search Backends**:
  - **Rust Native Engine** (`WebsiteSearchEngine`): Parallel `JoinSet` + `Semaphore(4)` over 9 registered source entries (`arxiv`, `biorxiv`, `medrxiv`, `plos`, `nature_srep`, `pmc`, `ieee_xplore`, `acm_dl`, `google_scholar`) with `35s` per-source timeout, `45s` overall job deadline, and `UrlGuard` anti-SSRF validation.
  - **Python Sidecar Engine** (`PythonEngineService` -> `ScrapySearchEngine`): Versioned JSON Lines subprocess bridge (`PROTOCOL_VERSION = "1.0.0"`) over 12 registered adapters (`arxiv`, `biorxiv`, `medrxiv`, `pubmed`/`pmc`, `plos`, `nature_srep`, `ieee_xplore`, `semantic_scholar`, `openalex`, `core_api`, `acm_dl`, `google_scholar`) with a `25.0s` worker timeout.
- **Structured Search DSL & Capability-Aware Planner**:
  - [`parseStructuredQuery`](file:///c:/Infinity-Researcher/src/lib/search/queryParser.ts) parses `title:`, `author:`, `year:` (`2024`, `2020..2024`, `>=2020`, `<=2024`), `doi:`, `source:`, `type:`, `open_access:`/`oa:`, `venue:`, and `peer_reviewed:`.
  - [`createSearchPlan`](file:///c:/Infinity-Researcher/src/lib/search/searchPlanner.ts) strips query DSL tokens before dispatching clean keywords upstream while preserving exact predicates for in-memory verification (`satisfiesClientPostFilters`).
- **Live Deduplication, Ranking & Public PDF Verification**:
  - [`isDuplicatePaper`](file:///c:/Infinity-Researcher/src/lib/search/deduplicationEngine.ts) and [`mergeDuplicateRecords`](file:///c:/Infinity-Researcher/src/lib/search/deduplicationEngine.ts) match across sources by ID, normalized DOI, and normalized title (`>= 15` chars within `±1` year).
  - [`compareRankedPapers`](file:///c:/Infinity-Researcher/src/lib/search/rankingEngine.ts) orders merged results alongside sort options (`best_match`, `newest`, `oldest`, `title_az`, `author_az`, `citations`).
  - **Open PDFs only** (`quickFilter === "oa"`) runs [`verify_discovered_pdf`](file:///c:/Infinity-Researcher/src-tauri/src/commands/documents.rs) in parallel (4 frontend slots, backend `Semaphore::const_new(4)`, 45s timeout) so only verified `%PDF-` open-access copies are surfaced.
- **IEEE Xplore & Access-Required Compliance**:
  - Dedicated `IEEE only` mode selects `ieee_xplore` on the Rust engine and lazily enriches selected `10.1109/*` papers via [`get_ieee_reading_details`](file:///c:/Infinity-Researcher/src-tauri/src/commands/ieee.rs) (OpenAlex API) without HTML scraping.
  - Closed or institutional records automatically transition into the **5-Phase `PdfResolverService` OA Mirror Recovery** and HTTPS **Institutional Proxy** flow.

---

## 2. Architecture Flow Summary

```mermaid
flowchart LR
    Query["User Query + DSL Filters + Sources"] --> Plan["createSearchPlan (Frontend)"]
    Plan --> Choice{"Active Scraping Engine"}
    Choice -->|Rust Native| Rust["WebsiteSearchEngine (start_website_search_stream)"]
    Choice -->|Python Engine| Py["PythonEngineService (start_python_search_stream)"]
    Rust --> Bus["Tauri Event Bus: search_stream_{sessionId}"]
    Py --> Bus
    Bus --> Merge["unifiedPapers Merge + isDuplicatePaper + satisfiesClientPostFilters"]
    Merge -->|"quickFilter == oa"| Verify["verify_discovered_pdf (%PDF- Check)"]
    Merge --> View["Left Results List & Center EmbeddedPdfViewer"]
    Verify --> View
```

---

## 3. Related Files

- [Full Discover Page Architecture & Core Functions (`DISCOVER_PAGE_ARCHITECTURE.md`)](file:///c:/Infinity-Researcher/docs/DISCOVER_PAGE_ARCHITECTURE.md)
- [Access-Required Fetch Algorithm (`access-required-fetch-algorithm.md`)](file:///c:/Infinity-Researcher/docs/fetch-engine/access-required-fetch-algorithm.md)
- [IEEE Open Access Workflow (`IEEE_OPEN_ACCESS_WORKFLOW.md`)](file:///c:/Infinity-Researcher/docs/IEEE_OPEN_ACCESS_WORKFLOW.md)
- [Academic Search Architecture (`academic-search-architecture.md`)](file:///c:/Infinity-Researcher/docs/academic-search-architecture.md)
