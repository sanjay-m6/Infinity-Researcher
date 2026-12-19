//! Directed Acyclic Graph (DAG) construction, validation, deterministic
//! topological sorting, and ordered cycle-path extraction for CPM scheduling.

use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, HashSet};

use crate::domain::cpm::{
    DependencyType, DurationMode, DurationUnit, ScheduleWarning, TaskConstraintType,
    WarningSeverity,
};
use crate::errors::AppError;

/// Raw task record normalized into memory before graph construction.
#[derive(Debug, Clone)]
pub struct CpmTaskInput {
    pub task_id: String,
    pub activity_code: String,
    pub title: String,
    pub description: Option<String>,
    pub phase: String,
    pub status: String,
    pub priority: String,
    pub milestone_id: Option<String>,
    pub milestone_title: Option<String>,
    pub parent_task_id: Option<String>,
    pub sort_order: i64,
    pub planned_duration_minutes: Option<i64>,
    pub remaining_duration_minutes: Option<i64>,
    pub duration_unit: DurationUnit,
    pub duration_mode: DurationMode,
    pub include_in_cpm: bool,
    pub is_milestone: bool,
    pub constraint_type: TaskConstraintType,
    pub constraint_date: Option<String>,
    pub start_date: Option<String>,
    pub due_date: Option<String>,
    pub actual_start_at: Option<String>,
    pub completed_at: Option<String>,
    pub estimated_hours: Option<f64>,
    pub actual_hours: Option<f64>,
    pub schedule_notes: Option<String>,
    pub optimistic_duration_minutes: Option<i64>,
    pub most_likely_duration_minutes: Option<i64>,
    pub pessimistic_duration_minutes: Option<i64>,
    pub linked_papers_count: usize,
    pub reviewed_papers_count: usize,
}

/// Raw dependency record normalized into memory before graph construction.
#[derive(Debug, Clone)]
pub struct CpmDependencyInput {
    pub id: String,
    pub task_id: String,            // successor
    pub depends_on_task_id: String, // predecessor
    pub dependency_type: DependencyType,
    pub lag_minutes: i64,
    pub description: Option<String>,
}

/// Validated, indexed DAG ready for O(V + E) forward/backward passes.
#[derive(Debug, Clone)]
pub struct ValidatedCpmGraph {
    /// Active scheduled leaf task inputs indexed `0..n`.
    pub nodes: Vec<CpmTaskInput>,
    pub index_by_id: HashMap<String, usize>,
    /// Summary parent tasks excluded from active leaf scheduling, rolled up from children.
    pub summary_task_ids: HashSet<String>,
    pub excluded_task_ids: HashSet<String>,
    pub edges: Vec<CpmDependencyInput>,
    /// Adjacency list: `outgoing[pred_idx]` -> list of edge indices in `edges`.
    pub outgoing: Vec<Vec<usize>>,
    /// Reverse adjacency list: `incoming[succ_idx]` -> list of edge indices in `edges`.
    pub incoming: Vec<Vec<usize>>,
    /// Deterministic topological order of `0..nodes.len()`.
    pub topo_order: Vec<usize>,
    /// Non-fatal warnings surfaced during graph normalization.
    pub warnings: Vec<ScheduleWarning>,
}

#[derive(Debug, Clone)]
pub struct GraphCycleError {
    pub cycle_ids: Vec<String>,
    pub cycle_labels: Vec<String>,
    pub message: String,
}

