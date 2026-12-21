# Changelog

All notable changes to the Infinity Researcher desktop application will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.3] - 2026-12-21

### Added
- **WPS-Style Native Tauri Startup Splash Window**: Added a dedicated `480 × 280 px` borderless, non-resizable, transparent, always-on-top native splash window (`splash.html`, `src/splash/`, `src-tauri/capabilities/splash.json`, `src-tauri/src/startup.rs`) centered on the active monitor work area (with negative-coordinate multi-monitor and DPI-change handling). Displays the inline Infinity Researcher logo with smooth fade-in/scale animation, tagline *"Discover. Understand. Research."*, dynamic app version (`CARGO_PKG_VERSION`), live Rust backend initialization stage text, and a thin bottom animated gradient progress bar.
- **Phased Backend Startup Orchestration & Error Recovery**: Moved database open/migration, core service construction, download recovery, background poller startup, and system tray setup into an async multi-stage coordinator (`StartupCoordinator`) emitting `startup://progress` events. Keeps the `main` window hidden (`"create": false`) until session restoration completes, prevents duplicate windows/pollers/tray icons, preserves `--autostart` and `start_minimized_to_tray`, removes artificial delays, and provides **Retry** / **Quit** recovery on initialization failures.
- **Sticky Notes Workspace**: Added a new `Sticky Notes` feature (`src/features/sticky-notes/`) with templates (paper quote, hypothesis, etc.), tone styling, pin/filter/search, duplication, deletion confirmation, Markdown export, live sidebar badge count, and command palette registration.
- **Dual-Segment Material 3 Top-Bar Loader**: Added `TopBarLoader.tsx` to `Toolbar.tsx` with compositor-only indeterminate animations during route transitions and active background download/OCR work.
- **New Project Wizard Draft Persistence**: Added `projectWizardDraftStore.ts` so in-progress `ProjectWizardModal` steps and entered fields survive unmount/tab switches until explicitly discarded.
- **Enhanced Collections, Tasks, Downloads & Projects Views**: Upgraded `CollectionsView.tsx` (template starter modals, search, filter, sort, delete), `TasksWorkspaceView.tsx` (priority levels, Kanban/board controls, empty vs filtered states, starter task modal), `DownloadsView.tsx` (library storage metrics, completed job cleanup, filtered lists), `ProjectsView.tsx`, and `CPMTemplatePickerModal.tsx`.
- **Skeleton Presets & Motion System Upgrades**: Added `DelayedSkeleton`, `DashboardSkeleton`, `LibrarySkeleton`, and `ProjectsSkeleton` in `Skeleton.tsx`; unified canonical easing tokens (`--ease-out`, `--ease-in-out`, `--ease-drawer`), replaced dead `animate-in` classes with compositor-only CSS transitions, improved `ToastContainer` interruptibility, fixed `PageTransition` stacking, and refined reduced-motion (`data-motion="reduced"`) handling across `motion.css`, `tokens.css`, and UI components.
- **Provider Health States & Copy Controls**: Added explicit `Connected`, `Not Configured`, `Untested`, and `Failed` provider health states alongside `Enabled`/`Disabled` toggles in `AiHubView.tsx`, plus live status summary counts, full-value tooltips, and inline copy buttons for model identifiers and endpoint URLs.

