# CPM Intelligence Architecture

## Overview

The CPM Intelligence feature extends Infinity Researcher cleanly across the Tauri IPC boundary without duplicating projects, tasks, milestones, paper links, or AI provider infrastructure.

```
ProjectDetailView (lazy boundary via React.lazy)
 └── CPMWorkspace
      ├── CPMDashboard         (KPIs, warnings, bottlenecks, milestones, SVG mini-preview)
      ├── LazyCPMNetwork       (@xyflow/react + Web Worker elkjs layered layout)
      ├── CPMGanttChart        (Synced frozen activity tree + SVG timeline + simulation preview)
      ├── CPMCalculationTable  (Virtualized sortable table + inline edit + calculation walkthrough)
      ├── CPMCriticalPaths     (Multi-path explorer & shared bottleneck analyzer)
      ├── CPMSimulator         (Isolated sandbox, named scenarios, optimistic apply)
      ├── CPMPertAnalysis      (3-point PERT + cancellable Tauri Monte Carlo event stream)
      ├── CPMBaselineComparison(Immutable historical snapshots & variance diff)
      ├── CPMAssistant         (Privacy-guarded AI schedule proposals & simulator-verified tips)
      └── CPMSettings          (Working calendar, timezone, breaks, holidays)
            │
            ▼ Typed IPC (src/lib/desktop-api/cpm.ts)
     Tauri Backend (src-tauri/src/commands/cpm.rs -> tokio::task::spawn_blocking)
      ├── repositories/schedule_repo.rs  (O(1) batched SQLite reads, SAVEPOINT transactions)
      ├── services/schedule_calendar.rs  (chrono-tz DST, breaks, holidays, exact boundaries)
      ├── services/cpm_graph.rs          (O(V+E) indexed DAG, cycle paths, summary exclusion)
      ├── services/cpm_engine.rs         (Forward/backward pass, PDM constraints, DP path count)
      ├── services/cpm_simulator.rs      (Cloned-input scenario diff & optimistic version guard)
      ├── services/pert_engine.rs        (Normal CDF & reproducible seeded StdRng Monte Carlo)
      ├── services/cpm_export.rs         (Pure-Rust A4 PDF/lopdf+ttf-parser, XLSX, CSV, JSON)
      └── services/cpm_ai_service.rs     (Schema validation + offline deterministic fallback)
```

## Bundle & Runtime Isolation

- `src/features/projects/ProjectDetailView.tsx` lazy-loads `CPMWorkspace` via `React.lazy`.
- `CPMWorkspace` further lazy-loads `CPMNetwork` (`@xyflow/react`), and `elkjs` is only loaded dynamically inside `src/features/projects/cpm/workers/graphLayout.worker.ts`.
- `vite.config.ts` splits `src/features/projects/cpm` into `feature-cpm` (dashboard, Gantt, calculation table, simulator, PERT, baselines, AI, settings) and isolates `@xyflow/react`, `d3-*`, `zustand`, `CPMNetwork`, and graph helpers into `feature-cpm-network`, while `elkjs` loads exclusively inside `graphLayout.worker` (`elk.bundled` worker chunk) so initial bootstrap remains unaffected unless CPM views are opened.
- Heavy backend computations (`calculate_schedule`, `run_monte_carlo`, `export`) run via `tokio::task::spawn_blocking` after releasing the SQLite mutex so UI and background sync never block.