/// Validates task/dependency inputs, checks structural invariants, excludes summary/cancelled
/// tasks cleanly, detects cycles (returning the exact ordered cycle path), and produces a
/// deterministic topological ordering in O((V + E) log V) due to deterministic heap tie-breaking.
pub fn build_and_validate_graph(
    all_tasks: &[CpmTaskInput],
    all_deps: &[CpmDependencyInput],
) -> Result<ValidatedCpmGraph, Result<GraphCycleError, AppError>> {
    let mut warnings = Vec::new();

    // Identify parent summary tasks (any task referenced as `parent_task_id` by another task)
    let mut summary_task_ids = HashSet::new();
    let all_by_id: HashMap<&str, &CpmTaskInput> =
        all_tasks.iter().map(|t| (t.task_id.as_str(), t)).collect();

    for t in all_tasks {
        if let Some(ref pid) = t.parent_task_id {
            if all_by_id.contains_key(pid.as_str()) {
                summary_task_ids.insert(pid.clone());
            }
        }
    }

    // Partition active schedulable nodes vs excluded (cancelled / include_in_cpm=false / summary)
    let mut nodes = Vec::new();
    let mut index_by_id = HashMap::new();
    let mut excluded_task_ids = HashSet::new();

    let mut sorted_tasks: Vec<&CpmTaskInput> = all_tasks.iter().collect();
    sorted_tasks.sort_by(|a, b| {
        a.sort_order
            .cmp(&b.sort_order)
            .then_with(|| a.activity_code.cmp(&b.activity_code))
            .then_with(|| a.task_id.cmp(&b.task_id))
    });

    for t in sorted_tasks {
        if summary_task_ids.contains(&t.task_id) {
            continue;
        }
        if !t.include_in_cpm || t.status == "cancelled" {
            excluded_task_ids.insert(t.task_id.clone());
            continue;
        }
        if let Some(d) = t.planned_duration_minutes {
            if d < 0 {
                return Err(Err(AppError::coded(
                    "INVALID_DURATION",
                    format!(
                        "Activity '{}' ({}) has a negative planned duration ({} minutes).",
                        t.title, t.activity_code, d
                    ),
                    false,
                )));
            }
        }
        if let Some(r) = t.remaining_duration_minutes {
            if r < 0 {
                return Err(Err(AppError::coded(
                    "INVALID_DURATION",
                    format!(
                        "Activity '{}' ({}) has a negative remaining duration ({} minutes).",
                        t.title, t.activity_code, r
                    ),
                    false,
                )));
            }
        }

        let idx = nodes.len();
        index_by_id.insert(t.task_id.clone(), idx);
        nodes.push(t.clone());
    }

    let n = nodes.len();
    let mut outgoing = vec![Vec::new(); n];
    let mut incoming = vec![Vec::new(); n];
    let mut edges = Vec::new();
    let mut seen_edge_keys: HashSet<(String, String, DependencyType)> = HashSet::new();

    for dep in all_deps {
        if dep.task_id == dep.depends_on_task_id {
            return Err(Err(AppError::coded(
                "INVALID_DEPENDENCY",
                format!("Self-dependency detected on task '{}'.", dep.task_id),
                false,
            )));
        }

        if !all_by_id.contains_key(dep.task_id.as_str())
            || !all_by_id.contains_key(dep.depends_on_task_id.as_str())
        {
            return Err(Err(AppError::coded(
                "INVALID_DEPENDENCY",
                format!(
                    "Dependency '{}' references a missing task ({} -> {}).",
                    dep.id, dep.depends_on_task_id, dep.task_id
                ),
                false,
            )));
        }

        if summary_task_ids.contains(&dep.task_id)
            || summary_task_ids.contains(&dep.depends_on_task_id)
        {
            warnings.push(ScheduleWarning {
                code: "SUMMARY_TASK_DEPENDENCY".to_string(),
                severity: WarningSeverity::Warning,
                task_ids: vec![dep.depends_on_task_id.clone(), dep.task_id.clone()],
                title: "Dependency on summary parent task ignored".to_string(),
                message: "Summary parent tasks derive dates from subtasks; link leaf activities directly for deterministic CPM scheduling.".to_string(),
                suggested_action: Some("Move dependency to leaf subtasks".to_string()),
            });
            continue;
        }

        if excluded_task_ids.contains(&dep.depends_on_task_id)
            && index_by_id.contains_key(&dep.task_id)
        {
            let pred_title = all_by_id
                .get(dep.depends_on_task_id.as_str())
                .map(|t| t.title.as_str())
                .unwrap_or(&dep.depends_on_task_id);
            let succ_title = all_by_id
                .get(dep.task_id.as_str())
                .map(|t| t.title.as_str())
                .unwrap_or(&dep.task_id);
            warnings.push(ScheduleWarning {
                code: "EXCLUDED_PREDECESSOR".to_string(),
                severity: WarningSeverity::Warning,
                task_ids: vec![dep.depends_on_task_id.clone(), dep.task_id.clone()],
                title: "Active task depends on excluded/cancelled predecessor".to_string(),
                message: format!(
                    "\"{}\" depends on \"{}\", which is cancelled or excluded from CPM.",
                    succ_title, pred_title
                ),
                suggested_action: Some("Remove dependency or re-include predecessor".to_string()),
            });
            continue;
        }

        if excluded_task_ids.contains(&dep.task_id)
            || excluded_task_ids.contains(&dep.depends_on_task_id)
        {
            continue;
        }

        let key = (
            dep.task_id.clone(),
            dep.depends_on_task_id.clone(),
            dep.dependency_type,
        );
        if !seen_edge_keys.insert(key) {
            return Err(Err(AppError::coded(
                "INVALID_DEPENDENCY",
                format!(
                    "Duplicate {} dependency between '{}' and '{}'.",
                    dep.dependency_type.short_code(),
                    dep.depends_on_task_id,
                    dep.task_id
                ),
                false,
            )));
        }

        let pred_idx = index_by_id[&dep.depends_on_task_id];
        let succ_idx = index_by_id[&dep.task_id];
        let edge_idx = edges.len();
        edges.push(dep.clone());
        outgoing[pred_idx].push(edge_idx);
        incoming[succ_idx].push(edge_idx);
    }

    // Deterministic Kahn topological sort
    let mut in_degree: Vec<usize> = incoming.iter().map(Vec::len).collect();
    let mut ready: BinaryHeap<Reverse<(i64, String, String, usize)>> = BinaryHeap::new();
    for (idx, &deg) in in_degree.iter().enumerate() {
        if deg == 0 {
            ready.push(Reverse((
                nodes[idx].sort_order,
                nodes[idx].activity_code.clone(),
                nodes[idx].task_id.clone(),
                idx,
            )));
        }
    }

    let mut topo_order = Vec::with_capacity(n);
    while let Some(Reverse((_, _, _, u))) = ready.pop() {
        topo_order.push(u);
        for &e_idx in &outgoing[u] {
            let v = index_by_id[&edges[e_idx].task_id];
            in_degree[v] -= 1;
            if in_degree[v] == 0 {
                ready.push(Reverse((
                    nodes[v].sort_order,
                    nodes[v].activity_code.clone(),
                    nodes[v].task_id.clone(),
                    v,
                )));
            }
        }
    }

    if topo_order.len() < n {
        let cycle = extract_cycle(&nodes, &edges, &outgoing, &index_by_id, &in_degree);
        return Err(Ok(cycle));
    }

    Ok(ValidatedCpmGraph {
        nodes,
        index_by_id,
        summary_task_ids,
        excluded_task_ids,
        edges,
        outgoing,
        incoming,
        topo_order,
        warnings,
    })
}

