# Discover Papers Page — Full-Stack Architecture & Core Functions

> **Scope**: Complete frontend, Tauri IPC, Rust backend, and Python sidecar documentation for the **Discover Papers** workspace (`DiscoverView`), including live multi-source search, filtering and deduplication, PDF preview & 5-phase Access-Required / Open-Access resolution, atomic downloads, grounded AI/RAG assistant, and downstream workspace integrations.

---

## 1. Executive Overview & Three-Pane Philosophy

The **Discover Papers** page ([`DiscoverView.tsx`](file:///c:/Infinity-Researcher/src/features/discover/DiscoverView.tsx)) is Infinity Researcher's primary literature intake, triage, verification, and reading workbench. Unlike a static search table, it combines four coordinated capabilities inside a resizable three-pane layout:

1. **Dual-Engine Real-Time Streaming Search**: Executes structured queries in parallel across academic publishers and preprint repositories via either the **Rust Native Engine** ([`WebsiteSearchEngine`](file:///c:/Infinity-Researcher/src-tauri/src/scrapers/query_search.rs)) or the **Python Scrapy Sidecar Engine** ([`PythonEngineService`](file:///c:/Infinity-Researcher/src-tauri/src/services/python_engine.rs) + [`ScrapySearchEngine`](file:///c:/Infinity-Researcher/python-engine/src/paper_scraper/engine/crawler.py)), streaming incremental paper cards and source diagnostics over Tauri events.
2. **Unified Discovery, Deduplication & Ranking**: Merges live search results with already-saved SQLite library papers into a single deduplicated stream (`unifiedPapers`), applies structured query syntax (`title:`, `author:`, `year:`, `doi:`, `source:`, `type:`, `oa:`, `venue:`, `peer_reviewed:`), auto-enriches IEEE Xplore (`10.1109/*`) records via OpenAlex, and optionally verifies public open-access PDFs in real time (`Open PDFs only` mode).
3. **Inline PDF Reading & 5-Phase Access-Required Resolution**: Renders locally stored or remotely streamed PDFs directly inside the center pane using `EmbeddedPdfViewer` (`pdfjs-dist`). When an article lacks an unauthenticated PDF stream (such as paywalled or institutional-login publisher pages), it runs the 5-phase [`PdfResolverService`](file:///c:/Infinity-Researcher/src-tauri/src/services/pdf_resolver.rs) pipeline to uncover lawful open-access mirrors (Unpaywall, OpenAlex, arXiv, Europe PMC, Semantic Scholar, Crossref, CORE, HAL), builds a validated HTTPS institutional proxy URL if configured, and surfaces a transparent **Checked Sources Trace**.
4. **Grounded AI Assistant & Downstream Research Workflows**: Embeds [`DiscoverPaperAssistant`](file:///c:/Infinity-Researcher/src/features/discover/DiscoverPaperAssistant.tsx) (RAG + page-level citations + 8 structured insight modes), persistent SQLite notes, collection assignment, atomic `.part` offline downloads (`DownloadManager`), Literature Workspace gating, and direct export into the Literature Review Matrix.

---

## 2. End-to-End System Architecture

```mermaid
flowchart TD
    subgraph FE["Frontend Layer (React + TypeScript)"]
        DV["DiscoverView (Three-Pane Coordinator)"]
        SearchLib["Search Engine Lib (queryParser, searchPlanner, dedup, ranking)"]
        Stores["State Stores (discoverSessionStore + extractedPagesStore)"]
        Reader["EmbeddedPdfViewer (pdfjs-dist Center Reader)"]
        Assistant["DiscoverPaperAssistant (AI Chat + 8 Insight Tools + RAG)"]
        ImportModal["PaperImportModal (Local OA PDF Import + Metadata Edit)"]
        DesktopAPI["IPC Client Wrapper (src/lib/desktop-api/index.ts)"]

        DV --> SearchLib
        DV --> Stores
        DV --> Reader
        DV --> Assistant
        DV --> ImportModal
        DV --> DesktopAPI
        Assistant --> Stores
        Reader --> Stores
    end

    subgraph IPC["Tauri v2 Command & Event Bus"]
        Cmds["Invoke Commands: search, verify, resolve, download, import, ieee, rag, notes"]
        SearchEv["Event: search_stream_sessionId (SearchStreamEvent)"]
        DownloadEv["Events: paper:download_started / progress / completed / failed / cancelled"]
    end

    subgraph Rust["Rust Core Backend - src-tauri/src"]
        WSE["WebsiteSearchEngine - Semaphore 4, JoinSet, 35s/45s Deadlines"]
        PySvc["PythonEngineService - JSON Lines Stdin/Stdout Bridge"]
        UrlGuard["UrlGuard - Anti-SSRF Scheme, Port, IP and Redirect Guard"]
        IEEE["IeeeFetcher and commands/ieee.rs - Non-HTML API Pipeline"]
        Resolver["PdfResolverService - 5-Phase OA and Mirror Recovery"]
        Verifier["CandidateVerifier - PDF Magic Bytes and Login/CAPTCHA Check"]
        DL["DownloadManager - Max 3 Concurrent, .part Atomic and Mirror Retry"]
        DB["SQLite Persistence - papers, notes, collections, doi_cache, retrieval_state, rag_chunks"]

        WSE --> UrlGuard
        WSE --> IEEE
        Resolver --> UrlGuard
        Resolver --> Verifier
        Resolver --> IEEE
        Resolver --> DB
        DL --> Resolver
        DL --> Verifier
        DL --> DB
    end

    subgraph Py["Python Scraping Sidecar - python-engine"]
        PyRunner["integration/runner.py - stdin_reader_loop JSONL v1.0.0"]
        PyCrawler["ScrapySearchEngine - Subprocess Worker and 12 Registered Adapters"]
        PyRunner --> PyCrawler
    end

    DesktopAPI --> Cmds
    SearchEv --> DV
    DownloadEv --> DV

    Cmds --> WSE
    Cmds --> PySvc
    Cmds --> Resolver
    Cmds --> DL
    Cmds --> IEEE
    Cmds --> DB

    PySvc <--> PyRunner
    WSE --> SearchEv
    PySvc --> SearchEv
    DL --> DownloadEv
```

---

## 3. Frontend Architecture (`src/features/discover/` & `src/lib/search/`)

### 3.1 Component & Module Map

| Module | Primary Responsibility | Key Symbols |
| :--- | :--- | :--- |
| [DiscoverView.tsx](file:///c:/Infinity-Researcher/src/features/discover/DiscoverView.tsx) | Three-pane coordinator, search orchestration, filtering, preview/resolution UI, modals | `DiscoverView`, `UnifiedDiscoverPaper`, `handleExecuteSearch`, `handleResolvePdf`, `handleDownloadPdf`, `handleAddToLiteratureWorkspace` |
| [discoverSessionStore.ts](file:///c:/Infinity-Researcher/src/features/discover/discoverSessionStore.ts) | Cross-navigation session & `localStorage` state persistence | `discoverSessionStore`, `DiscoverSessionState`, `initialDefaultSources` |
| [extractedPagesStore.ts](file:///c:/Infinity-Researcher/src/features/discover/extractedPagesStore.ts) | Per-paper extracted PDF page text cache for RAG & citations | `extractedPagesStore`, `ExtractedPagesStore`, `PageTextItem` |
| [DiscoverPaperAssistant.tsx](file:///c:/Infinity-Researcher/src/features/discover/DiscoverPaperAssistant.tsx) | Paper Q&A chat, page-citation navigation, 8 structured insight modes, local/cloud AI switcher | `DiscoverPaperAssistant`, `INSIGHT_TOOLS`, `SUGGESTED_QUESTIONS` |
| [PaperImportModal.tsx](file:///c:/Infinity-Researcher/src/features/discover/PaperImportModal.tsx) | Local Open-Access PDF import (`import_local_oa_pdf`), drag-drop extraction, metadata editor | `PaperImportModal`, `runExtraction`, `extractPdfMetadata` |
| [EmbeddedPdfViewer.tsx](file:///c:/Infinity-Researcher/src/components/pdf-viewer/EmbeddedPdfViewer.tsx) | In-app `pdfjs-dist` viewer with zoom, search, page text extraction, reader state restore | `EmbeddedPdfViewer` |
| [queryParser.ts](file:///c:/Infinity-Researcher/src/lib/search/queryParser.ts) | Structured search DSL tokenizer & AST parser | `parseStructuredQuery`, `SUPPORTED_FIELDS` |
| [searchPlanner.ts](file:///c:/Infinity-Researcher/src/lib/search/searchPlanner.ts) | Source routing, query cleanup, remote vs client post-filter split | `createSearchPlan`, `satisfiesClientPostFilters` |
| [sourceRegistry.ts](file:///c:/Infinity-Researcher/src/lib/search/sourceRegistry.ts) | Frontend source capability matrix (native filters, rate limits, pagination) | `ACADEMIC_SOURCE_REGISTRY`, `getSourceCapability`, `evaluateSourcesForQuery` |
| [deduplicationEngine.ts](file:///c:/Infinity-Researcher/src/lib/search/deduplicationEngine.ts) | DOI & normalized title cross-source deduplication and non-destructive merge | `normalizeDoi`, `normalizeTitle`, `isDuplicatePaper`, `mergeDuplicateRecords` |
| [rankingEngine.ts](file:///c:/Infinity-Researcher/src/lib/search/rankingEngine.ts) | Deterministic relevance scoring & result comparator | `scorePaper`, `compareRankedPapers`, `getHighlightSegments` |

### 3.2 Three-Pane Workspace Layout & Interaction Controls

The layout is partitioned cleanly into three independently scrollable columns separated by draggable vertical dividers:

- **Top Search & Control Header**:
  - **Search Bar** with structured query syntax preview chips (`title`, `author`, `year`, `doi`, `source`, `type`, `oa`, `venue`) and recent search history pills (`localStorage` key `research_recent_searches`, up to 8 recent items, 4 shown inline).
  - **`IEEE only` Toggle**: Switches source selection strictly to `["ieee_xplore"]` and forces the Rust engine (`scrapingEngine = "rust"`), preserving the user's prior engine and source set in `previousIeeeSelection` for one-click restoration.
  - **Sources Popover**: Lists adapters returned by `listWebsiteSearchSources` / `listPythonSearchSources`, displaying `Policy Checked` (`enabled`), `Manual Only` (`manual_only`), or disabled badges alongside domain info.
  - **Advanced Filters Drawer**: Year range (`From`/`To` + quick `All`, `1y`, `3y`, `5y`, `10y` presets), Content Type (`all`, `preprint`, `journal_article`, `review`, `conference_paper`), Access Status (`all`, `pdf_available`), Author filter, Sort selector (`best_match`, `newest`, `oldest`, `title_az`, `author_az`, `citations`), and per-source limit (`15`, `25`, `50`, `100`).
  - **Engine Switcher**: Live toggle between **Python Engine** (with live status dot reflecting `pythonEngineStatus.available`) and **Rust Native**, plus **Diagnostics** modal button.
- **Left Pane (Results & Source Telemetry, `leftPaneWidth` 240–520 px, default `320px`)**:
  - **Quick Filters**: `All papers`, `Open PDFs only` (`quickFilter === "oa"`), and `PDF` (`quickFilter === "downloaded"`). Switching quick filters triggers a fresh search automatically when a query is already submitted (`changeMode`).
  - **Live Status & Honest Source Chips**: Shows active streaming count, `Pending public PDF checks` counter, and clickable per-source pills (`searching`, `completed`, `no_results`, `blocked`, `unsupported`, `rate_limited`, `failed`, `timeout`, `cancelled`) that open the **Source Diagnostics** detail dialog or offer a **Retry Failed** action.
  - **Result Cards & Load More**: Displays paged cards (`visiblePapers`) with open-access / verified-public-PDF / saved-to-library indicators, plus a **Load More** pagination control incrementing `limitPerSource` by `+50`.
- **Center Pane (Hero / Reader / Access Guidance)**:
  - **Empty State**: Interactive search prompt & recent/sample entry before a paper is selected.
  - **Local PDF Mode**: When `selectedPaper.is_downloaded` and a local file exists, streams bytes via `read_paper_pdf` into `EmbeddedPdfViewer`.
  - **Remote OA Preview Mode**: When `selectedPaper.pdf_url` is available (and not yet saved locally), calls `fetch_remote_pdf_preview(url, canonical_doi, title)` to render the PDF directly in-app without leaving Discover.
  - **Publisher Access Guidance & Fallback Card**: Shown when a paper has no direct PDF stream (or when preview returns access restriction / paywall). Exposes **Open Official Article Page**, **Resolve OA Mirrors** (`resolve_paper_pdf`), **Open via Institutional Proxy** (when `institutional_access_url` exists), **Search Preprint** (arXiv title lookup), **Import or Link Downloaded PDF**, **Save to Library**, the full **Abstract & Summary**, and an expandable **Checked Sources Trace** showing per-provider latency and outcome (`hit`, `miss`, `restricted`, `skipped`).
- **Right Pane (Inspector & Assistant, `rightPaneWidth` 260–540 px, default `320px`)**:
  - Four dedicated tabs persisted in `discoverSessionStore.activeRightTab`: **`Details`**, **`Chat`**, **`Insights`**, and **`Notes`**.
- **Distraction-Free & Pane Collapsing**: Both side panes can be collapsed to vertical `36px` icon strips (`effectiveLeftCollapsed`, `effectiveRightCollapsed`) showing vertical `Results (N)` or `Inspector` labels, or toggled together via distraction-free reader mode.
- **Global File Drag-and-Drop Overlay**: Dropping a `.pdf` file anywhere onto the three-pane container captures the OS file path (`isGlobalDraggingFile`) and opens `PaperImportModal` in `"local"` mode with automatic structural metadata extraction.

### 3.3 Session Persistence & Extracted Text Stores

- **`discoverSessionStore` ([`discoverSessionStore.ts`](file:///c:/Infinity-Researcher/src/features/discover/discoverSessionStore.ts))**:
  - Holds `searchQuery`, `submittedQuery`, `activeJobId`, `selectedSources` (default `["arxiv", "biorxiv", "medrxiv", "plos", "nature_srep", "pmc", "ieee_xplore"]`), `activeEngine` (`"rust" | "python"`), `limitPerSource` (`50`), `discoveredResults`, `sourceStatuses`, `selectedPaperId`, `activeRightTab`, `chatHistoryByPaper`, and `insightsByPaper`.
  - Serializes state to `localStorage` under `paper_desktop_discover_session_v1` so switching to Literature Workspace, Library, or Settings and returning to Discover restores active search results, selected paper, and AI chat/insights without re-fetching.
- **`extractedPagesStore` ([`extractedPagesStore.ts`](file:///c:/Infinity-Researcher/src/features/discover/extractedPagesStore.ts))**:
  - Singleton in-memory store mapping `paperId -> PageTextItem[]` (`{ pageNumber, text }`) synchronized with `window.__extractedPdfPages` so `EmbeddedPdfViewer` text extraction feeds `DiscoverPaperAssistant` page-grounded Q&A immediately.

### 3.4 Query Parsing, Planning, Merging & IEEE Auto-Enrichment

```mermaid
flowchart LR
    Raw["Raw User Input (e.g. 'transformer author:Vaswani year:>=2017 oa:true')"]
    Parser["parseStructuredQuery()"]
    Planner["createSearchPlan(rawQuery, selectedSources, uiFilters)"]
    Registry["ACADEMIC_SOURCE_REGISTRY Capability Check"]
    Remote["Remote Engines (sourceQuery + sourceFilters)"]
    Unified["unifiedPapers Merge (discoveredResults + SQLite papers)"]
    PostFilter["satisfiesClientPostFilters(paper, clientPostFilters)"]
    Rank["compareRankedPapers(a, b, activeQuery) / Sort Mode"]

    Raw --> Parser --> Planner
    Planner <--> Registry
    Planner -->|Clean Keywords + Native Filters| Remote
    Remote --> Unified
    Unified --> PostFilter --> Rank
```

1. **Structured Query DSL (`queryParser.ts`)**: Tokenizes quoted phrases and key-value filters across `SUPPORTED_FIELDS`: `title`, `author`/`authors`, `year` (supports exact `2024`, ranges `2020..2024` / `2020-2024`, bounds `>=2020` / `<=2024`), `doi`, `source`/`sources`, `type`/`content_type`, `open_access`/`oa`, `venue`, and `peer_reviewed`.
2. **Search Planning (`searchPlanner.ts`)**: `createSearchPlan` resolves explicit `source:` overrides against `evaluateSourcesForQuery`, merges UI filter overrides with query DSL fields, strips DSL tokens cleanly into `sourceQuery` so publisher HTML search boxes aren't polluted by `author:`/`year:` syntax, and generates non-blocking capability warnings when an adapter lacks native year/author filtering.
3. **Client Post-Filtering & Sorting**: After live streaming results arrive and merge with SQLite library records (`unifiedPapers`), `satisfiesClientPostFilters` enforces exact title/author/year/content-type/venue/OA/peer-reviewed constraints in memory, and `compareRankedPapers` ranks results (alongside `newest`, `oldest`, `title_az`, `author_az`, `citations`).
4. **Cross-Source Deduplication (`deduplicationEngine.ts`)**: `isDuplicatePaper` matches first by ID, then normalized DOI (`normalizeDoi` starting at `"10."`), then normalized title (`>= 15` characters) within `±1` publication year (matching preprints with published versions). `mergeDuplicateRecords` combines provenance URLs and retains the richest metadata.
5. **Lazy IEEE OpenAlex Enrichment (`DiscoverView.tsx` lines 1151–1173)**: When `ieeeOnly` is active and a selected IEEE record (`10.1109/*`) is missing either `abstract_text` or `pdf_url`, Discover automatically invokes `get_ieee_reading_details(doi)` ([`commands/ieee.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/ieee.rs)), which queries OpenAlex (`api.openalex.org/works`) with an 8s timeout, reconstructs the inverted-index abstract, selects a validated HTTPS open-access PDF URL if available, and patches the card non-destructively.

---

## 4. Core Backend Functionality: Dual Streaming Search Engines

### 4.1 Registered Source Adapters

#### Rust Native `SourceRegistry` ([`scrapers/adapters/mod.rs`](file:///c:/Infinity-Researcher/src-tauri/src/scrapers/adapters/mod.rs))

| Source ID (UI Default) | Display Name | Domain | Native Years | Request Delay | Compliance / Extraction Strategy |
| :--- | :--- | :--- | :---: | :---: | :--- |
| `arxiv` (default) | arXiv Preprints | `arxiv.org` | No | `3000 ms` | Atom API / HTML search with 3s crawl delay |
| `biorxiv` (default) | bioRxiv Preprints | `biorxiv.org` | Yes | `2000 ms` | CSHL / Crossref preprint fallback pipeline |
| `medrxiv` (default) | medRxiv Preprints | `medrxiv.org` | Yes | `2000 ms` | CSHL / Crossref preprint fallback pipeline |
| `plos` (default) | PLOS Open Access Journals | `journals.plos.org` | No | `1500 ms` | PLOS Search API + public OA article pages |
| `nature_srep` / `nature` (default) | Nature Scientific Reports | `nature.com` | No | `2500 ms` | Open-access Nature Portfolio search pages |
| `pmc` (default) | PubMed Central (PMC) | `pmc.ncbi.nlm.nih.gov` | No | `2000 ms` | PMC OA + Crossref PMC fallback |
| `ieee_xplore` / `ieee` (default) | IEEE Xplore | `ieeexplore.ieee.org` | Yes | `1000 ms` | REST/catalog & Crossref `10.1109` prefix index (no IEEE HTML scraping) |
| `acm_dl` / `acm` | ACM Digital Library | `dl.acm.org` | Yes | `1000 ms` | Scholarly search adapter for ACM publications |
| `google_scholar` / `scholar` | Google Scholar | `scholar.google.com` | Yes | `1500 ms` | Live query discovery + open scholarly catalog fallback |

#### Python Sidecar `SourceRegistry` ([`python-engine/src/paper_scraper/adapters/registry.py`](file:///c:/Infinity-Researcher/python-engine/src/paper_scraper/adapters/registry.py))

Registers 12 adapters routed into Scrapy spider workers (`arxiv`, `biorxiv`, `medrxiv`, `pubmed` [also aliases `pmc`], `plos`, `nature_srep`, `ieee_xplore`, `semantic_scholar`, `openalex`, `core_api`, `acm_dl`, `google_scholar`) with health-status and success-rate tracking.

### 4.2 Rust Native Streaming Search Pipeline ([`scrapers/query_search.rs`](file:///c:/Infinity-Researcher/src-tauri/src/scrapers/query_search.rs))

- **Concurrency & Deadlines**:
  - `ACTIVE_SEARCH_SESSIONS`: Global `HashMap<String, Arc<AtomicBool>>` enabling instant cancellation via `cancel_website_search(session_id)`.
  - `Semaphore::new(4)`: Caps concurrent adapter execution at 4 parallel HTTP tasks per search.
  - **Per-Source Timeout**: `35 seconds` (`tokio::time::timeout`) around `adapter.search(...)`.
  - **Overall Job Deadline**: `45 seconds` inside a `tokio::select!` loop over a `JoinSet`, calling `tasks.abort_all()` if the overall ceiling is hit.
- **Finality Safety (`SearchJobGuard`)**: RAII drop guard ensuring every search emits a terminal lifecycle event (`SearchCompleted`, `SearchCompletedWithErrors`, `SearchNoResults`, `SearchCancelled`, `SearchTimedOut`, or `SearchFailed`) even on panics or early returns.
- **Diagnostics & Error Classification**: `adapter.classify_error` maps errors to `timeout`, `blocked`, `rate_limited`, `unsupported`, `cancelled`, or `failed`, recording metrics into `SOURCE_METRICS` and `RECENT_JOBS`.

### 4.3 Python Sidecar Streaming Search Pipeline ([`services/python_engine.rs`](file:///c:/Infinity-Researcher/src-tauri/src/services/python_engine.rs) & [`crawler.py`](file:///c:/Infinity-Researcher/python-engine/src/paper_scraper/engine/crawler.py))

- **Deployment Plan (`EngineExecutionPlan`)**: Rust resolves either a packaged `StandaloneBinary` (release bundle) or `PythonModule` (`python -m paper_scraper`) during app startup/invocation.
- **Protocol Contract ([`protocol.py`](file:///c:/Infinity-Researcher/python-engine/src/paper_scraper/integration/protocol.py))**: Exchanges UTF-8 JSON Lines (`PROTOCOL_VERSION = "1.0.0"`) over `stdin`/`stdout` with commands `handshake`, `list_sources`, `start_search`, `cancel_search`, etc.
- **Worker Isolation (`crawler.py`)**: `ScrapySearchEngine.execute_search` spawns an isolated `--worker` subprocess with a `25.0s` default timeout, streams `paper.discovered` and `source.*` events via a daemon pipe reader thread into `asyncio.Queue`, guarantees terminal `source.completed` events for every targeted source, and terminates lingering worker processes cleanly upon timeout or cancellation.

### 4.4 Real-Time Streaming Sequence & Public-Only Verification Queue

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant DV as DiscoverView
    participant API as desktop-api
    participant IPC as Tauri Event Bus
    participant Engine as Search Engine Rust or Python
    participant Verifier as verify_discovered_pdf

    User->>DV: Enter query & click Search (optional quickFilter="oa")
    DV->>DV: createSearchPlan() + set new sessionId + reset UI state
    DV->>API: startWebsiteSearchStream / startPythonSearchStream
    API->>IPC: listen to search_stream_{sessionId}
    API->>Engine: invoke start_website_search_stream / start_python_search_stream
    Engine-->>IPC: SearchStarted / SourceStatus ("searching")

    loop Concurrent Sources (Rust Semaphore 4 or Python Worker)
        Engine-->>IPC: PaperFound { paper }
        IPC-->>DV: Check event.session_id === currentSearchSessionRef
        alt quickFilter === "oa" (Open PDFs only)
            DV->>Verifier: enqueueVerification (4 client slots, backend Semaphore 4)
            Verifier-->>DV: Return VerifiedOpenAccess PDF candidate (Phase 1+2 public_only)
            DV->>DV: publish(paper with verified_public_pdf = true)
        else quickFilter === "all" / "downloaded"
            DV->>DV: publish(paper) -> isDuplicatePaper() + mergeDuplicateRecords()
        end
        Engine-->>IPC: SourceStatus + SourceCompleted / SourceFailed
    end

    Engine-->>IPC: SearchProgress / SearchCompleted (via SearchJobGuard)
    IPC-->>DV: Clear searching spinners & preserve final counts
```

Notice the strict **session isolation** rule in `DiscoverView.tsx` (lines 1378–1381): every incoming event validates `event.session_id === currentSearchSessionRef.current`, silently discarding out-of-order events from cancelled or superseded searches. When `quickFilter === "oa"`, candidate records are not shown as verified public PDFs until `verify_discovered_pdf` ([`commands/documents.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/documents.rs)) runs `PdfResolverService` with `public_only = true` and `institutional_proxy_url = None` (gated by a backend `Semaphore::const_new(4)` and a 45s timeout) and confirms `%PDF-` magic bytes.

---

## 5. Core Backend Functionality: PDF Preview, 5-Phase Access-Required Resolution & Downloads

### 5.1 Center Pane Preview vs. Offline Download vs. Access-Required UI

```mermaid
flowchart TD
    Select["User Selects Paper in Left Pane"] --> HasLocal{"selectedPaper.is_downloaded and local_pdf_path?"}
    HasLocal -->|Yes| ReadLocal["read_paper_pdf(paper_id) -> Stream Bytes to EmbeddedPdfViewer"]
    HasLocal -->|No| HasPdfUrl{"selectedPaper.pdf_url present?"}

    HasPdfUrl -->|Yes| Preview["fetch_remote_pdf_preview (90s Timeout, 50MB Cap)"]
    Preview -->|Valid %PDF- Stream| RenderPreview["Render in EmbeddedPdfViewer (Extract Page Text to ExtractedPagesStore)"]
    Preview -->|IEEE / Blocked / Non-PDF HTML| RecoverOA["Backend try_recover_open_access_pdf + resolve_ieee_direct_pdf_url"]
    RecoverOA -->|Public Mirror Verified| RenderPreview
    RecoverOA -->|No Public PDF| FallbackCard

    HasPdfUrl -->|No| FallbackCard["Render Publisher Access Guidance Card + Checked Sources Trace"]
    FallbackCard --> UserResolve["Click 'Resolve OA Mirrors' -> resolve_paper_pdf(paper_id)"]
    UserResolve --> FivePhase["5-Phase PdfResolverService Pipeline"]
    FivePhase -->|Verified OA Found| UpdateCard["Expose Preview / Save & Download PDF"]
    FivePhase -->|Auth / Paywall / Landing Only| ShowGuidance["Show 'Open Official Article Page' + 'Open via Institutional Proxy' + 'Import PDF'"]
```

- **Remote Preview Guardrails (`fetch_remote_pdf_preview` in [`website_search.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/website_search.rs))**: Enforces `UrlGuard::validate_url` across up to 4 custom redirect hops, targets a `90s` request timeout and `50 MB` payload cap, validates `%PDF-` magic bytes, and automatically falls back to `resolve_ieee_direct_pdf_url` (for `10.1109/*` / `ieeexplore.ieee.org`) or `try_recover_open_access_pdf` (invoking `PdfResolverService` across open repositories) if a publisher serves HTML login/paywall markup instead of binary PDF bytes.

### 5.2 The 5-Phase `PdfResolverService` Algorithm ([`services/pdf_resolver.rs`](file:///c:/Infinity-Researcher/src-tauri/src/services/pdf_resolver.rs))

Designed specifically so access-restricted/paywalled publisher records (IEEE Xplore, ACM, closed journals) never fabricate access, yet exhaustively recover every lawful open-access version before displaying access guidance:

- **Phase 0A — Local Disk Check**: Verifies `ctx.local_pdf_path` on disk and computes/retrieves its local SHA-256 hash (`PdfAvailabilityStatus::Downloaded`).
- **Phase 0B — Persistent Retrieval Cache Reuse**: Reads `retrieval_state` in SQLite (skipped when `force_refresh = true`): **48-hour** TTL (`POSITIVE_CACHE_HOURS`) for positive results and **12-hour** TTL (`NEGATIVE_CACHE_HOURS`) for negative results.
- **Phase 1A — Direct Connector & IEEE API Stamp Resolution**:
  - Validates `ctx.pdf_url` via `UrlGuard`.
  - If an IEEE stamp URL (`ieeexplore.ieee.org/stamp/stamp.jsp`) or IEEE target is detected, delegates to [`ieee_fetcher.rs::resolve_ieee_direct_pdf_url`](file:///c:/Infinity-Researcher/src-tauri/src/scrapers/ieee_fetcher.rs) (extracting `arnumber`, resolving DOI via Crossref if needed, and probing Crossref / Unpaywall / OpenAlex / Semantic Scholar APIs — **zero IEEE HTML crawling**).
  - Detects `ncbi.nlm.nih.gov/pmc/articles/` web links and defers them as `pmc_challenge` (since PMC HTML may present proof-of-work checks) so clean repository streams are attempted first.
- **Phase 1B — Parallel DOI Identifier Fan-Out**: When `canonical_doi` is present, concurrently (`tokio::join!`) queries **Unpaywall**, **OpenAlex OA Locations**, **Europe PMC**, **Semantic Scholar OA**, and **Crossref OA Links**, recording DOI health into SQLite `doi_cache` (**14-day TTL**, `DOI_CACHE_DAYS = 14`), generating canonical OA candidates, deduplicating, and verifying up to the top 6 candidates.
  - **Early Exit**: If any verified `%PDF-` candidate achieves confidence score `>= 75.0` (`EARLY_EXIT_CONFIDENCE_THRESHOLD`), Phase 2 is skipped immediately (`"Skipped Phase 2 title recovery after verifying authoritative OA PDF stream"`).
- **Phase 2 — Deep Author + Title Alternative Mirror Recovery** (executed only when Phase 1 finds no verified stream):
  - **2A. Landing Page Meta Extraction**: Inspects `<meta name="citation_pdf_url">` tags on non-IEEE landing pages via `extract_pdf_from_landing_page_classified` (explicitly skipped for `ieeexplore.ieee.org` per IEEE OA policy), classifying `AuthenticationRequired` (login/CAPTCHA) vs `AccessRestricted` (403/paywall).
  - **2B. Concurrent Preprint & Institutional Repository Search**: Queries **6** repositories concurrently (`tokio::join!`) by clean title, authors, and publication year: **arXiv**, **OpenAlex (separate work matching)**, **Semantic Scholar**, **Europe PMC**, **CORE**, and **HAL Open Archive**, plus retains deferred `pmc_challenge` if no clean repository candidate was found. Probes top 8 Phase 2 candidates via `CandidateVerifier`.
- **Phase 3 — Candidate Ranking & Version Priority**: Sorts candidates with strictly verified `%PDF-` candidates first, breaking ties within `5.0` points by academic version priority (published version > accepted manuscript > preprint), then confidence score, and updates SQLite `pdf_candidates`.
- **Phase 4 — Honest Status Classification & Institutional Proxy Construction**:
  - Classifies terminal status into `VerifiedOpenAccess`, `AuthenticationRequired`, `AccessRestricted`, `LandingPageOnly`, `PublicMetadataOnly`, or `NotFound` and persists to `retrieval_state`.
  - **`build_institutional_access_url`**: If the user configured a validated HTTPS institutional proxy prefix (e.g. EZproxy / Shibboleth OpenURL supporting `{url}` or `{doi}` placeholders), constructs a ready-to-launch browser link (`Open via Institutional Proxy`).

### 5.3 Strict Candidate Verification (`CandidateVerifier`)

Every candidate PDF URL is verified by [`CandidateVerifier`](file:///c:/Infinity-Researcher/src-tauri/src/services/candidate_verifier.rs) before being promoted as a direct or previewable PDF:

- Follows up to `MAX_REDIRECT_HOPS = 5` manually with `STRICT_PROBE_CLIENT` (`6s` connect timeout, `10s` request timeout, `UrlGuard` re-validation on every `Location` redirect).
- Performs a bounded `Range` read of `FINGERPRINT_SAMPLE_SIZE = 4096` bytes (`4 KB`) to compute a partial SHA-256 fingerprint and verify `has_valid_pdf_magic_bytes` (`%PDF-` within the first `1024` bytes, allowing UTF-8/UTF-16 BOM, comments, and whitespace while strictly rejecting `<html`, `<!doctype`, and `<head` prefixes).
- Detects HTML login/paywall/CAPTCHA gates and maps them to `ProbeRestrictionClass::AuthenticationRequired` or `ProbeRestrictionClass::AccessRestricted`.
- Scores verified candidates on a deterministic `0.0–100.0` scale: `+40` for `%PDF-` signature, `+30` for `application/pdf` (`+15` for `application/octet-stream`), up to `+20` for bibliographic title similarity, and repository trust boosts (arXiv / bioRxiv / medRxiv).

### 5.4 Atomic Background Download Queue (`DownloadManager`)

Invoked when clicking Download PDF or adding an un-downloaded paper to the Literature Workspace (`enqueue_pdf_download`):

- **Concurrency & Bounds**: `MAX_CONCURRENT_DOWNLOADS = 3` (`Semaphore`), `MAX_ALLOWED_PDF_BYTES = 100 MB`, `60s` per-request timeout, per-domain rate limiting, and cancellation watch channels (`cancel_senders`).
- **Atomic `.part` Staging**: Streams bytes into `.tmp_<job_id>.part` inside the managed PDF storage directory (`clean_orphaned_downloads` safely purges stale `.part`/`.tmp_` artifacts).
- **Automatic Mirror Fallback**: Builds a `trial_queue` combining the primary URL with up to `4` ranked SQLite alternative candidates (`get_ranked_download_candidates`). If `job.source_id == "verified_public_pdf"` and initial mirrors fail, dynamically re-runs `PdfResolverService::resolve_for_paper_with_options(..., force_refresh=true, public_only=true)` mid-job to recover a working public copy.
- **Integrity & Persistence**: Validates `%PDF-` bytes, verifies document identity against expected title/DOI/authors, computes final SHA-256, atomically renames to storage, extracts PDF structural metadata (`PdfProcessor`), and broadcasts `paper:download_started`, `paper:download_progress`, `paper:download_completed`, `paper:download_failed`, and `paper:download_cancelled` Tauri events.

---

## 6. Additional & Extended Discover Functions

### 6.1 Grounded AI Paper Assistant & 8 Insight Tools (`DiscoverPaperAssistant.tsx`)

The right pane's **`Chat`** and **`Insights`** tabs are powered by [`DiscoverPaperAssistant`](file:///c:/Infinity-Researcher/src/features/discover/DiscoverPaperAssistant.tsx):

- **Flexible Provider & Model Catalog**: Supports switching between cloud APIs (defaulting to NVIDIA NIM `nvidia/nemotron-3-ultra-550b-a55b` alongside OpenAI/Gemini/Anthropic/Groq/etc.) and local GGUF inference (`in_app_local`), stored per-user and auto-persisting session transcripts.
- **Automatic RAG & Page-Level Grounding**: Reads extracted PDF pages from `extractedPagesStore` (or triggers Rust full-text indexing via `index_paper_for_rag` / `index_paper_page_texts` / `get_paper_rag_chunks`), automatically promoting transient websearch papers to SQLite records when needed (`ensurePaperSaved`) so RAG chunks and persistent chat history (`list_ai_chat_messages`, `save_ai_chat_message`) stay intact without resetting the center reader.
- **Interactive Page Citations & Reasoning Extraction**: Strips optional `<think>...</think>` reasoning blocks into collapsible thoughts and renders clickable `[Page N]` citation badges calling `onNavigatePdfPage(page)` to jump the center `EmbeddedPdfViewer` directly to the cited page.
- **8 Structured `INSIGHT_TOOLS` Modes**:
  1. `beginner_eli5` — Plain-Language / Intuitive Breakdown
  2. `structured_summary` — Structured Executive Summary
  3. `methodology_analysis` — Methodology & Technical Design
  4. `results_interpretation` — Experimental Results & Claims
  5. `strengths_weaknesses` — Critical Strengths & Weaknesses
  6. `research_gaps` — Open Research Gaps
  7. `future_work` — Concrete Future Work Directions
  8. `replication_checklist` — Reproducibility & Replication Checklist

### 6.2 Literature Workspace Offline-PDF Gate

In [`DiscoverView.tsx`](file:///c:/Infinity-Researcher/src/features/discover/DiscoverView.tsx), **Add to Literature Workspace** enforces an offline-first guarantee:

- `canAddPaperToWorkspace(paper)` checks that either `paper.is_downloaded` is true or a valid PDF URL / OA IEEE DOI exists to download.
- If a paper is not yet downloaded locally, `handleAddToLiteratureWorkspace` automatically saves the record to SQLite if transient, marks `pendingWorkspacePaperIds[paperId]`, enqueues an offline PDF download (`enqueue_pdf_download`), waits for `paper:download_completed` confirmation (clearing cleanly on `paper:download_failed` / `paper:download_cancelled`), and only then promotes the verified local paper into `literatureWorkspaceStore`.
- Users can also click **Read in Workspace** (`setReadingPaper(...)` + `setActiveSection("literature_workspace")`) to transition directly into the full multi-pane Literature Workspace.

### 6.3 Local PDF Import, Drag-and-Drop & Metadata Editor (`PaperImportModal.tsx`)

Accessible via **Import**, **Import or Link Downloaded PDF**, **Edit**, or dropping any `.pdf` onto the Discover workspace:

- **Structural Extraction (`extract_pdf_metadata`)**: Analyzes page count, word count, embedded DOI, title, authors, year, venue, abstract, and license directly from the local PDF bytes before saving.
- **User Open-Access Confirmation Guard (`import_local_oa_pdf`)**: Requires explicit `user_confirmed_oa = true` (returning `OA_CONFIRMATION_REQUIRED` otherwise) before linking a user-supplied PDF copy into the Open Access workspace and optional target collection.
- **Edit Mode (`mode === "edit"`)**: Allows manual correction of bibliographic fields (`update_paper`) or API enrichment (`enrich_paper_metadata`).

### 6.4 Collections, Persistent Notes, Matrix & AI Hub Hand-Off

- **Library Save / Unsave (`handleToggleSave`)**: Calls `import_discovered_search_result` (which promotes transient results with deduplication) or `toggle_save_paper`.
- **Collections (`handleAddToCollection` / `handleRemoveFromCollection`)**: Automatically imports transient papers first if needed, then invokes `add_paper_to_collection` / `remove_paper_from_collection`.
- **SQLite Notes (`handleSaveNote` / `handleDeleteNote`)**: Persists markdown notes scoped to the paper via `save_note`, `delete_note`, and `get_notes_for_paper` inside both the `Details` quick card and dedicated `Notes` tab.
- **Review Matrix & AI Hub**: One-click **Review Matrix** action invokes `add_paper_to_matrix("default_matrix", pid)` to auto-extract comparison dimensions, while **Open in Dedicated AI Workspace** hands the selected paper off to `ai_hub`.

### 6.5 Source Diagnostics & Engine Observability Modals

- **Source Diagnostics Modal**: Clicking any left-pane source chip opens a focused card inspecting `status`, `results_count`, `elapsed_ms`, and adapter error/rate-limit/block diagnostics.
- **Full Engine Diagnostics Modal (`isDiagnosticsOpen`)**: Loads `get_scraping_engine_diagnostics()`, `get_python_engine_status()`, `list_academic_providers()`, and health checks (`run_academic_health_checks`) to display cumulative search counters, Python vs Rust runtime readiness, per-adapter request/error/latency tables, scholarly API capabilities, **Retry Failed Sources**, and redacted JSON diagnostics clipboard export.

### 6.6 Security & Anti-SSRF Enforcement (`UrlGuard`)

[`UrlGuard`](file:///c:/Infinity-Researcher/src-tauri/src/scrapers/url_guard.rs) protects every HTTP fetch path across Rust scraping, PDF previewing, OA resolution, and downloads:
- Permits only `http` and `https` schemes (strict `https` required for institutional proxies and IEEE OA links).
- Prohibits embedded credentials (`userinfo`) and restricts TCP ports to `80 | 443 | 8000 | 8080 | 8443 | 3000 | 5000`.
- Rejects loopback (`127.0.0.1`, `::1`, `localhost`), RFC 1918 private networks, link-local / cloud metadata IPs (`169.254.169.254`, `metadata.google.internal`), `.local`/`.internal` hostnames, and IPv4-mapped IPv6 addresses.
- Re-validates every HTTP redirect hop (4 hops in search/preview, 5 hops in verification/download).

---

## 7. Complete IPC Command & Event Reference

### 7.1 Tauri Commands Used by Discover Page

| Category | Tauri Command | Frontend Wrapper (`desktop-api/index.ts`) | Backend Implementation |
| :--- | :--- | :--- | :--- |
| **Rust Search** | `start_website_search_stream` | `startWebsiteSearchStream` | [`commands/website_search.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/website_search.rs) |
| | `cancel_website_search` | `cancelWebsiteSearch` | [`commands/website_search.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/website_search.rs) |
| | `list_website_search_sources` | `listWebsiteSearchSources` | [`commands/website_search.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/website_search.rs) |
| | `get_scraping_engine_diagnostics` | `getScrapingEngineDiagnostics` | [`commands/website_search.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/website_search.rs) |
| **Python Search** | `start_python_search_stream` | `startPythonSearchStream` | [`commands/website_search.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/website_search.rs) |
| | `cancel_python_search` | `cancelPythonSearch` | [`commands/website_search.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/website_search.rs) |
| | `list_python_search_sources` | `listPythonSearchSources` | [`commands/website_search.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/website_search.rs) |
| | `get_python_engine_status` | `getPythonEngineStatus` | [`commands/website_search.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/website_search.rs) |
| **PDF Resolution & Preview** | `fetch_remote_pdf_preview` | `fetchRemotePdfPreview` | [`commands/website_search.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/website_search.rs) |
| | `verify_discovered_pdf` | `verifyDiscoveredPdf` | [`commands/documents.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/documents.rs) |
| | `resolve_paper_pdf` | `resolvePaperPdf` | [`commands/documents.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/documents.rs) |
| | `read_paper_pdf` | `readPaperPdf` | [`commands/documents.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/documents.rs) |
| | `save_reader_state` / `get_reader_state` | `saveReaderState` / `getReaderState` | [`commands/documents.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/documents.rs) |
| **Downloads** | `enqueue_pdf_download` | `enqueuePdfDownload` | [`commands/documents.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/documents.rs) |
| | `cancel_pdf_download` | `cancelPdfDownload` | [`commands/documents.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/documents.rs) |
| **IEEE & Import** | `get_ieee_reading_details` | `getIeeeReadingDetails` | [`commands/ieee.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/ieee.rs) |
| | `import_local_oa_pdf` | `importLocalOaPdf` | [`commands/ieee.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/ieee.rs) |
| | `import_discovered_search_result` | `importDiscoveredSearchResult` | [`commands/website_search.rs`](file:///c:/Infinity-Researcher/src-tauri/src/commands/website_search.rs) |
| **Library, Notes & Matrix** | `toggle_save_paper`, `save_note`, `delete_note`, `get_notes_for_paper`, `add_paper_to_collection`, `remove_paper_from_collection`, `add_paper_to_matrix` | Wrapped in [`src/lib/desktop-api/index.ts`](file:///c:/Infinity-Researcher/src/lib/desktop-api/index.ts) | Rust library, notes & matrix command handlers |

### 7.2 Real-Time Tauri Events Consumed by Discover Page

- **Search Stream (`search_stream_<session_id>`)**: `search_started`, `source_started`, `source_progress`, `source_status`, `paper_found`, `paper_updated`, `source_completed`, `source_failed`, `search_progress`, `search_completed`, `search_completed_with_errors`, `search_no_results`, `search_cancelled`, `search_timed_out`, `search_failed`, `search_error`.
- **Download Lifecycle**: `paper:download_started`, `paper:download_progress`, `paper:download_completed`, `paper:download_failed`, `paper:download_cancelled`.

---

## 8. Related Documentation

- [Access-Required Fetch Algorithm (`access-required-fetch-algorithm.md`)](file:///c:/Infinity-Researcher/docs/fetch-engine/access-required-fetch-algorithm.md)
- [Academic Search Architecture (`academic-search-architecture.md`)](file:///c:/Infinity-Researcher/docs/academic-search-architecture.md)
- [Discover Query Search Notes (`discover-query-search.md`)](file:///c:/Infinity-Researcher/docs/discover-query-search.md)
- [IEEE Open Access Workflow (`IEEE_OPEN_ACCESS_WORKFLOW.md`)](file:///c:/Infinity-Researcher/docs/IEEE_OPEN_ACCESS_WORKFLOW.md)
- [Scraper Security Baseline (`SCRAPER_SECURITY.md`)](file:///c:/Infinity-Researcher/docs/SCRAPER_SECURITY.md)
