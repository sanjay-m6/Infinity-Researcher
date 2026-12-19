//! Schedule health, baseline comparison, and deduplicated notification builder.

use std::collections::{HashMap, HashSet};

use chrono::Utc;
use uuid::Uuid;

use crate::domain::cpm::*;

/// Compares a preserved historical baseline against the current calculated schedule.
pub fn compare_schedule_baseline(
    baseline: &ScheduleBaseline,
    current: &CPMProjectResult,
) -> BaselineComparisonResult {
    let base_snap = &baseline.snapshot;
    let base_map: HashMap<&str, &CPMTaskResult> = base_snap
        .tasks
        .iter()
        .map(|t| (t.task_id.as_str(), t))
        .collect();
    let curr_map: HashMap<&str, &CPMTaskResult> = current
        .tasks
        .iter()
        .map(|t| (t.task_id.as_str(), t))
        .collect();

    let mut added_task_count = 0usize;
    let mut removed_task_count = 0usize;
    let mut changed_dependency_count = 0usize;
    let mut changed_duration_count = 0usize;
    let mut task_diffs = Vec::new();

    for ct in &current.tasks {
        let mut curr_preds = ct.predecessor_ids.clone();
        curr_preds.sort();

        if let Some(bt) = base_map.get(ct.task_id.as_str()) {
            let mut base_preds = bt.predecessor_ids.clone();
            base_preds.sort();

            let dur_changed = bt.effective_duration_minutes != ct.effective_duration_minutes;
            let deps_changed = base_preds != curr_preds;
            if dur_changed {
                changed_duration_count += 1;
            }
            if deps_changed {
                changed_dependency_count += 1;
            }
            let change_kind = if dur_changed
                || deps_changed
                || bt.earliest_finish != ct.earliest_finish
                || bt.title != ct.title
            {
                "modified"
            } else {
                "unchanged"
            };

            task_diffs.push(BaselineComparisonTaskDiff {
                task_id: ct.task_id.clone(),
                activity_code: ct.activity_code.clone(),
                title: ct.title.clone(),
                baseline_title: Some(bt.title.clone()),
                change_kind: change_kind.to_string(),
                baseline_duration_minutes: Some(bt.effective_duration_minutes),
                current_duration_minutes: Some(ct.effective_duration_minutes),
                baseline_start: bt.scheduled_start.clone(),
                current_start: ct.scheduled_start.clone(),
                baseline_finish: bt.scheduled_finish.clone(),
                current_finish: ct.scheduled_finish.clone(),
                finish_variance_minutes: Some(ct.earliest_finish - bt.earliest_finish),
                was_critical: bt.is_critical,
                is_critical_now: ct.is_critical,
                baseline_dependencies: base_preds,
                current_dependencies: curr_preds,
            });
        } else {
            added_task_count += 1;
            task_diffs.push(BaselineComparisonTaskDiff {
                task_id: ct.task_id.clone(),
                activity_code: ct.activity_code.clone(),
                title: ct.title.clone(),
                baseline_title: None,
                change_kind: "added".to_string(),
                baseline_duration_minutes: None,
                current_duration_minutes: Some(ct.effective_duration_minutes),
                baseline_start: None,
                current_start: ct.scheduled_start.clone(),
                baseline_finish: None,
                current_finish: ct.scheduled_finish.clone(),
                finish_variance_minutes: None,
                was_critical: false,
                is_critical_now: ct.is_critical,
                baseline_dependencies: Vec::new(),
                current_dependencies: curr_preds,
            });
        }
    }

    for bt in &base_snap.tasks {
        if !curr_map.contains_key(bt.task_id.as_str()) {
            removed_task_count += 1;
            let mut base_preds = bt.predecessor_ids.clone();
            base_preds.sort();
            task_diffs.push(BaselineComparisonTaskDiff {
                task_id: bt.task_id.clone(),
                activity_code: bt.activity_code.clone(),
                title: bt.title.clone(),
                baseline_title: Some(bt.title.clone()),
                change_kind: "removed".to_string(),
                baseline_duration_minutes: Some(bt.effective_duration_minutes),
                current_duration_minutes: None,
                baseline_start: bt.scheduled_start.clone(),
                current_start: None,
                baseline_finish: bt.scheduled_finish.clone(),
                current_finish: None,
                finish_variance_minutes: None,
                was_critical: bt.is_critical,
                is_critical_now: false,
                baseline_dependencies: base_preds,
                current_dependencies: Vec::new(),
            });
        }
    }

    let delayed_milestone_count = current.milestones.iter().filter(|m| m.is_delayed).count();

    let baseline_critical_codes = base_snap
        .tasks
        .iter()
        .filter(|t| t.is_critical)
        .map(|t| t.activity_code.clone())
        .collect();
    let current_critical_codes = current
        .tasks
        .iter()
        .filter(|t| t.is_critical)
        .map(|t| t.activity_code.clone())
        .collect();

    BaselineComparisonResult {
        baseline_id: baseline.id.clone(),
        baseline_name: baseline.name.clone(),
        baseline_created_at: baseline.created_at.clone(),
        baseline_start_date: base_snap.project_start_date.clone(),
        current_start_date: current.project_start_date.clone(),
        baseline_finish: baseline.projected_finish.clone(),
        current_finish: current.predicted_finish.clone(),
        baseline_duration_minutes: baseline.project_duration_minutes,
        current_duration_minutes: current.project_duration_minutes,
        schedule_variance_minutes: current.project_duration_minutes
            - baseline.project_duration_minutes,
        baseline_critical_codes,
        current_critical_codes,
        added_task_count,
        removed_task_count,
        changed_dependency_count,
        changed_duration_count,
        delayed_milestone_count,
        task_diffs,
    }
}

/// Builds deduplicated notifications for warnings & milestone risks in the active schedule version.
pub fn build_schedule_notifications(result: &CPMProjectResult) -> Vec<ScheduleNotificationItem> {
    let now = Utc::now().to_rfc3339();
    let mut seen_keys = HashSet::new();
    let mut items = Vec::new();

    for w in &result.warnings {
        if matches!(w.severity, WarningSeverity::Info) && w.code != "NO_DEPENDENCIES" {
            continue;
        }
        let dedup_key = format!("{}:{}", w.code, w.task_ids.join(","));
        if !seen_keys.insert(dedup_key.clone()) {
            continue;
        }
        items.push(ScheduleNotificationItem {
            id: format!("snotif_{}", Uuid::new_v4()),
            project_id: result.project_id.clone(),
            schedule_version: result.schedule_version.clone(),
            dedup_key,
            severity: w.severity,
            title: w.title.clone(),
            message: w.message.clone(),
            is_read: false,
            created_at: now.clone(),
        });
    }

    for ms in &result.milestones {
        if ms.is_delayed {
            let dedup_key = format!("MILESTONE_DELAYED:{}", ms.milestone.id);
            if seen_keys.insert(dedup_key.clone()) {
                items.push(ScheduleNotificationItem {
                    id: format!("snotif_{}", Uuid::new_v4()),
                    project_id: result.project_id.clone(),
                    schedule_version: result.schedule_version.clone(),
                    dedup_key,
                    severity: WarningSeverity::Warning,
                    title: format!("Milestone '{}' predicted late", ms.milestone.title),
                    message: format!(
                        "Linked activities are forecast to complete after the target milestone date ({}).",
                        ms.milestone.due_date.as_deref().unwrap_or("unspecified")
                    ),
                    is_read: false,
                    created_at: now.clone(),
                });
            }
        }
    }

    items
}