### Fixed
- **Legacy Large Empty Startup Window & Flash**: Removed the full-window loading cards from `index.html` and `src/app/App.tsx` and moved `app_frontend_ready` signaling to trigger after session restoration so startup no longer flashes a large empty window before showing the app.
- **Dev-Mode Startup Mount Timeouts & Hidden WebView2 `rAF` Deadlock**: Raised the mount watchdog from `12s`/`15s` to `90s` in local dev (`debug_assertions` / `localhost` HTTP) and `30s` in release builds with a clear handle on mount and a 5s live loading status update; raced `requestAnimationFrame` against short `setTimeout` fallbacks in `App.tsx` (`60ms`) and `src/splash/main.ts` (`100ms`) so hidden WebView2 windows (`visible: false`) cannot stall waiting for paused `rAF` callbacks; added `optimizeDeps.entries: ["index.html", "splash.html"]` in `vite.config.ts`.
- **AI & Local Configuration Overflow, Clipping & Overlap**: Fixed right-side card clipping, missing `24px` outer padding, clipped `Refresh Status` header button, and excessive vertical whitespace across `AppShell.tsx`, `Toolbar.tsx`, `PageHeader.tsx`, and `AiHubView.tsx` using proper `min-w-0` flex containment, `[scrollbar-gutter:stable]`, and container-query CSS Grid (`repeat(3, minmax(0, 1fr))` / 2 / 1 columns adapting cleanly across 100%–175% Windows display scaling without `overflow-x: hidden`).
- **Floating AI Assistant Widget Overlap**: Relocated the global AI assistant trigger from a floating bottom-right orb into `BottomBar.tsx` (retaining `Ctrl/Cmd+J`) so it no longer covers provider cards or interactive buttons.
- **Sign-In Screen Cleanup**: Removed the three left-side feature cards and unused imports from `AuthView.tsx` for a cleaner authentication view and synced its fallback version string to `0.2.3`.
- **Test Coverage**: Added/expanded unit tests in `startup::tests`, `ai-workspace.test.tsx`, `sticky-notes.test.tsx`, `collections-view.test.tsx`, `tasks-workspace-view.test.tsx`, `top-bar-loader.test.tsx`, and `project-wizard-persistence.test.tsx`.

## [0.2.2] - 2026-12-19

### Added
- **CPM Scheduling Intelligence System**: Added a local Critical Path Method engine, interactive dependency graph, Gantt chart, PERT/schedule simulation, schedule warnings, AI insights/explanation, and export workflows (`2c39e7f`).
- **Project-First Workspace & Data Isolation (SQLite v25)**: Added migration `0025_project_first_phase2.sql` with project-scoped evidence, experiments, and submissions panels, PDF evidence capture (`Save as Project Evidence`), ZIP project bundle export (`project_bundle.rs`), `Published` badge gating on real published submissions, unified History & Activity (`HistoryActivityView.tsx`), and a persistent `ProjectContextBar`.
- **7-Step New Project Wizard & Grounded Title Engine**: Added `ProjectWizardModal.tsx` with Step 3 researcher profile persistence and Step 4 grounded topic/title recommendation (`topic_recommender.rs`, offline `title_engine.rs`, `titleDiscovery.ts`).
- **V2 Light & Dark Authentication Redesign**: Redesigned `AuthView`, `LoginView`, and `SignupView` with adaptive Light/Dark glass cards, live `Local Core` backend health pill, inline signup validation, and a depth-sorted 3D kinetic infinity-ribbon scene (`InfinityRibbonScene.tsx`) respecting `prefers-reduced-motion`; refined pre-boot splash hydration and `LockScreenView`.
- **Full-Codebase UI/UX Design System Normalization**: Migrated chrome and feature workspaces onto centralized semantic tokens (`src/styles/tokens.css`) across all 12 theme presets, standardized shared primitives (`Badge`, `Alert`, `Modal`, `Drawer`, `Dialog`, `ConfirmDialog`, `CommandPalette`, `Tabs`, `ToastContainer`, `Skeleton`, `SourceBadge`), added `StatusIndicator` and `KpiStat`, replaced decorative emojis/gradients/`Sparkles`/`font-black`/`transition-all`/`hover:scale-*`, stripped unverified AI model benchmark hype copy, replaced spinning dashboard orbit rings with a static 5-stage workflow strip, removed unused `ProjectCreateModal.tsx`, and added `scripts/ui-audit.mjs` plus `src/components/ui/UI_CONVENTIONS.md`.

