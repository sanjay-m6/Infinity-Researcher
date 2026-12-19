# Scheduling Algorithms & Mathematical Specification

Implemented across `src-tauri/src/services/cpm_graph.rs`, `cpm_engine.rs`, `schedule_calendar.rs`, and `pert_engine.rs`.

## 1. Integer Time Normalization & Checked Arithmetic

All planned, remaining, lag, and float values are normalized internally to integer `i64` minutes (`default 1 working day = 480 minutes`) with `checked_add` and `checked_sub` returning structured `SCHEDULE_OVERFLOW` errors rather than silently wrapping or rounding floating-point numbers.

## 2. DAG Normalization Policies

- **Parent Summary Rollup**: Tasks referenced via `parent_task_id` are excluded from active leaf scheduling so subtask durations are not double-counted; edges linking summary nodes emit a `SUMMARY_TASK_DEPENDENCY` warning.
- **Excluded / Cancelled Tasks**: Tasks marked `status = "cancelled"` or `include_in_cpm = false` are excluded from critical path calculations consistently.
- **Topological Sort & Cycle Extraction**: Deterministic Kahn's algorithm backed by a min-heap (`sort_order`, `activity_code`, `task_id`) guarantees reproducible ordering in $O((V + E) \log V)$. On cycle detection, ordered DFS extracts and formats the exact loop (`A -> C -> A`).

## 3. Generalized Precedence Diagram Method (PDM)

Each dependency between predecessor $i$ ($D_i$) and successor $j$ ($D_j$) with lag $L$ is represented as a start-time difference constraint $S_j \ge S_i + W_{ij}$:

- **Finish-to-Start (`FS`)**: $W_{ij} = D_i + L$
- **Start-to-Start (`SS`)**: $W_{ij} = L$
- **Finish-to-Finish (`FF`)**: $W_{ij} = D_i + L - D_j$
- **Start-to-Finish (`SF`)**: $W_{ij} = L - D_j$

**Forward Pass**:
$$ES_j = \max\left(M^{\min}_j,\ \max_{(i,j)\in E}(ES_i + W_{ij})\right), \quad EF_j = ES_j + D_j$$
Project Duration: $T_{\text{proj}} = \max_{v \in V} EF_v$.

**Backward Pass** (unconstrained baseline pass plus explicit `SNLT`/`FNLT`/`MSO`/`MFO` limits):
$$LS_i = \min\left(T_{\text{proj}} - D_i,\ M^{\max}_i - D_i,\ \min_{(i,j)\in E}(LS_j - W_{ij})\right), \quad LF_i = LS_i + D_i$$

**Floats**:
- Total Float: $TF_i = LS_i - ES_i = LF_i - EF_i$
- Free Float: $FF_i = \min\left(T_{\text{proj}} - EF_i,\ \min_{(i,j)\in E}(ES_j - (ES_i + W_{ij}))\right)$

**Deadline Separation**: External target deadline bounds compute `deadline_buffer_minutes` and `deadline_constrained_float` separately from the unconstrained backward pass so late deadlines never erase intrinsic critical paths (`TF = 0`).

## 4. Tight Edges & Bounded Critical Path Enumeration

An edge $(i, j)$ is marked critical (`is_critical = true`) strictly when node $i$ is critical, node $j$ is critical, and constraint slack $ES_j - (ES_i + W_{ij}) = 0$. Path totals from initial to terminal critical nodes are counted via topological DAG dynamic programming (saturating `u64`), while enumerated paths are bounded at `MAX_ENUMERATED_CRITICAL_PATHS = 200` with `paths_truncated` communicated to callers.

## 5. Working Calendar & Boundaries

`ScheduleCalendar` compiles IANA timezones (`chrono-tz`), DST spring-forward/fall-back resolution, weekday masks, daily start/end windows, break intervals, and project holidays. A single `480m` task starting `Mon 09:00` completes at `Mon 17:00`, while a successor starting at offset `480` snaps forward cleanly to `Tue 09:00`.

## 6. PERT & Seeded Monte Carlo Simulation

- Classical PERT: $TE = (O + 4M + P)/6$, $\sigma = (P - O)/6$, $\sigma^2 = ((P - O)/6)^2$, validated against $0 \le O \le M \le P$. Normal CDF approximates deadline hit probability when path $\sigma > 0$.
- Monte Carlo: Uses reproducible `StdRng::seed_from_u64(seed)` sampling either **Beta-PERT** ($\lambda = 4$, sampled via Marsaglia–Tsang Gamma variates) or **Triangular** durations, running full DAG recalculations per trial to compute `P50`/`P80`/`P90`/`P95` and per-task criticality indices.
