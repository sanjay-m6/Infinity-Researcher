# CPM Intelligence User Guide

## 1. Opening CPM Intelligence

You can open a research project's schedule from any of the following shortcuts:
- **Research Projects -> Project Card -> CPM** button or **Project Details -> CPM Intelligence** tab
- **Overview**, **Tasks -> CPM Schedule**, **Timeline -> Open Critical Path & Gantt**, and **Target Deadline -> Analyze CPM**
- **Dashboard -> Active Research Projects -> CPM Schedule ->**
- **Tasks Workspace -> CPM Planner** or **Command Palette** (`Ctrl+K` -> *CPM Critical Path Intelligence*)

Opening CPM automatically loads your existing tasks, milestones, dependencies, dates, and linked research papers, and restores your most recently used CPM sub-view for that project.

## 2. Creating Activities & Assigning Durations

1. Click **Add Activity** (or right-click on the Network canvas).
2. Assign a unique **Activity Code** (auto-suggested: `A`, `B`, ..., or custom codes like `LR-001`, `MODEL-001`). Deleted codes are never silently reassigned to other tasks.
3. Choose **Planned Duration** and unit (`Minutes`, `Hours`, `Working Days`, `Working Weeks`) plus **Calendar Mode**:
   - **Working Hours**: respects configured workday hours, breaks, weekends, and holidays (e.g., an 8-hour day runs `09:00` to `17:00`).
   - **Continuous Elapsed**: advances wall-clock duration continuously (ideal for multi-day cluster training jobs requiring minimal active researcher hours in `Estimated Effort`).
4. Optional fields: **Remaining Duration**, **Scheduling Constraint** (`ASAP`, `SNET`, `SNLT`, `FNET`, `FNLT`, `MSO`, `MFO`), **PERT Estimates** (`Optimistic`, `Most Likely`, `Pessimistic`), and linked **Milestones**.

### Reviewing Existing Legacy Tasks

Existing projects created before CPM retain `planned_duration_minutes = NULL` so researcher effort hours are never silently misclassified as calendar duration. Click **Review & Convert Estimated Hours** in the Diagnostics banner to confirm or override durations explicitly.

## 3. Reading AON Nodes & Colors

Each expanded network node displays three rows:
- **Top Row**: `ES` (Earliest Start) | `Duration` | `EF` (Earliest Finish)
- **Middle Row**: Activity Code, Title, Research Phase, Status / Paper / Milestone indicators
- **Bottom Row**: `LS` (Latest Start) | `TF` (Total Float) | `LF` (Latest Finish)

Colors are paired with distinct borders and icons for accessibility:
- **Critical (`TF = 0`, Red `#EF4444` + Flame icon)**: any delay directly delays project completion.
- **Near-Critical (Amber `#F59E0B` + Alert icon)**: float is positive but within your threshold (default 1 working day).
- **Normal (Blue `#3B82F6`)**, **Completed (Green `#22C55E`)**, **Milestone (Violet `#8B5CF6`)**, **Blocked (Orange `#F97316`)**, **Excluded/Cancelled (Slate `#64748B`, dashed)**.

## 4. Connecting Dependencies & Handling Cycles

Drag from a source node's output handle to a target node's input handle (or edit links in the Task Editor / click any edge for **Relationship Type & Lag Editor**). Supports `FS`, `SS`, `FF`, `SF` and signed positive lags or negative leads. Any relationship forming a cycle is rejected with the exact path (for example `Literature Review -> Methodology -> Model Training -> Literature Review`).

## 5. What-If Simulation, Baselines, PERT & Exports

- **What-If Simulator**: Model duration changes, extra holidays, deadline moves, or parallel tasks in isolation. Live data remains untouched until you click **Apply Scenario to Live Schedule** (guarded against stale concurrent edits).
- **PERT & Monte Carlo**: Enter `O <= M <= P` estimates per activity, inspect classical normal-CDF deadline probability, and run reproducible seeded Monte Carlo trials (`Beta-PERT` or `Triangular`) to view `P50`/`P80`/`P90`/`P95` confidence dates.
- **Baselines**: Save immutable snapshots prior to milestones to inspect added/removed tasks, changed dependencies, and schedule variance.
- **Exports**: Generate standalone offline Academic PDF reports, Landscape Gantt PDFs, `.xlsx` workbooks, formula-safe `.csv`, `.html`, `.tex`, Markdown summaries, PNG/SVG diagrams, or versioned JSON schedules.

## 6. Keyboard Shortcuts

- `Ctrl + Enter`: Recalculate active project schedule
- `Escape`: Close task drawer, modal, or fullscreen mode
- `F`: Fit network diagram to viewport (when Network view is active)
- `Ctrl + Z` / `Ctrl + Shift + Z`: Undo / Redo node layout positions
- `Delete`: Remove selected dependency edge (with confirmation)