### Fixed
- **Transparent Close Confirmation & Native `<dialog>` Modals**: Moved unlayered `dialog:modal` resets into `@layer base` in `src/styles/index.css` so Tailwind v4 utility classes (`bg-card`, `border-border`) apply properly to all native `<dialog>` modals (`CloseConfirmModal`, `Panel2Workspace`, `AddPapersModal`, `ColumnConfigModal`, `MatrixConfirmDialog`), and wrapped `CloseConfirmModal.tsx` in a solid card surface with updated button geometry and copy.
- **Modal & Drawer Focus-Stealing Regression**: Stored `onClose` in a ref inside `Modal.tsx` and `Drawer.tsx` and keyed their effects strictly on `[isOpen]`, preventing inline `onClose` handlers from returning focus to the opener after each keystroke (e.g. Scopus API key entry in Publish Guide).
- **In-App AI Engine Modal Open/Close Glitch**: Fixed the infinite effect loop via `onStatusChangeRef`, status-key deduplication, and cancellation guards in `InAppModelManagerModal.tsx`, added `hasLoadedOnceRef` in `useAiToolReadiness.ts`, and hoisted modal mounting outside the early `return null` guard in `AiConfigurationRequiredAlert.tsx`.
- **Light/Dark Contrast, JSX & Build Fixes**: Fixed Light-mode `text-white` / `bg-white` contrast bugs in `DirectoryGuideScreen.tsx`, `DiagnosticView.tsx`, `product-tour.tsx`, `DiscoverView.tsx`, and `ReviewMatrixView.tsx`; fixed JSX tag mismatch in `CitationCheckerWorkspaceView.tsx`, missing `activeProjectContext` destructure in `ResearchIntegrityView.tsx`, `ReadabilityAnalyzerView.tsx` cache recomputation, `openExternalSafeUrl` handling in `ReferenceInspectorDrawer.tsx`, stray closing `</div>` in `OverviewDashboardScreen.tsx`, duplicate `Wand2` import in `CPMAssistant.tsx`, `strokeWidth` prop in `AiToolsHubView.tsx`, missing `Loader2` import in `AcademicWritingWorkspaceView.tsx`, and kept `EvidenceDrawer`'s `"Jump to Page N in PDF Reader"` text contiguous.
- **Splash & Auth Stability**: Replaced invalid Tailwind v4 `light:shadow-sm` with `shadow-sm dark:shadow-none`, eliminated the `AnimatePresence mode="wait"` race condition on `AuthView`, and updated version fallback strings across manifests, `BottomBar.tsx`, `UpdateSettingsCard.tsx`, `DiagnosticView.tsx`, `python-engine/pyproject.toml`, and `src-tauri/Cargo.lock`.

## [0.2.1] - 2026-12-11

### Added
- **Global PDF OCR & Region Extraction Engine**: Added integrated Windows OCR / Tesseract OCR fallback (`ocr_service.rs`, `ocr_repo.rs`, `0022_global_pdf_ocr.sql`) with global background OCR queue (`GlobalOcrHost.tsx`, `useGlobalOcr.ts`) and figure/table/equation image cropping (`pdf_render.rs`, `literature_asset_service.rs`) so scanned and image-heavy PDFs yield real cropped figure visuals instead of plain caption text.
- **In-App Embedded PDF Viewer (`EmbeddedPdfViewer`)**: Added an embedded PDF reader with page thumbnails, zoom/fit controls, page jump navigation (`targetPage`), and direct Literature Workspace / Matrix deep-linking.
- **Paper Comparison Overhaul, Technical Benchmark & Research Proposal Studio**:
  - Redesigned **Paper Comparison** (`ReviewMatrixView.tsx`) with fixed-column wrapping, sticky paper headers, sortable columns, density toggle, empty-column filter, AI provider routing, batch `AI Extract All`, BibTeX export, and inline workspace creation (`0023_matrix_ai_proposals.sql`).
  - Added cross-paper **Technical Benchmark** synthesis (`TechnicalComparisonTab.tsx`) comparing architectures, objectives, quantitative benchmarks, methodological trade-offs, consensus, and divergences.
  - Added **Ideas & Proposal Studio** (`ResearchProposalTab.tsx`) with AI proposal generation, critic refinement, collection novelty boundary disclosure, `.md`/`.tex` export, **Save Note**, and direct **Send to Paper Synthesis** (`PaperOrchestraView.tsx`).