fn extract_cycle(
    nodes: &[CpmTaskInput],
    edges: &[CpmDependencyInput],
    outgoing: &[Vec<usize>],
    index_by_id: &HashMap<String, usize>,
    in_degree: &[usize],
) -> GraphCycleError {
    let n = nodes.len();
    // 0 = unvisited, 1 = visiting (on active stack), 2 = done
    let mut state = vec![0u8; n];
    let mut stack: Vec<usize> = Vec::new();
    let mut pos_in_stack: HashMap<usize, usize> = HashMap::new();

    for start in 0..n {
        if in_degree[start] == 0 || state[start] != 0 {
            continue;
        }
        if let Some(cycle_indices) = dfs_find_cycle(
            start,
            edges,
            outgoing,
            index_by_id,
            &mut state,
            &mut stack,
            &mut pos_in_stack,
        ) {
            let cycle_ids: Vec<String> = cycle_indices
                .iter()
                .map(|&i| nodes[i].task_id.clone())
                .collect();
            let cycle_labels: Vec<String> = cycle_indices
                .iter()
                .map(|&i| format!("{} ({})", nodes[i].title, nodes[i].activity_code))
                .collect();
            let message = format!(
                "Circular dependency detected: {}. Remove or reverse one relationship to restore a valid DAG.",
                cycle_labels.join(" → ")
            );
            return GraphCycleError {
                cycle_ids,
                cycle_labels,
                message,
            };
        }
    }

    GraphCycleError {
        cycle_ids: Vec::new(),
        cycle_labels: Vec::new(),
        message: "Circular dependency detected in project schedule graph.".to_string(),
    }
}

fn dfs_find_cycle(
    u: usize,
    edges: &[CpmDependencyInput],
    outgoing: &[Vec<usize>],
    index_by_id: &HashMap<String, usize>,
    state: &mut [u8],
    stack: &mut Vec<usize>,
    pos_in_stack: &mut HashMap<usize, usize>,
) -> Option<Vec<usize>> {
    state[u] = 1;
    pos_in_stack.insert(u, stack.len());
    stack.push(u);

    for &e_idx in &outgoing[u] {
        let v = index_by_id[&edges[e_idx].task_id];
        if state[v] == 1 {
            let start_pos = pos_in_stack[&v];
            let mut cycle = stack[start_pos..].to_vec();
            cycle.push(v);
            return Some(cycle);
        }
        if state[v] == 0 {
            if let Some(found) =
                dfs_find_cycle(v, edges, outgoing, index_by_id, state, stack, pos_in_stack)
            {
                return Some(found);
            }
        }
    }

    stack.pop();
    pos_in_stack.remove(&u);
    state[u] = 2;
    None
}
