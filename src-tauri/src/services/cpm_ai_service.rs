//! Privacy-aware AI research schedule generation & simulator-verified optimization insights.
//!
//! Strictly treats the Rust CPM engine & What-If simulator as the sole mathematical
//! authority: AI never invents critical paths or time savings, rejects invalid/cyclic
//! schemas, respects local-only/cloud-sharing privacy guards, and provides full
//! deterministic offline insights whenever AI is unavailable.

use std::collections::{HashMap, HashSet};

use serde::Deserialize;

use crate::database::Database;
use crate::domain::ai::{AiRagContext, GenerateRequestInput};
use crate::domain::cpm::*;
use crate::errors::AppError;
use crate::repositories::AiRepository;
use crate::services::cpm_engine::{calculate_schedule, CpmCalculationInput};
use crate::services::cpm_graph::{build_and_validate_graph, CpmDependencyInput, CpmTaskInput};
use crate::services::cpm_simulator::simulate_schedule_changes;
use crate::services::cpm_templates::list_research_templates;
use crate::services::AiProviderService;

pub struct CpmAiService;

#[derive(Debug, Deserialize)]
struct RawAiProposalPayload {
    project_title: Option<String>,
    #[serde(default)]
    phases: Vec<String>,
    #[serde(default)]
    activities: Vec<RawAiActivityPayload>,
    #[serde(default)]
    proposed_milestones: Vec<String>,
    #[serde(default)]
    assumptions: Vec<String>,
    #[serde(default)]
    missing_information: Vec<String>,
    #[serde(default)]
    parallel_opportunities: Vec<String>,
    #[serde(default)]
    risks: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct RawAiActivityPayload {
    code: String,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default = "default_phase")]
    phase: String,
    #[serde(default = "default_priority")]
    priority: String,
    duration_value: i64,
    #[serde(default = "default_unit")]
    duration_unit: String,
    #[serde(default)]
    predecessors: Vec<String>,
    #[serde(default = "default_dep_type")]
    dependency_type: String,
    #[serde(default)]
    lag_minutes: i64,
    #[serde(default)]
    is_milestone: bool,
    milestone_title: Option<String>,
}

fn default_phase() -> String {
    "experimentation".to_string()
}
fn default_priority() -> String {
    "medium".to_string()
}
fn default_unit() -> String {
    "days".to_string()
}
fn default_dep_type() -> String {
    "finish_to_start".to_string()
}