- **Delete Controls & Native Confirmation Alert System**: Added accessible `<dialog>` destructive confirmation alerts (`MatrixConfirmDialog.tsx`) and status alert feedback (`role="status"` + toast notifications) for removing individual or bulk-selected matrix papers, deleting matrix workspaces, deleting extracted cell claims (`delete_matrix_extraction`), deleting research proposals, and removing matrix columns.
- **Modernized AI Explanation & Editorial UI**: Redesigned `Panel3Evidence`, `Panel2Workspace`, `PaperUnderstandingPanel`, and `DiscoverPaperAssistant` with editorial hierarchy, WAI-ARIA tabs, `tabular-nums`, progressive disclosures, and native `<dialog>` modals/lightboxes.

### Fixed
- **Matrix Table Blowout, Untracked Titles & Extraction Hydration**: Fixed `<table className="min-w-max">` horizontal column blowout, recovered real paper titles across `papers`, `paper_files`, and OCR/chunk page-1 headings (`resolve_display_title`), hydrated `pdf_ocr_pages` into matrix field extraction, guarded empty regex captures, removed hardcoded smart-grid/blockchain copilot templates, and eliminated fake static section/table/figure labels in `EvidenceDetailsPanel.tsx`.
- **Discover Fetch & Access-Required Resolution**: Improved scholarly discovery and PDF access-required/open-access mirror fallback handling (`academic_search`, `pdf_resolver.rs`, `docs/discover-query-search.md`, `docs/PDF_ACCESS_AND_READER.md`).
- **Desktop Tray, Close Behavior, Auto-Updater & Startup Polish**: Hardened close-to-tray confirmation, auto-start, updater origin/SemVer handling, startup loading theme, and sidebar navigation cleanup (removed redundant `Research Assistant` entry from the Research sidebar).

## [0.2.0] - 2026-12-10

### Added
- **Infinity Publish Guide Module**: Added academic publication discovery, venue matching, ISSN & indexing verification (OpenAlex, Crossref, DOAJ, Scopus), publication route & fee classification (Diamond OA, Free/Subscription, Hybrid, Paid OA, APC tracking), versioned guideline monitoring with change detection, source-grounded AI publication assistant (RAG), and a manuscript publication readiness checker (`src/features/publish-guide/`, `src-tauri/src/services/publish_guide/`, `0020_publish_guide.sql`).
- **PaperOrchestra Multi-Agent Pipeline & Live LaTeX Template Selector**: Integrated multi-agent paper synthesis workflows (upstream research, outline planning, literature synthesis, plotting/diagram sandbox, section writing, content refinement, and Citation F1 / SxS / review quality autoraters) alongside an interactive **LaTeX Template Selector** supporting 7 bundled conference/journal templates (`cvpr2025`, `iclr2025`, `neurips2025`, `icml2025`, `acl2025`, `ieee_trans`, `arxiv_preprint`) with real-time column geometry and margin rules inspection.
- **Built-In Tectonic LaTeX Compiler & PDF Preview**: Integrated built-in TeX compilation (`tex_compiler.rs`, `tex_engine.rs`, `TexCompilerPane.tsx`) with live PDF canvas rendering preview (`pdf_render.rs`, `PdfCanvasModal.tsx`).
- **3-Pane Literature Workspace & Extracted PDF Assets**: Added the 3-pane Literature Workspace reading & synthesis pipeline (`literatureWorkspaceStore.ts`, `literature.rs`, `literature_asset_service.rs`, `pdf_assets.py`, `0021_literature_extracted_assets.sql`) with Discover save-before-download gating and PDF asset extraction.
- **Pre-Flight PDF/DOC/DOCX Manuscript Upload & Concept Extraction**: Added pre-flight document upload and concept/structure extraction (`doc_extractor.rs`, `manuscript_package.rs`, `manuscript_analyzer.py`, `ManuscriptUploadExtractPanel.tsx`, `useManuscriptUpload.ts`) across the AI Tools Hub and all 8 AI tools.
- **Multi-Model Configurator & API-First AI Tools Suite**: Added per-role multi-model configuration (`modelCatalog.ts`, `AiToolsModelSelector.tsx`) and live scholarly/LLM-backed execution (`citation_verifier.rs`, `similarity_engine.rs`, `useAiToolReadiness.ts`, `AiConfigurationRequiredAlert.tsx`) with clear setup alerts when no API key or local LLM is configured.

