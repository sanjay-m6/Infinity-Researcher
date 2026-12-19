# Infinity Research Planner — CPM Intelligence System

**Plan smarter. Discover bottlenecks. Finish research on time.**

Critical Path Method (CPM) Intelligence is a native offline-first project scheduling, risk modeling, and visualization workspace integrated directly into Infinity Researcher's **Research Projects** module.

## Core Capabilities

- **Mathematical CPM Engine (Rust)**: $O(V + E)$ DAG validation, deterministic forward/backward pass, Generalized Precedence Diagram Method (`FS`, `SS`, `FF`, `SF` with signed lag/lead), working & elapsed calendars, total/free float, DP critical path counting, and bounded enumeration.
- **Interactive Network Diagram (`@xyflow/react` + ELK Web Worker)**: Activity-on-Node canvas with 3-row academic nodes (`ES | Dur | EF`, `Code | Title | Phase`, `LS | TF | LF`), compact zoom mode, right-click actions, drag-connect cycle rejection, relationship/lag editing, undo/redo, and SVG/PNG exports.
- **Synchronized Gantt Chart**: Multi-scale (`Hours`, `Days`, `Weeks`, `Months`, `Quarters`) SVG timeline synced with collapsible phase rows, float whiskers, baseline comparison bars, deadline markers, and explicit dependency impact previews on bar edits.
- **Editable Calculation Table**: Sortable, keyboard-navigable, row-virtualized table with inline duration editing, formula walkthrough explanations, CSV, and `.xlsx` export.
- **What-If Delay Simulator**: Isolated sandbox testing delays, task compression, dependencies, holidays, and deadlines with optimistic version concurrency before transactional apply.
- **PERT & Seeded Monte Carlo Simulation**: Three-point (`O <= M <= P`) normal CDF probability plus reproducible Beta-PERT / Triangular Monte Carlo risk histograms (`P50`–`P95`, criticality index, cancellable background execution).
- **Immutable Baselines**: Capture snapshots resilient to later task edits/renames/deletions and track scope and finish variance.
- **Privacy-Guarded AI Planning & Verified Insights**: Generates DAG-validated schedule proposals and only surfaces numerical duration-compression claims after verification by the simulator, with complete deterministic offline fallback.
- **Academic Exports**: Pure-Rust multi-page A4 PDF reports, landscape Gantt PDFs, OOXML `.xlsx`, formula-safe `.csv`, `.tex`, `.html`, `.md`, and versioned JSON import/export.

## Documentation Index

- [User Guide](USER_GUIDE.md) — Step-by-step scheduling workflow, reading nodes, simulation, PERT, and reports
- [Architecture](ARCHITECTURE.md) — End-to-end Rust/Tauri/React module breakdown & chunk isolation
- [Algorithms](ALGORITHMS.md) — Forward/backward pass equations, PDM difference constraints, calendar math, PERT & Monte Carlo
- [Database Schema](DATABASE.md) — Migration `0024` tables, constraints, transaction boundaries, and legacy preservation
- [Backend & TypeScript API](API.md) — Tauri IPC commands, structured `CommandError` codes, and typed wrappers
- [Testing & Verification](TESTING.md) — Automated unit, integration, frontend, bundle, and benchmark results