impl CpmAiService {
    /// Generates a structured, DAG-validated research schedule proposal using existing AI
    /// providers (when allowed and available) or a deterministic academic template fallback.
    pub async fn generate_cpm_schedule(
        ai_service: &AiProviderService,
        db: &Database,
        base_input: &CpmCalculationInput,
        request: &CpmAiScheduleRequest,
        linked_paper_titles: &[String],
    ) -> Result<CpmAiScheduleProposal, AppError> {
        let include_papers = request.include_linked_paper_titles.unwrap_or(false);
        let target_days_hint = request
            .target_days
            .map(|d| format!("Target project horizon: {} working days.", d))
            .unwrap_or_else(|| {
                "Target horizon not explicitly specified; propose realistic academic estimates."
                    .into()
            });

        // Enforce privacy guard before including paper titles in prompt context
        let mut safe_paper_line = String::new();
        let rag_guard = if include_papers && !linked_paper_titles.is_empty() {
            let allow_titles = {
                let conn = db.lock()?;
                let settings = AiRepository::get_ai_settings(&conn).unwrap_or_default();
                !settings.local_only_mode || settings.cloud_paper_sharing_enabled
            };
            if allow_titles {
                safe_paper_line = format!(
                    "\nLinked literature topics ({} papers): {}",
                    linked_paper_titles.len(),
                    linked_paper_titles
                        .iter()
                        .take(8)
                        .cloned()
                        .collect::<Vec<_>>()
                        .join("; ")
                );
            }
            Some(AiRagContext {
                query: request.user_prompt.clone(),
                scope: "library".to_string(),
                paper_id: None,
                passages: Vec::new(),
                warnings: Vec::new(),
                is_grounded: false,
            })
        } else {
            None
        };

        let system_instruction = r#"You are a senior operations research scheduler inside Infinity Researcher.
Return ONLY valid JSON matching this schema (no markdown fences needed, or a single ```json block):
{
  "project_title": "string",
  "phases": ["planning","literature_review","methodology","experimentation","writing","review"],
  "activities": [
    {
      "code": "A",
      "title": "Activity Name",
      "description": "Concrete research deliverable",
      "phase": "literature_review",
      "priority": "high",
      "duration_value": 5,
      "duration_unit": "days",
      "predecessors": [],
      "dependency_type": "finish_to_start",
      "lag_minutes": 0,
      "is_milestone": false,
      "milestone_title": null
    }
  ],
  "proposed_milestones": ["Milestone 1"],
  "assumptions": ["..."],
  "missing_information": ["..."],
  "parallel_opportunities": ["..."],
  "risks": ["..."]
}
Rules:
- Every predecessor code MUST reference an earlier activity code in activities.
- NEVER introduce circular dependencies.
- Durations must be non-negative integers.
- Identify parallel research streams explicitly."#;

        let prompt = format!(
            "Project: {}\nDomain: {}\n{}\nUser request: {}{}",
            base_input.project_title,
            base_input
                .domain_name
                .as_deref()
                .unwrap_or("General Research"),
            target_days_hint,
            request.user_prompt.trim(),
            safe_paper_line
        );

        let gen_input = GenerateRequestInput {
            prompt,
            system_instruction: Some(system_instruction.to_string()),
            paper_id: None,
            task_type: Some("project_planning".to_string()),
            audience_level: Some("researcher".to_string()),
            reading_mode: None,
            rag_scope: Some("none".to_string()),
            provider_override: None,
            model_override: None,
            ui_context: Some("cpm_intelligence".to_string()),
        };

        if let Ok(resp) = ai_service
            .generate(db, &gen_input, rag_guard.as_ref())
            .await
        {
            if let Ok(payload) = parse_and_validate_ai_proposal(&resp.text, base_input) {
                let preview = compute_proposal_preview(base_input, &payload.activities).ok();
                return Ok(CpmAiScheduleProposal {
                    project_title: payload.project_title,
                    phases: payload.phases,
                    activities: payload.activities,
                    proposed_milestones: payload.proposed_milestones,
                    assumptions: payload.assumptions,
                    missing_information: payload.missing_information,
                    parallel_opportunities: payload.parallel_opportunities,
                    risks: payload.risks,
                    used_ai: true,
                    provider_label: format!("{} ({})", resp.provider_id, resp.model_id),
                    preview_schedule: preview,
                });
            }
        }

        // Deterministic offline fallback when AI is unavailable, blocked by privacy settings, or malformed
        Ok(build_deterministic_schedule_fallback(base_input, request))
    }

    /// Produces simulator-verified critical path explanations, bottlenecks, recovery options,
    /// and weekly execution plans using real calculation outputs (plus optional AI narrative).
    pub async fn generate_insights(
        ai_service: &AiProviderService,
        db: &Database,
        base_input: &CpmCalculationInput,
        result: &CPMProjectResult,
    ) -> Result<CpmAiInsightsResult, AppError> {
        let day_mins = result.settings.working_minutes_per_day.max(1);
        let verified_optimizations = find_simulator_verified_optimizations(base_input, result);
        let deterministic = build_deterministic_insights(result, &verified_optimizations, day_mins);

        let bottleneck_codes = result
            .bottleneck_task_ids
            .iter()
            .map(|id| {
                result
                    .tasks
                    .iter()
                    .find(|t| &t.task_id == id)
                    .map(|t| t.activity_code.as_str())
                    .unwrap_or(id.as_str())
            })
            .collect::<Vec<_>>()
            .join(", ");
        // If user enabled a compatible AI provider and we have a valid schedule, enrich narrative
        let summary_context = format!(
            "Project: {}\nScheduled duration: {} working days ({} min)\nCritical tasks: {}/{}\nCritical paths ({} total): {}\nDeadline buffer: {:?} min\nBottleneck codes: {}\nSimulator-verified reductions: {}",
            result.project_title,
            result.project_duration_minutes as f64 / day_mins as f64,
            result.project_duration_minutes,
            result.critical_task_count,
            result.total_scheduled_tasks,
            result.total_critical_path_count,
            result.critical_paths.iter().take(3).map(|p| p.activity_codes.join(" -> ")).collect::<Vec<_>>().join(" | "),
            result.deadline_buffer_minutes,
            if bottleneck_codes.is_empty() { "None" } else { bottleneck_codes.as_str() },
            verified_optimizations.iter().map(|v| format!("{}: saves {}m", v.title, v.verified_time_saved_minutes)).collect::<Vec<_>>().join("; ")
        );

        let gen_input = GenerateRequestInput {
            prompt: format!(
                "Summarize these exact Rust CPM calculation results for the researcher without inventing any numbers:\n{}",
                summary_context
            ),
            system_instruction: Some(
                "Explain the critical path clearly in academic project-management language. Cite ONLY exact task names, floats, and simulator-verified savings provided in the prompt.".to_string(),
            ),
            paper_id: None,
            task_type: Some("quick_summary".to_string()),
            audience_level: Some("researcher".to_string()),
            reading_mode: None,
            rag_scope: Some("none".to_string()),
            provider_override: None,
            model_override: None,
            ui_context: Some("cpm_insights".to_string()),
        };

        if let Ok(resp) = ai_service.generate(db, &gen_input, None).await {
            let trimmed = resp.text.trim();
            if !trimmed.is_empty() {
                return Ok(CpmAiInsightsResult {
                    project_id: result.project_id.clone(),
                    used_ai: true,
                    provider_label: format!("{} ({})", resp.provider_id, resp.model_id),
                    summary: trimmed.to_string(),
                    bottleneck_analysis: deterministic.bottleneck_analysis,
                    weekly_plan: deterministic.weekly_plan,
                    verified_optimizations,
                    deterministic_fallback_note: None,
                });
            }
        }

        Ok(deterministic)
    }
}

/// Validates AI JSON strictly against schema invariants, duration bounds, and DAG acyclicity.
pub fn parse_and_validate_ai_proposal(
    raw_text: &str,
    base_input: &CpmCalculationInput,
) -> Result<CpmAiScheduleProposal, AppError> {
    let json_slice = extract_json_object(raw_text).ok_or_else(|| {
        AppError::Validation("AI response did not contain a structured JSON proposal.".into())
    })?;
    let payload: RawAiProposalPayload = serde_json::from_str(json_slice)
        .map_err(|e| AppError::Validation(format!("Malformed AI schedule JSON: {}", e)))?;

    if payload.activities.is_empty() || payload.activities.len() > 100 {
        return Err(AppError::Validation(
            "AI schedule proposal must contain between 1 and 100 activities.".into(),
        ));
    }

    let day_mins = base_input.settings.working_minutes_per_day.max(1);
    let mut seen_codes = HashSet::new();
    let mut validated = Vec::with_capacity(payload.activities.len());

    for a in &payload.activities {
        let code = a.code.trim().to_string();
        if code.is_empty() || !seen_codes.insert(code.to_ascii_uppercase()) {
            return Err(AppError::coded(
                "SCHEDULE_CONFLICT",
                format!(
                    "Invalid or duplicate activity code '{}' in AI proposal.",
                    code
                ),
                false,
            ));
        }
        if a.title.trim().is_empty() {
            return Err(AppError::Validation(
                "AI activity title cannot be empty.".into(),
            ));
        }
        if a.duration_value < 0 || a.duration_value > 10_000 {
            return Err(AppError::coded(
                "INVALID_DURATION",
                format!(
                    "AI activity '{}' has out-of-range duration {}.",
                    code, a.duration_value
                ),
                false,
            ));
        }
        let unit = a
            .duration_unit
            .parse::<DurationUnit>()
            .unwrap_or(DurationUnit::Days);
        let dtype = a
            .dependency_type
            .parse::<DependencyType>()
            .unwrap_or_default();

        validated.push(CpmAiProposedActivity {
            code,
            title: a.title.trim().to_string(),
            description: a.description.trim().to_string(),
            phase: normalize_phase(&a.phase),
            priority: normalize_priority(&a.priority),
            duration_value: if a.is_milestone { 0 } else { a.duration_value },
            duration_unit: unit,
            predecessors: a
                .predecessors
                .iter()
                .map(|s| s.trim().to_string())
                .collect(),
            dependency_type: dtype,
            lag_minutes: a.lag_minutes.clamp(-day_mins * 30, day_mins * 30),
            is_milestone: a.is_milestone,
            milestone_title: a.milestone_title.clone(),
        });
    }

    // Verify all predecessor codes exist and graph is acyclic via cpm_graph
    let code_set: HashSet<String> = validated.iter().map(|a| a.code.clone()).collect();
    let mut t_inputs = Vec::with_capacity(validated.len());
    let mut d_inputs = Vec::new();
    for (idx, a) in validated.iter().enumerate() {
        let mins = convert_to_minutes(a.duration_value, a.duration_unit, day_mins);
        t_inputs.push(CpmTaskInput {
            task_id: a.code.clone(),
            activity_code: a.code.clone(),
            title: a.title.clone(),
            description: Some(a.description.clone()),
            phase: a.phase.clone(),
            status: "todo".to_string(),
            priority: a.priority.clone(),
            milestone_id: None,
            milestone_title: a.milestone_title.clone(),
            parent_task_id: None,
            sort_order: idx as i64,
            planned_duration_minutes: Some(mins),
            remaining_duration_minutes: None,
            duration_unit: a.duration_unit,
            duration_mode: DurationMode::Working,
            include_in_cpm: true,
            is_milestone: a.is_milestone,
            constraint_type: TaskConstraintType::Asap,
            constraint_date: None,
            start_date: None,
            due_date: None,
            actual_start_at: None,
            completed_at: None,
            estimated_hours: None,
            actual_hours: None,
            schedule_notes: None,
            optimistic_duration_minutes: None,
            most_likely_duration_minutes: None,
            pessimistic_duration_minutes: None,
            linked_papers_count: 0,
            reviewed_papers_count: 0,
        });

        for pred in &a.predecessors {
            if !code_set.contains(pred) {
                return Err(AppError::coded(
                    "INVALID_DEPENDENCY",
                    format!(
                        "AI activity '{}' references missing predecessor '{}'.",
                        a.code, pred
                    ),
                    false,
                ));
            }
            d_inputs.push(CpmDependencyInput {
                id: format!("ai_dep_{}_{}", pred, a.code),
                task_id: a.code.clone(),
                depends_on_task_id: pred.clone(),
                dependency_type: a.dependency_type,
                lag_minutes: a.lag_minutes,
                description: None,
            });
        }
    }

    match build_and_validate_graph(&t_inputs, &d_inputs) {
        Ok(_) => {}
        Err(Err(app_err)) => return Err(app_err),
        Err(Ok(cycle)) => return Err(AppError::coded("CIRCULAR_DEPENDENCY", cycle.message, false)),
    }

    Ok(CpmAiScheduleProposal {
        project_title: payload
            .project_title
            .unwrap_or_else(|| base_input.project_title.clone()),
        phases: if payload.phases.is_empty() {
            vec![
                "planning".into(),
                "literature_review".into(),
                "methodology".into(),
                "experimentation".into(),
                "writing".into(),
                "review".into(),
            ]
        } else {
            payload.phases
        },
        activities: validated,
        proposed_milestones: payload.proposed_milestones,
        assumptions: payload.assumptions,
        missing_information: payload.missing_information,
        parallel_opportunities: payload.parallel_opportunities,
        risks: payload.risks,
        used_ai: true,
        provider_label: "Validated AI Proposal".to_string(),
        preview_schedule: None,
    })
}

fn compute_proposal_preview(
    base: &CpmCalculationInput,
    activities: &[CpmAiProposedActivity],
) -> Result<CPMProjectResult, AppError> {
    let day_mins = base.settings.working_minutes_per_day.max(1);
    let mut sim = base.clone();
    sim.tasks.clear();
    sim.dependencies.clear();

    for (idx, a) in activities.iter().enumerate() {
        let mins = convert_to_minutes(a.duration_value, a.duration_unit, day_mins);
        sim.tasks.push(CpmTaskInput {
            task_id: a.code.clone(),
            activity_code: a.code.clone(),
            title: a.title.clone(),
            description: Some(a.description.clone()),
            phase: a.phase.clone(),
            status: "todo".into(),
            priority: a.priority.clone(),
            milestone_id: None,
            milestone_title: a.milestone_title.clone(),
            parent_task_id: None,
            sort_order: idx as i64,
            planned_duration_minutes: Some(mins),
            remaining_duration_minutes: None,
            duration_unit: a.duration_unit,
            duration_mode: DurationMode::Working,
            include_in_cpm: true,
            is_milestone: a.is_milestone,
            constraint_type: TaskConstraintType::Asap,
            constraint_date: None,
            start_date: None,
            due_date: None,
            actual_start_at: None,
            completed_at: None,
            estimated_hours: None,
            actual_hours: None,
            schedule_notes: None,
            optimistic_duration_minutes: None,
            most_likely_duration_minutes: None,
            pessimistic_duration_minutes: None,
            linked_papers_count: 0,
            reviewed_papers_count: 0,
        });
        for pred in &a.predecessors {
            sim.dependencies.push(CpmDependencyInput {
                id: format!("preview_{}_{}", pred, a.code),
                task_id: a.code.clone(),
                depends_on_task_id: pred.clone(),
                dependency_type: a.dependency_type,
                lag_minutes: a.lag_minutes,
                description: None,
            });
        }
    }

    calculate_schedule(&sim)
}

fn find_simulator_verified_optimizations(
    base_input: &CpmCalculationInput,
    result: &CPMProjectResult,
) -> Vec<CpmAiOptimizationSuggestion> {
    let day_mins = result.settings.working_minutes_per_day.max(1);
    let mut suggestions = Vec::new();
    let crit_tasks: Vec<&CPMTaskResult> = result
        .tasks
        .iter()
        .filter(|t| {
            t.is_critical && !t.is_completed && !t.is_milestone && t.effective_duration_minutes > 60
        })
        .collect();

    for t in crit_tasks.into_iter().take(6) {
        // Test reducing by 25% (at least 1 working hour, up to 2 working days) through the authoritative simulator
        let reduction = (t.effective_duration_minutes / 4).clamp(60, day_mins * 2);
        let new_dur = (t.effective_duration_minutes - reduction).max(0);
        if new_dur == t.effective_duration_minutes {
            continue;
        }
        let req = SimulationRequest {
            project_id: result.project_id.clone(),
            base_schedule_version: Some(result.schedule_version.clone()),
            changes: vec![SimulationChange::SetTaskDuration {
                task_id: t.task_id.clone(),
                duration_minutes: new_dur,
                duration_unit: Some(t.duration_unit),
            }],
        };

        if let Ok(diff) = simulate_schedule_changes(base_input, result, &req) {
            if diff.duration_delta_minutes < 0 {
                let saved = -diff.duration_delta_minutes;
                let note = if result.total_critical_path_count > 1 && saved < reduction {
                    format!(
                        " Reducing '{}' by {:.1}d compresses total project duration by {:.1}d (capped by a parallel critical path).",
                        t.title,
                        reduction as f64 / day_mins as f64,
                        saved as f64 / day_mins as f64
                    )
                } else {
                    format!(
                        " '{}' ({}) is critical. Compressing its duration from {:.1}d to {:.1}d shortens the predicted project duration by {:.1} working days.",
                        t.title,
                        t.activity_code,
                        t.effective_duration_minutes as f64 / day_mins as f64,
                        new_dur as f64 / day_mins as f64,
                        saved as f64 / day_mins as f64
                    )
                };

                suggestions.push(CpmAiOptimizationSuggestion {
                    title: format!(
                        "Compress [{}] {} (-{:.1}d)",
                        t.activity_code,
                        t.title,
                        saved as f64 / day_mins as f64
                    ),
                    target_task_id: Some(t.task_id.clone()),
                    target_activity_code: Some(t.activity_code.clone()),
                    explanation: note.trim().to_string(),
                    verified_time_saved_minutes: saved,
                    new_project_duration_minutes: diff.simulated_duration_minutes,
                    simulator_verified: true,
                });
            }
        }
    }

    suggestions.sort_by(|a, b| {
        b.verified_time_saved_minutes
            .cmp(&a.verified_time_saved_minutes)
    });
    suggestions
}

fn build_deterministic_insights(
    result: &CPMProjectResult,
    verified_opts: &[CpmAiOptimizationSuggestion],
    day_mins: i64,
) -> CpmAiInsightsResult {
    let total_days = result.project_duration_minutes as f64 / day_mins as f64;
    let task_by_id: HashMap<&str, &CPMTaskResult> = result
        .tasks
        .iter()
        .map(|t| (t.task_id.as_str(), t))
        .collect();

    let summary = if result.tasks.is_empty() {
        "Add activities with durations and dependencies to unlock CPM critical-path insights."
            .to_string()
    } else {
        let primary_path = result
            .critical_paths
            .first()
            .map(|p| p.activity_codes.join(" -> "))
            .unwrap_or_else(|| "None".into());
        format!(
            "Scheduled duration is {:.1} working days across {} active tasks ({} critical, {} parallel critical paths). Primary critical chain: {}.{}",
            total_days,
            result.total_scheduled_tasks,
            result.critical_task_count,
            result.total_critical_path_count,
            primary_path,
            result
                .deadline_buffer_minutes
                .map(|b| if b < 0 {
                    format!(" Warning: submission deadline is exceeded by {:.1} working days.", (-b) as f64 / day_mins as f64)
                } else {
                    format!(" Deadline buffer: {:.1} working days.", b as f64 / day_mins as f64)
                })
                .unwrap_or_default()
        )
    };

    let mut bottlenecks = Vec::new();
    for bid in &result.bottleneck_task_ids {
        if let Some(t) = task_by_id.get(bid.as_str()) {
            bottlenecks.push(format!(
                "[{}] {} feeds {} successors with {} total float ({:.1}d).",
                t.activity_code,
                t.title,
                t.successor_ids.len(),
                if t.is_critical { "zero" } else { "low" },
                t.total_float as f64 / day_mins as f64
            ));
        }
    }
    if result.total_critical_path_count > 1 {
        let shared_codes: Vec<&str> = result
            .shared_critical_task_ids
            .iter()
            .filter_map(|id| {
                task_by_id
                    .get(id.as_str())
                    .map(|t| t.activity_code.as_str())
            })
            .collect();
        if !shared_codes.is_empty() {
            bottlenecks.push(format!(
                "Shared choke-point activities on multiple critical paths: {}. Reducing an unshared critical task alone will not shorten the project until parallel critical paths are also shortened.",
                shared_codes.join(", ")
            ));
        }
    }

    // Group activities into weekly execution buckets by earliest start working offset
    let week_mins = (day_mins * 5).max(1);
    let max_week = (result.project_duration_minutes / week_mins).max(0);
    let mut weekly_plan = Vec::new();
    for w in 0..=max_week.min(11) {
        let w_start = w * week_mins;
        let w_end = (w + 1) * week_mins;
        let active: Vec<String> = result
            .tasks
            .iter()
            .filter(|t| !t.is_completed && t.earliest_start < w_end && t.earliest_finish > w_start)
            .map(|t| format!("[{}] {}", t.activity_code, t.title))
            .collect();
        if !active.is_empty() {
            weekly_plan.push(format!("Week {}: {}", w + 1, active.join(", ")));
        }
    }

    CpmAiInsightsResult {
        project_id: result.project_id.clone(),
        used_ai: false,
        provider_label: "Deterministic Offline CPM Analyzer".to_string(),
        summary,
        bottleneck_analysis: bottlenecks,
        weekly_plan,
        verified_optimizations: verified_opts.to_vec(),
        deterministic_fallback_note: Some(
            "Generated strictly from Rust CPM math and What-If simulator verification (no cloud/LLM required).".into(),
        ),
    }
}

fn build_deterministic_schedule_fallback(
    base_input: &CpmCalculationInput,
    request: &CpmAiScheduleRequest,
) -> CpmAiScheduleProposal {
    let lower = request.user_prompt.to_ascii_lowercase();
    let templates = list_research_templates();
    let chosen = if lower.contains("deep learning") || lower.contains("neural") {
        templates.iter().find(|t| t.id == "deep_learning_research")
    } else if lower.contains("machine learning") || lower.contains("model") {
        templates
            .iter()
            .find(|t| t.id == "machine_learning_research")
    } else if lower.contains("systematic") || lower.contains("survey") {
        templates
            .iter()
            .find(|t| t.id == "systematic_literature_review")
    } else if lower.contains("dissertation") || lower.contains("master") {
        templates.iter().find(|t| t.id == "postgrad_dissertation")
    } else if lower.contains("phd") || lower.contains("doctoral") {
        templates.iter().find(|t| t.id == "phd_research")
    } else {
        templates.first()
    };

    let day_mins = base_input.settings.working_minutes_per_day.max(1);
    let tpl = chosen.unwrap_or(&templates[0]);
    let already_collected =
        lower.contains("already collected") || lower.contains("dataset is ready");

    let mut activities: Vec<CpmAiProposedActivity> = tpl
        .activities
        .iter()
        .map(|a| {
            let mut dur_days =
                (a.estimated_duration_minutes / day_mins).max(if a.is_milestone { 0 } else { 1 });
            let mut desc = a.description.clone();
            if already_collected && a.title.to_ascii_lowercase().contains("dataset collection") {
                dur_days = 1;
                desc =
                    "Dataset already collected; quick integrity & schema verification only.".into();
            }
            CpmAiProposedActivity {
                code: a.code.clone(),
                title: a.title.clone(),
                description: desc,
                phase: a.phase.clone(),
                priority: a.priority.clone(),
                duration_value: if a.is_milestone { 0 } else { dur_days },
                duration_unit: DurationUnit::Days,
                predecessors: a.predecessors.clone(),
                dependency_type: a.dependency_type,
                lag_minutes: a.lag_minutes,
                is_milestone: a.is_milestone,
                milestone_title: None,
            }
        })
        .collect();

    // Proportional scaling if user supplied explicit target_days
    if let Some(target_days) = request.target_days {
        if target_days > 0 {
            if let Ok(base_preview) = compute_proposal_preview(base_input, &activities) {
                let current_days =
                    (base_preview.project_duration_minutes as f64 / day_mins as f64).max(1.0);
                let ratio = target_days as f64 / current_days;
                if (ratio - 1.0).abs() > 0.15 {
                    for a in &mut activities {
                        if !a.is_milestone {
                            a.duration_value =
                                ((a.duration_value as f64 * ratio).round() as i64).max(1);
                        }
                    }
                }
            }
        }
    }

    let preview = compute_proposal_preview(base_input, &activities).ok();
    CpmAiScheduleProposal {
        project_title: base_input.project_title.clone(),
        phases: vec![
            "planning".into(),
            "literature_review".into(),
            "methodology".into(),
            "experimentation".into(),
            "writing".into(),
            "review".into(),
        ],
        activities,
        proposed_milestones: vec!["Methodology Sign-off".into(), "Experiment Freeze".into(), "Manuscript Submission".into()],
        assumptions: vec![
            tpl.disclaimer.clone(),
            if already_collected {
                "Dataset collection compressed to verification step because user indicated dataset is ready.".into()
            } else {
                "Durations scaled to requested horizon using offline deterministic research workflow.".into()
            },
        ],
        missing_information: vec![
            "Verify institution-specific holidays or lab compute downtime windows.".into(),
            "Confirm whether any IRB / ethics review requires parallel lead time.".into(),
        ],
        parallel_opportunities: vec![
            "Dataset acquisition and preprocessing can execute in parallel with initial literature review and methodology design.".into(),
        ],
        risks: vec![
            "Model training or hyperparameter sweeps frequently expand beyond deterministic estimates; configure PERT O/M/P bounds.".into(),
        ],
        used_ai: false,
        provider_label: format!("Offline Research Blueprint ({})", tpl.name),
        preview_schedule: preview,
    }
}

fn extract_json_object(raw: &str) -> Option<&str> {
    let start = raw.find('{')?;
    let end = raw.rfind('}')?;
    if end >= start {
        Some(&raw[start..=end])
    } else {
        None
    }
}

fn convert_to_minutes(val: i64, unit: DurationUnit, day_mins: i64) -> i64 {
    match unit {
        DurationUnit::Minutes => val,
        DurationUnit::Hours => val.saturating_mul(60),
        DurationUnit::Days => val.saturating_mul(day_mins),
        DurationUnit::Weeks => val.saturating_mul(day_mins * 5),
    }
}

fn normalize_phase(s: &str) -> String {
    let l = s.trim().to_ascii_lowercase();
    match l.as_str() {
        "planning" | "literature_review" | "methodology" | "experimentation" | "writing"
        | "review" => l,
        _ if l.contains("lit") || l.contains("survey") => "literature_review".into(),
        _ if l.contains("method") || l.contains("design") || l.contains("ethic") => {
            "methodology".into()
        }
        _ if l.contains("writ") || l.contains("manuscript") || l.contains("draft") => {
            "writing".into()
        }
        _ if l.contains("rev") || l.contains("submi") || l.contains("proof") => "review".into(),
        _ if l.contains("plan") || l.contains("topic") => "planning".into(),
        _ => "experimentation".into(),
    }
}

fn normalize_priority(s: &str) -> String {
    match s.trim().to_ascii_lowercase().as_str() {
        "low" | "medium" | "high" | "critical" => s.trim().to_ascii_lowercase(),
        _ => "medium".into(),
    }
}
