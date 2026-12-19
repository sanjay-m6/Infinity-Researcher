# Infinity Researcher

[![Version](https://img.shields.io/badge/Version-0.2.0-4f46e5.svg)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Built with Tauri 2](https://img.shields.io/badge/Tauri-2.0-24C8D8?logo=tauri&logoColor=white)](https://tauri.app)
[![React 19](https://img.shields.io/badge/React-19.1-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![Rust](https://img.shields.io/badge/Rust-2021-DEA584?logo=rust&logoColor=black)](https://www.rust-lang.org)
[![Vite 8](https://img.shields.io/badge/Vite-8.0-646CFF?logo=vite&logoColor=white)](https://vite.dev)

> **Discover. Understand. Research.**  
> Created by **Sanjay** | **Infinity Web Technology**  
> Copyright © 2026 Sanjay. All rights reserved.

A **100% local-first, AI-powered academic research desktop workspace** built with **Tauri 2**, **Rust**, **React 19**, **TypeScript**, **Vite 8**, **Tailwind CSS v4**, **SQLite 3 (WAL + FTS5)**, **PDF.js**, **Tectonic TeX**, and an optional **in-app `llama.cpp` LLM engine**.

Infinity Researcher unifies multi-source scholarly discovery, local library management, 3-pane visual PDF & evidence synthesis, publication venue compliance verification (**Infinity Publish Guide**), and a **multi-agent LaTeX paper synthesis & compilation studio (PaperOrchestra)** into a single private desktop application.

---

## Visual Workspace & Live AI Orb Preview

| Scholarly Workspace Dashboard | Interactive AI Thinking Orb |
| :---: | :---: |
| ![Infinity Researcher Main Dashboard](img/dashboard.png) | ![Infinity Researcher AI Thinking Orb](img/orb.gif) |
| *Main Dashboard: KPI cards, Research Visual Analytics, Scholarly Research Orbit, SQLite WAL status, and theme switcher* | *Interactive Three.js / shader AI Thinking Orb driving conversational assistance & ambient status feedback* |

---

## End-to-End Desktop & AI Architecture

### 1. Full Stack System Architecture

```mermaid
flowchart TB
    subgraph UI["Frontend Desktop UI (React 19 + TypeScript + Vite 8 + Tailwind v4)"]
        BOOT["Theme-Matched Boot Splash & Lifecycle Host"]
        DASH["Dashboard, Discover, Library & 3-Pane Literature Workspace"]
        PO_UI["PaperOrchestra Studio & Template Selector"]
        PG_UI["Infinity Publish Guide & AI Tools Suite"]
        TRAY_UI["Close Confirmation Dialog & Settings"]
    end

    subgraph IPC["Tauri 2 Native Runtime & Desktop Bridge"]
        TAURI["Tauri Commands, Events & Capabilities"]
        TRAY["Native System Tray Menu & Auto-Start Service"]
        UPD["Minisign Updater + GitHub Release SHA-256 Fallback"]
    end

    subgraph RUST["Rust Core Backend (src-tauri/src)"]
        STATE["AppState (Shared HTTP Client, Config, Cancellation Tokens)"]
        DB["SQLite 3 Database (WAL Mode + FTS5 + Automatic Pre-Migration Backups)"]
        CONN["Academic Connectors & Anti-SSRF Crawl Engine (UrlGuard + RobotsCache)"]
        DM["Concurrent PDF Download Manager & Integrity Verifier"]
        TEX["Built-In Tectonic TeX Compiler & PDF Renderer"]
    end

    subgraph AI_RUNTIME["Local & API-First AI Engines"]
        LLM_ROUTER["AI Provider Router & Task Configuration"]
        LOCAL_AI["Managed In-App llama-server (llama.cpp on 127.0.0.1:11435)"]
        CLOUD_AI["OpenAI / Gemini / Vertex / OpenAI-Compatible APIs"]
        PY_SIDE["Python Engine Sidecar (PDF Assets & Manuscript Extraction)"]
    end

    UI <-->|"Typed invoke / events"| TAURI
    BOOT --> TAURI
    TRAY_UI <--> TRAY
    TRAY <--> TAURI
    UPD --> TAURI

    TAURI --> STATE
    STATE --> DB
    STATE --> CONN
    STATE --> DM
    STATE --> TEX
    STATE --> LLM_ROUTER
    STATE --> PY_SIDE

    LLM_ROUTER --> LOCAL_AI
    LLM_ROUTER --> CLOUD_AI
```

---

### 2. PaperOrchestra Multi-Agent Research & LaTeX Pipeline

```mermaid
flowchart LR
    INPUT["Research Idea + Experiment Logs + Figures"] --> UPSTREAM["Upstream Research Agent"]
    UPSTREAM --> LITERATURE["Literature & BibTeX Agent"]
    LITERATURE --> OUTLINE["Outline Agent + Venue Rules"]
    OUTLINE --> PLOTS["Plotting & Diagram Agent"]
    OUTLINE --> WRITER["Section Writing Agent"]
    PLOTS --> WRITER
    WRITER --> REFINE["Content Refinement & Formatting Loops"]
    REFINE --> COMPILE["Built-in Tectonic / pdflatex + bibtex"]
    COMPILE -->|"PDF Rasterization"| EVAL["Autoraters (Citation F1, SxS, Lit Review, Agent Review)"]
    EVAL -->|"Iterative Feedback"| REFINE
    COMPILE --> OUTPUT["Camera-Ready LaTeX ZIP & Compiled PDF"]
```

---

### 3. AI Tools, Literature RAG & Publish Guide Verification

```mermaid
flowchart TD
    DOCS["Local PDF / DOC / DOCX & Library Papers"] --> EXTRACT["Rust + Python Extractor (pdfium, lopdf, pdf_assets.py)"]
    EXTRACT --> CHUNKS["SQLite FTS5 Chunks & Cropped Figure/Table/Equation Assets"]
    CHUNKS --> RAG["Source-Grounded RAG & 3-Pane Literature Workspace"]
    RAG --> TOOLS["AI Tools Suite (Citation Checker, Similarity Engine, Writing Assistant, Integrity)"]
    DOCS --> ANALYZER["Manuscript Analyzer (paper_analyzer_service.rs)"]
    ANALYZER --> VENUE_DB["Discovery & Verification (OpenAlex, Crossref, DOAJ, Scopus)"]
    VENUE_DB --> COMPLIANCE["Compliance Engine & Guideline Monitor Poller"]
    COMPLIANCE --> PUBLISH_OUT["Ranked Venue Matches, Fee Routes & Readiness Reports"]
```

---

## Key Capabilities & Recent Improvements (`v0.2.0`)

### Infinity Research Planner — CPM Intelligence (`v0.2.1`)
* **Offline Rust Scheduling Engine**: Deterministic $O(V + E)$ topological graph validator, generalized PDM (`FS`, `SS`, `FF`, `SF` with signed lag/lead), working/elapsed timezone & holiday calendars, unconstrained vs. deadline-constrained float, DP critical-path counting, and bounded path enumeration ([Algorithms](docs/cpm/ALGORITHMS.md)).
* **Interactive Network Diagram & Synchronized Gantt**: Lazy-loaded `@xyflow/react` Activity-on-Node diagram with Web Worker `elkjs` layout, 3-row academic nodes, drag-connect cycle detection, synchronized multi-scale SVG Gantt chart, and virtualized sortable Calculation Table with walkthrough explanations.
* **What-If Simulator, Baselines, PERT & Monte Carlo**: Non-destructive delay/compression scenario testing, immutable schedule baselines, three-point PERT normal CDF probabilities, cancellable seeded Beta-PERT/Triangular Monte Carlo risk analysis (`P50`–`P95`), privacy-guarded AI schedule synthesis, and offline academic exports (A4 PDF, Gantt PDF, `.xlsx`, formula-safe `.csv`, `.tex`, `.html`, `.md`, JSON).

### Multi-Agent Paper Writing & Built-In TeX Compilation (**PaperOrchestra**)
* **7 Bundled Venue Templates**: Supports `cvpr2025`, `iclr2025`, `neurips2025`, `icml2025`, `acl2025`, `ieee_trans`, and `arxiv_preprint`, each paired with `guidelines.md` constraints, BibTeX starters, and domain example presets (`cvpr_example.json`, `neurips_example.json`, `acl_example.json`).
* **Visual LaTeX Template Selector**: Dedicated two-pane gallery with category filtering, real-time column geometry diagrams, toggleable margin rulers, end-matter rules inspection, and direct library/online paper import into `idea.md`.
* **Built-In Tectonic TeX Compiler & PDF Raster Preview**: Automatically resolves system `pdflatex` + `bibtex` or downloads and runs the managed **Tectonic** TeX compiler inside the app data directory, complete with live compile diagnostics and rasterized PDF preview.
* **Quantitative Autoraters**: Evaluates generated drafts via **Agent Review** (9-axis scoring), **Citation F1**, **Literature Review Quality**, and **Side-by-Side (SxS)** comparison.

### Literature Discovery, 3-Pane Workspace & PDF Engine
* **Unified Multi-Source Connectors & Polite Web Crawler**: Queries OpenAlex, Semantic Scholar, Crossref, arXiv, and Europe PMC alongside a policy-compliant website scraper enforcing `robots.txt`, crawl pacing, and strict Anti-SSRF URL validation (`UrlGuard`).
* **3-Pane Literature Workspace**: Resizable collection explorer, evidence comparison matrix, and source-grounded evidence/AI explanation panel supporting multi-depth reading (**Simple Terms**, **Researcher**, **Technical**), figure/table/equation crop inspection, and cross-paper research gap synthesis.
* **Integrated PDF.js Reader**: Page navigation, zoom/fit modes, 90° rotation, full-text search, thumbnail strip, and persisted reading progress.

### Infinity Publish Guide & AI Tools Suite
* **Venue Matching & Authenticity Verification**: Classifies publication routes (Diamond OA, Free/Subscription, Hybrid, Paid OA, APC tracking) and cross-checks ISSNs and indexing records across OpenAlex, Crossref, DOAJ, and Scopus.
* **Background Guideline Monitoring**: Asynchronous poller tracking venue guideline changes and surfacing unread alerts cleanly in the sidebar.
* **Pre-Flight Document Ingestion & 8 AI Tools**: Extracts concepts and manuscript structure from uploaded PDF/DOC/DOCX files (`doc_extractor.rs`, `manuscript_package.rs`) and routes tasks across local (`llama-server`) or configured cloud LLM providers.

### Desktop Stability, Startup Experience, Tray & Updater Hardening
* **Zero-White-Screen Startup & Theme Consistency**:
  * Main window initializes with `"visible": false` and `"backgroundColor": "#070b12"`, displaying an instant theme-matched boot splash (`index.html`) synced between `localStorage` and SQLite before revealing via `PageLoadEvent::Finished` / `app_frontend_ready` (guarded by an `800ms` Rust failsafe so the window can never stay hidden).
* **Close Alert Dialog, System Tray & Cross-Platform Auto-Start**:
  * Closing the window (custom title bar `X` or OS close shortcut) triggers an accessible native `<dialog>` **Close Confirmation Alert** inspecting active downloads, PaperOrchestra pipelines, web crawls, and local AI server state.
  * Supports **Minimize to System Tray**, **Quit App**, **"Remember my choice"**, and OS login **Auto-Start** (`HKCU\...\Run` on Windows, `LaunchAgents` on macOS, XDG `.desktop` on Linux) with optional **Start Minimized to Tray**.
  * Graceful shutdown cancels background pollers/downloads/crawls, stops any spawned `llama-server` child process to reclaim RAM, and removes the tray icon cleanly.
* **Fixed Application Updater (Zero 404 Failures)**:
  * Normalized spaces to dots in GitHub Releases manifest URLs (`Infinity.Researcher_...` vs `%20` 404s), enabled `bundle.createUpdaterArtifacts: true` in `tauri.conf.json`, prioritized GitHub Releases endpoints, and added a Rust fallback updater (`check_app_update_fallback` + `download_and_launch_update_installer`) with SHA-256 verification against `SHA256SUMS.txt`.
* **Backend & Frontend Performance**:
  * Conditional WAL-checkpointed pre-migration backups (only when schema upgrades run, capped at 5 backups) plus 16 MB SQLite page cache and in-memory `temp_store`.
  * Shared pooled `reqwest::Client` on `AppState`, poisoned-mutex panic guards in `ai_engine.rs` / `job_guard.rs`, throttled inactivity activity pings in `AppContext`, event-driven window maximize tracking (removing 1.5s interval polling), section-scoped `ErrorBoundary` recovery, lazy PDF viewer loading, and Vite vendor/feature chunk splitting.

---

## Project Structure

```text
Infinity-Researcher/
├── img/                                  # Visual showcase assets (dashboard.png, orb.gif)
├── templates/                            # 7 self-contained LaTeX venue bundles
│   ├── acl2025/                          # ACL / EMNLP 2025 (two-column + limitations)
│   ├── arxiv_preprint/                   # arXiv single-column preprint
│   ├── cvpr2025/                         # CVPR 2025 IEEE/CVF two-column
│   ├── iclr2025/                         # ICLR 2025 single-column
│   ├── icml2025/                         # ICML 2025 two-column
│   ├── ieee_trans/                       # IEEE Transactions two-column journal
│   └── neurips2025/                      # NeurIPS 2025 single-column
├── resources/examples/                   # Bundled PaperOrchestra domain examples
├── src/                                  # React 19 + TypeScript frontend
│   ├── app/                              # Root App shell & Auth routing
│   ├── components/
│   │   ├── animation/                    # Motion & ThinkingOrb integration
│   │   ├── chat/                         # GlobalAiChatDrawer
│   │   ├── layout/                       # AppShell, Sidebar, TitleBar, BottomBar, DesktopLifecycleHost
│   │   ├── pdf-viewer/                   # Lazy-loaded EmbeddedPdfViewer & side panel
│   │   ├── theme/                        # ThemeProvider & custom theme presets
│   │   └── ui/                           # Native CloseConfirmModal, ErrorBoundary, Modal, ToastContainer
│   ├── context/                          # Memoized AppContext & throttled session activity
│   ├── features/                         # Domain workspaces (discover, library, literature-workspace,
│   │                                     # paper-orchestra, publish-guide, ai-hub, ai-tools, updater, settings, etc.)
│   ├── lib/desktop-api/                  # Typed Tauri IPC bridge, preview fallbacks & external URL guard
│   ├── styles/                           # Tailwind CSS v4 tokens & native modal scroll containment
│   └── test/                             # 57 Vitest unit & integration test suites
├── src-tauri/                            # Native Rust desktop backend
│   ├── capabilities/                     # Tauri 2 capability permissions
│   ├── migrations/                       # SQLite schema migrations (0001 .. 0024)
│   ├── src/
│   │   ├── academic_sources/             # OpenAlex, Semantic Scholar, Crossref, arXiv, Europe PMC clients
│   │   ├── agents/                       # PaperOrchestra Rust agents (upstream, literature, outline, plots, writing, refinement)
│   │   ├── autoraters/                   # AgentReview, CitationF1, LitReviewQuality, SxSEvaluator
│   │   ├── commands/                     # Tauri IPC handlers (window, updater, paper_orchestra, publish_guide, literature, etc.)
│   │   ├── database/                     # WAL SQLite connection, pragmas & conditional migration backups
│   │   ├── domain/                       # Strongly-typed domain models
│   │   ├── pipeline/                     # PaperOrchestra single & batch pipeline orchestrator
│   │   ├── platform/                     # Cross-platform paths & headless subprocess configuration
│   │   ├── repositories/                 # SQLite persistence repositories
│   │   ├── scrapers/                     # Robots.txt compliant scraper, Anti-SSRF UrlGuard & job guards
│   │   ├── services/                     # Tectonic TeX engine, AI router, AutoStartService, DownloadManager, Publish Guide
│   │   ├── state/                        # Managed AppState & shared HTTP client
│   │   ├── ai_engine.rs                  # Local llama-server lifecycle management
│   │   ├── tray.rs                       # Native system tray menu & click handlers
│   │   └── lib.rs                        # Tauri builder, close intercept, startup reveal & command registration
│   ├── tests/                            # Rust integration tests (Wiremock + real templates smoke test)
│   ├── Cargo.toml
│   └── tauri.conf.json
├── python-engine/                        # Python extraction & PDF asset sidecar (pdf_assets.py, manuscript_analyzer.py)
├── scripts/                              # Release audit, version check/bump, secret scan, manifest & checksum tools
├── .github/workflows/                    # CI & cross-platform release workflows (ci.yml, release.yml, build-*.yml)
├── docs/                                 # Technical architecture, ADRs, platform & release guides
├── index.html                            # Theme-aware boot splash & early startup error recovery
├── latest.json                           # Root fallback Tauri updater manifest
├── package.json
└── vite.config.ts
```

---

## Development Prerequisites

* **Node.js:** `v20+` or `v22+`
* **npm:** `v10+`
* **Rust:** Stable toolchain (`rustc 1.85+` with `rustfmt` & `clippy`)
* **Python:** `3.12+` (for running `python-engine` tests / sidecar build)
* **OS System Dependencies:**
  * **Windows:** Microsoft Visual Studio C++ Build Tools (MSVC) & Edge WebView2 Runtime (pre-installed on Windows 10/11).
  * **Linux:** `libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, `libssl-dev`, `patchelf`.
  * **macOS:** Xcode Command Line Tools (`xcode-select --install`).

---

## Getting Started

### 1. Install Dependencies
```bash
npm install
```

### 2. Run Native Desktop Application (Dev Mode)
Starts the Vite development server and launches the Tauri 2 desktop window with Rust backend, system tray, and SQLite persistence:
```bash
npm run tauri dev
```

### 3. Run Frontend Preview Only
Launches the React workspace at `http://localhost:1420`:
```bash
npm run dev
```

---

## Quality Gates & Verification Commands

### Full Repository & Frontend Gate
```bash
npm run check:all
```
Runs `audit:secrets`, `version:check`, `typecheck` (`tsc --noEmit`), `lint` (`eslint .`), `test` (`vitest run`), and `build` (`tsc && vite build`).

### Native Rust Verification
```bash
# Formatting check
cargo fmt --manifest-path src-tauri/Cargo.toml --check

# Clippy static analysis (warnings denied)
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings

# Unit & integration tests (including CPM engine, benchmarks, and database migrations)
cargo test --manifest-path src-tauri/Cargo.toml --lib --test paper_orchestra_integration_tests --test cpm_integration_tests --test cpm_benchmarks --test projects_and_ai_tests
```

### Python Sidecar Verification
```bash
python -m pytest python-engine/tests -v
```

### Release Readiness & Build Packaging
```bash
# Validate version sync, secret scan, changelog & updater config
npm run release:check

# Build signed desktop installers into src-tauri/target/release/bundle/
npm run tauri build
```

---

## Documentation Index

* **[Changelog & Release Notes](CHANGELOG.md)**
* **Infinity Research Planner (CPM Intelligence):**
  * [CPM Intelligence Overview](docs/cpm/README.md) · [User Guide](docs/cpm/USER_GUIDE.md) · [Architecture](docs/cpm/ARCHITECTURE.md)
  * [Algorithms & Math](docs/cpm/ALGORITHMS.md) · [Database Schema](docs/cpm/DATABASE.md) · [Backend & TS API](docs/cpm/API.md) · [Testing & Benchmarks](docs/cpm/TESTING.md)
* **Architecture & Core Decisions:**
  * [ADR-001: Local-First Architecture](docs/phase-1/adr/ADR-001-local-first-architecture.md)
  * [ADR-005: Database Access & SQLite Persistence](docs/decisions/ADR-005-database-access.md)
  * [Local Database & Schema](docs/architecture/local-database.md) · [Relational Data Model](docs/architecture/data-model.md)
  * [Foundation Architecture](docs/phase-2/foundation-architecture.md) · [Security Baseline](docs/phase-2/security-baseline.md)
* **Connectors, AI & PDF Subsystems:**
  * [Discover Page Architecture & Core Functions](docs/DISCOVER_PAGE_ARCHITECTURE.md) · [Discover Query Search](docs/discover-query-search.md)
  * [Academic Search Architecture](docs/academic-search-architecture.md) · [Source Connectors](docs/source-connectors.md)
  * [No-API Scraping Architecture](docs/NO_API_SCRAPING_ARCHITECTURE.md) · [Scraper Security](docs/SCRAPER_SECURITY.md)
  * [PDF Access & Reader](docs/PDF_ACCESS_AND_READER.md) · [AI Implementation Report](docs/ai/AI_IMPLEMENTATION_REPORT.md)
* **Platform & Release Engineering:**
  * [Windows Build Guide](docs/platform/WINDOWS_BUILD.md) · [macOS Build Guide](docs/platform/MACOS_BUILD.md) · [Linux Build Guide](docs/platform/LINUX_BUILD.md)
  * [Auto-Update System](docs/platform/AUTO_UPDATE.md) · [Code Signing](docs/platform/CODE_SIGNING.md) · [Releasing SOP](docs/release/RELEASING.md)