### Fixed
- **White Screen & Tauri v2 Package Alignment**: Fixed missing `@tauri-apps/plugin-dialog` Vite import resolution errors, aligned Tauri v2 NPM and Rust dependency versions, and resolved the React `useRef` startup runtime error.
- **My Library Sidebar Count & Visibility Mismatch**: Added `0019_mark_downloaded_unmerged_papers_saved.sql` so downloaded and unmerged library items reflected in sidebar counters render reliably inside My Library.
- **Discover Workflow & Official Download Compliance**: Fixed Discover page bugs and enforced explicit library save before official PDF download or Literature Workspace addition.

### Changed & Removed
- **Purged Legacy Modules, Pre-Seeded Demo Data & Heuristic Fallbacks**: Removed deprecated IEEE Open Access (`IeeeOpenAccessView.tsx`), licensing (`src/features/licensing/*`), Saved Reports (`SavedReportsView.tsx`), crawl drawer UI, `nightly.yml`, pre-seeded sample papers/DOIs (`sampleData.ts`, demo manuscripts), and local regex rewriting fallbacks so all core modules operate on dynamic, live-verified data.
- **Dynamic Version Synchronization & HTTP User-Agents**: Synchronized manifests, UI fallback versions, `python-engine/pyproject.toml`, `latest.json`, and Rust HTTP `User-Agent` headers (`CARGO_PKG_VERSION`) for `v0.2.0`.

## [0.1.2] - 2026-11-07

### Added
- **Multi-Layer Resilient Auto-Update Discovery:**
  - Added primary raw manifest update discovery (`raw.githubusercontent.com/.../latest.json`) bypassing cross-domain 302 redirects.
  - Added secondary web fetch fallback querying the GitHub Releases API when native updater transport fails.
  - Added direct browser installer download actions (`.exe`, `.dmg`, `.AppImage`) and direct link to GitHub Releases in the update failure state.
- **Python Engine Test & Dependency Automation:**
  - Added `python-engine/requirements.txt` and `python-engine/requirements-dev.txt` for automatic dependency installation.
  - Added package installation (`pip install -e ./python-engine`) in CI to ensure test modules cleanly import `paper_scraper`.
- **System Platform Target Triple Diagnostics:**
  - Added compile-time `target_triple` detection to Rust `PlatformInfo` (`x86_64-pc-windows-msvc`, `aarch64-apple-darwin`, `x86_64-unknown-linux-gnu`) eliminating `undefined` platform display.

### Fixed
- **CI Quality Gate Failures:**
  - Fixed Python CI test execution in `.github/workflows/ci.yml` by installing project requirements (`scrapy`, `httpx`, `respx`, `pytest-asyncio`).
  - Fixed Rust cross-platform matrix failures (`ubuntu-latest`, `macos-latest`, `windows-latest`) by formatting all adapter sources to comply with `cargo fmt --check`.
  - Harmonized article page accessibility label in `DiscoverView.tsx` and extended test timeout to prevent parallel Vitest run aborts.
- **Auto-Update Transport & Manifest Generation:**
  - Fixed `tauri-plugin-updater` reqwest network error on Windows by providing explicit headers (`User-Agent`, `Accept`) and fallback routes.
  - Fixed `scripts/generate-update-manifest.mjs` to auto-infer release tag from version and populate platform binaries even when Minisign signature files are not present.
- **Commit Attribution Integrity:**
  - Enforced repository owner identity (`sanjay-m6` / `sanjay-m6@users.noreply.github.com`) in `AGENTS.md` and `.agents/rules/` for all git commits and releases.

## [0.1.1] - 2026-11-05

### Added
- **AI Tools Beta Indicator:** Added visual "Beta" tags across the AI Tools navigation and workspace views:
  - Displayed high-contrast amber `Beta` tag badge next to `AI TOOLS` category header in the secondary sidebar panel.
  - Added `Beta` sub-navigation tag to `Academic Writing Assistant`.
  - Added `Beta` badges to the `Academic Writing Assistant` workspace master header, individual tool workspace views, and the AI Tools Hub hero banner.
- **Scholarly Query Expansion:** Added multi-pass academic query expansion and comprehensive cross-source paper discovery.

### Fixed
- **Academic Paper Discovery & Scraper Resilience:**
  - Resolved Europe PMC 503 service outage and intermittent endpoint failures across Rust (`query_search.rs`, `biorxiv.rs`, `medrxiv.rs`, `nature.rs`, `pmc.rs`) and Python (`epmc.py`, `engine.py`, `adapter_engine.py`).
  - Added resilient Crossref fallback querying prefixes `10.1101` (bioRxiv/medRxiv), `10.1038` (Nature), and biomedical journal articles (PubMed/PMC).
  - Increased HTTP connection and adapter timeouts from 14s to 35s, with an overall query deadline of 45s to prevent query timeouts during high traffic.
  - Fixed truthful PDF detection to prevent false positives and correctly reflect publisher open-access status.
- **Authentication & Sign-In UI Polish:**
  - Completely removed the legacy offline guest bypass ("Continue as Local Researcher") from the authentication system and UI, unifying user onboarding around clean Sign In and Account Creation.
  - Fixed auth container styling and background contrast to eliminate dark borders and ensure seamless visual harmony across dark and light modes.
  - Completely removed experimental `HoleBackground` animation and WebGL/canvas dependencies to optimize UI performance and eliminate visual artifacts.

## [0.1.0] - 2026-11-03

### Added
- **Cross-Platform Operating System Support:** Engineered first-class support for Windows 10/11 (x64 and ARM64), Linux (AppImage, Debian `.deb`, and Fedora/RHEL `.rpm`), and macOS (Apple Silicon M1/M2/M3/M4 `aarch64-apple-darwin` and Intel `x86_64-apple-darwin`).
- **Platform Abstraction Layer:** Created modular Rust abstractions (`src-tauri/src/platform/`) providing cross-platform application data and research library path resolution, process execution isolation, and native background process control.
- **Dynamic System Platform IPC:** Added `app_platform` Tauri command and frontend `getAppPlatform()` API displaying real-time OS name, architecture, kernel family, target triple, and storage paths.
- **Pure-Rust In-Memory Archive Extraction:** Built native ZIP decompression via the `zip` crate to eliminate external OS shell dependencies (`powershell`, `unzip`).
- **Automated Cross-Platform GitHub Actions Matrix:** Created complete automated workflows (`build.yml`, `ci.yml`, `build-windows.yml`, `build-linux.yml`, `build-macos.yml`, `release.yml`, `nightly.yml`) building, testing, and packaging across Windows, Linux, and macOS runners.
- **Signed In-App Automatic Updates:** Integrated official Tauri v2 updater (`@tauri-apps/plugin-updater`, `tauri-plugin-updater`) with Minisign Ed25519 cryptographic signature verification and multi-platform `latest.json` generation.
- **Dedicated In-App Updates & Diagnostics UI:** Added Settings Updates panel and About dialog displaying current version (v0.1.0), update check status, download progress, release channel selection (Stable/Beta), and platform diagnostics.
- **Multi-Source Academic Discovery Engine:** Integrated unified search across arXiv (Atom feed), Crossref, Semantic Scholar, OpenAlex, and Europe PMC with deduplication and token bucket rate pacing.
- **Configurable Website Scraping & Crawler:** Built HTML metadata extraction framework supporting Dublin Core, Highwire Press, and JSON-LD structured schemas, RFC-compliant robots.txt parsing, and background crawl jobs.
- **Paper Processing Pipeline:** Implemented metadata normalization (DOI standardization, author arrays, publication date parsing), near-duplicate scoring (Jaro-Winkler title distance and DOI exact match), and transactional paper merging with audit logs.
- **PDF Document Processing:** Added SHA-256 streaming file integrity calculation, PDF magic-byte verification (`%PDF-`), text extraction via worker threads, and graceful degradation for corrupt, textless, or encrypted documents.
- **Research Library & Full-Text Search:** Integrated SQLite 3 FTS5 virtual tables indexing titles, abstracts, and extracted PDF text with sub-50ms query times.
- **Collections & Research Tags:** Added hierarchical research collections, multi-tag assignments, bulk management, and safety invariants preventing paper deletion when collections or tags are removed.
- **Academic Citation Exports:** Added citation serializers for BibTeX, RIS, CSV, and JSON formats supporting individual and full-library batch exports.
- **Comprehensive Platform Documentation:** Added 10 production architecture guides in `docs/platform/` covering Windows, Linux, macOS, Apple Silicon, GitHub Actions, Release Process, Auto Update, Code Signing, and Troubleshooting.

### Fixed
- **Windows Loader Fault `0xc0000139` (`STATUS_ENTRYPOINT_NOT_FOUND`):** Injected Windows Common Controls v6 (`comctl32.dll`) manifest dependency into the MSVC linker in `build.rs` to resolve missing `TaskDialogIndirect` entrypoint during unit and integration test execution.
- **Duplicate Resource Collision (`CVT1100`):** Configured `WindowsAttributes::new_without_app_manifest()` in `build.rs` to prevent conflicting manifest resource generation between `tauri_build` and MSVC linker arguments.
- **Shell & Toolchain Dependencies:** Removed hardcoded calls to `powershell -Command Expand-Archive` and `where.exe`, replacing them with portable Rust functions and system `PATH` resolution.
- **Hardcoded File System Paths:** Eliminated hardcoded references to `%APPDATA%`, `%USERPROFILE%`, and `%HOME%` in favor of standard `dirs` crate resolution across Windows, Linux, and macOS.
- **Tauri IPC Command Registration:** Registered all Phase 8 commands (citation exports, document status, reading progress, bulk collections/tags) and `app_platform` in `tauri::generate_handler!`.
- **CSV Formula Injection:** Neutralized spreadsheet formula execution triggers (`=`, `+`, `-`, `@`, `\t`, `\r`) with leading whitespace trimming.
- **Unbounded HTTP Streaming:** Capped crawler response body consumption at 10 MB maximum via streaming chunks to prevent memory exhaustion.
- **BibTeX Character Escaping:** Escaped LaTeX special characters (`{`, `}`, `\`, `%`, `&`, `_`, `#`, `~`, `^`) in generated BibTeX citations.

### Security
- **Anti-SSRF Protection:** Enforced `UrlGuard` blocking access to loopback (`127.0.0.0/8`), link-local (`169.254.0.0/16`), cloud metadata (`169.254.169.254`), and RFC1918 private IP ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`).
- **Content Security Policy (CSP):** Enforced strict CSP in `tauri.conf.json` preventing remote script execution and inline scripts in production.
- **Path Traversal Defense:** Enforced strict filesystem path canonicalization, rejecting directory traversal attempts (`..`).
- **Data Protection Guarantee:** Guaranteed that application updates never overwrite or purge user databases or stored research collections.
