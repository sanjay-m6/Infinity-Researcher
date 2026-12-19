import { invoke } from "@tauri-apps/api/core";
import { isTauriEnvironment, normalizeCommandError } from "../tauri-bridge";

async function invokeCommand<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    throw normalizeCommandError(err);
  }
}

export type ScreeningStatus = "undecided" | "include" | "maybe" | "exclude";
export type EvidenceType = "exact_quote" | "paraphrase" | "ai_interpretation";
export type ExperimentStatus = "planned" | "running" | "completed" | "discarded";
export type SubmissionStatus =
  | "drafting"
  | "submitted"
  | "under_review"
  | "revision_requested"
  | "accepted"
  | "rejected"
  | "published";

export type ScopedTableKind =
  | "matrix_workspace"
  | "writing_session"
  | "citation_audit"
  | "integrity_report"
  | "readability_report"
  | "copilot_session"
  | "publish_analysis";

export interface ProjectResearchProfile {
  project_id: string;
  academic_level: string | null;
  experience_level: string | null;
  programming_language: string | null;
  available_duration_days: number | null;
  available_hardware: string | null;
  dataset_availability: string | null;
  publication_goal: string | null;
  budget_tier: string | null;
  intended_output: string | null;
  updated_at: string;
}

export interface UpsertResearchProfileInput {
  project_id: string;
  academic_level?: string | null;
  experience_level?: string | null;
  programming_language?: string | null;
  available_duration_days?: number | null;
  available_hardware?: string | null;
  dataset_availability?: string | null;
  publication_goal?: string | null;
  budget_tier?: string | null;
  intended_output?: string | null;
}

export interface TopicSupportingSource {
  title: string;
  doi?: string | null;
  year?: number | null;
  venue?: string | null;
  url?: string | null;
  source?: string | null;
}

export interface TopicCandidate {
  id: string;
  project_id: string | null;
  session_key: string;
  title: string;
  research_question: string;
  problem_statement: string;
  proposed_solution: string;
  gap_note: string;
  difficulty: string;
  estimated_days: number | null;
  required_data: string;
  hardware_needs: string;
  limitations: string;
  supporting_sources: TopicSupportingSource[];
  status: "suggested" | "shortlisted" | "selected" | "dismissed";
  created_at: string;
}

export interface RecommendTopicsInput {
  session_key?: string | null;
  project_id?: string | null;
  domain?: string | null;
  keywords: string;
  purpose?: string | null;
  experience_level?: string | null;
  available_data?: string | null;
  available_hardware?: string | null;
  duration_days?: number | null;
  intended_output?: string | null;
  fetched_sources?: TopicSupportingSource[];
  result_count?: number;
  interests?: string[];
}

export interface RecommendTopicsResponse {
  mode: "ai_grounded" | "ai_ungrounded_warning" | "offline_fallback" | string;
  message: string;
  suggested_keywords: string[];
  verified_source_count: number;
  candidates: TopicCandidate[];
}

export interface SaveTopicCandidateInput {
  id?: string | null;
  project_id?: string | null;
  session_key?: string | null;
  title: string;
  research_question?: string | null;
  problem_statement?: string | null;
  proposed_solution?: string | null;
  gap_note?: string | null;
  difficulty?: string | null;
  estimated_days?: number | null;
  required_data?: string | null;
  hardware_needs?: string | null;
  limitations?: string | null;
  supporting_sources?: TopicSupportingSource[];
  status?: "suggested" | "shortlisted" | "selected" | "dismissed";
}

export interface ProjectEvidenceRecord {
  id: string;
  project_id: string;
  paper_id: string;
  paper_title: string | null;
  evidence_type: EvidenceType;
  page_number: number | null;
  section_label: string | null;
  quoted_text: string;
  interpretation: string | null;
  tags: string[];
  source_version: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateEvidenceInput {
  project_id: string;
  paper_id: string;
  evidence_type?: EvidenceType;
  page_number?: number | null;
  section_label?: string | null;
  quoted_text: string;
  interpretation?: string | null;
  tags?: string[];
  source_version?: string | null;
}

export interface UpdateEvidenceInput {
  id: string;
  evidence_type?: EvidenceType;
  page_number?: number | null;
  section_label?: string | null;
  quoted_text: string;
  interpretation?: string | null;
  tags?: string[];
  source_version?: string | null;
}

export interface ProjectExperimentRecord {
  id: string;
  project_id: string;
  task_id: string | null;
  title: string;
  protocol_summary: string;
  dataset_name: string | null;
  parameters_json: string;
  metrics_json: string;
  notes: string | null;
  status: ExperimentStatus;
  created_at: string;
  updated_at: string;
}

export interface UpsertExperimentInput {
  id?: string | null;
  project_id: string;
  task_id?: string | null;
  title: string;
  protocol_summary?: string | null;
  dataset_name?: string | null;
  parameters_json?: string | null;
  metrics_json?: string | null;
  notes?: string | null;
  status?: ExperimentStatus;
}

export interface ProjectSubmission {
  id: string;
  project_id: string;
  venue_id: string | null;
  venue_name: string;
  reference_code: string | null;
  submitted_at: string | null;
  status: SubmissionStatus;
  decision_evidence: string | null;
  manuscript_version: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateSubmissionInput {
  project_id: string;
  venue_id?: string | null;
  venue_name: string;
  reference_code?: string | null;
  submitted_at?: string | null;
  status?: SubmissionStatus;
  decision_evidence?: string | null;
  manuscript_version?: string | null;
  notes?: string | null;
}

export interface UpdateSubmissionInput {
  id: string;
  venue_id?: string | null;
  venue_name: string;
  reference_code?: string | null;
  submitted_at?: string | null;
  status: SubmissionStatus;
  decision_evidence?: string | null;
  manuscript_version?: string | null;
  notes?: string | null;
}

export interface ProjectBundleManifest {
  bundle_version: string;
  exported_at: string;
  project_id: string;
  project_title: string;
  files: string[];
  counts: {
    tasks: number;
    milestones: number;
    linked_papers: number;
    evidence_records: number;
    experiments: number;
    submissions: number;
    activity_events: number;
    has_cpm_schedule: boolean;
  };
}

export interface ProjectBundleExportResult {
  output_path: string;
  bytes_written: number;
  manifest: ProjectBundleManifest;
}

export async function getProjectResearchProfile(
  projectId: string
): Promise<ProjectResearchProfile | null> {
  if (!isTauriEnvironment()) return null;
  return invokeCommand<ProjectResearchProfile | null>("get_project_research_profile", {
    projectId,
  });
}

export async function upsertProjectResearchProfile(
  input: UpsertResearchProfileInput
): Promise<ProjectResearchProfile> {
  if (!isTauriEnvironment()) {
    return {
      project_id: input.project_id,
      academic_level: input.academic_level ?? null,
      experience_level: input.experience_level ?? null,
      programming_language: input.programming_language ?? null,
      available_duration_days: input.available_duration_days ?? null,
      available_hardware: input.available_hardware ?? null,
      dataset_availability: input.dataset_availability ?? null,
      publication_goal: input.publication_goal ?? null,
      budget_tier: input.budget_tier ?? null,
      intended_output: input.intended_output ?? null,
      updated_at: new Date().toISOString(),
    };
  }
  return invokeCommand<ProjectResearchProfile>("upsert_project_research_profile", {
    input,
  });
}

export async function updateProjectPaperScreening(
  projectId: string,
  paperId: string,
  screeningStatus: ScreeningStatus
): Promise<void> {
  if (!isTauriEnvironment()) return;
  return invokeCommand<void>("update_project_paper_screening", {
    projectId,
    paperId,
    screeningStatus,
  });
}

export async function recommendResearchTitles(
  input: RecommendTopicsInput
): Promise<RecommendTopicsResponse> {
  if (!isTauriEnvironment()) {
    return {
      mode: "offline_fallback",
      message:
        "Open the desktop app for native Rust recommendations. Manual entry remains available.",
      suggested_keywords: input.keywords
        .split(/[,\n;]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 6),
      verified_source_count: input.fetched_sources?.length ?? 0,
      candidates: [],
    };
  }
  return invokeCommand<RecommendTopicsResponse>("recommend_research_titles", { input });
}

export async function listTopicCandidates(
  projectId?: string | null,
  sessionKey?: string | null
): Promise<TopicCandidate[]> {
  if (!isTauriEnvironment()) return [];
  return invokeCommand<TopicCandidate[]>("list_topic_candidates", {
    projectId: projectId ?? null,
    sessionKey: sessionKey ?? null,
  });
}

export async function saveTopicCandidate(
  input: SaveTopicCandidateInput
): Promise<TopicCandidate> {
  if (!isTauriEnvironment()) {
    return {
      id: input.id ?? `topic_${Date.now()}`,
      project_id: input.project_id ?? null,
      session_key: input.session_key ?? "wizard",
      title: input.title,
      research_question: input.research_question ?? "",
      problem_statement: input.problem_statement ?? "",
      proposed_solution: input.proposed_solution ?? "",
      gap_note: input.gap_note ?? "",
      difficulty: input.difficulty ?? "Intermediate",
      estimated_days: input.estimated_days ?? null,
      required_data: input.required_data ?? "",
      hardware_needs: input.hardware_needs ?? "",
      limitations: input.limitations ?? "",
      supporting_sources: input.supporting_sources ?? [],
      status: input.status ?? "suggested",
      created_at: new Date().toISOString(),
    };
  }
  return invokeCommand<TopicCandidate>("save_topic_candidate", { input });
}

export async function deleteTopicCandidate(id: string): Promise<void> {
  if (!isTauriEnvironment()) return;
  return invokeCommand<void>("delete_topic_candidate", { id });
}

export async function listProjectEvidence(
  projectId: string
): Promise<ProjectEvidenceRecord[]> {
  if (!isTauriEnvironment()) return [];
  return invokeCommand<ProjectEvidenceRecord[]>("list_project_evidence", { projectId });
}

export async function createProjectEvidence(
  input: CreateEvidenceInput
): Promise<ProjectEvidenceRecord> {
  if (!isTauriEnvironment()) {
    return {
      id: `ev_${Date.now()}`,
      project_id: input.project_id,
      paper_id: input.paper_id,
      paper_title: null,
      evidence_type: input.evidence_type ?? "exact_quote",
      page_number: input.page_number ?? null,
      section_label: input.section_label ?? null,
      quoted_text: input.quoted_text,
      interpretation: input.interpretation ?? null,
      tags: input.tags ?? [],
      source_version: input.source_version ?? null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }
  return invokeCommand<ProjectEvidenceRecord>("create_project_evidence", { input });
}

export async function updateProjectEvidence(
  input: UpdateEvidenceInput
): Promise<void> {
  if (!isTauriEnvironment()) return;
  return invokeCommand<void>("update_project_evidence", { input });
}

export async function deleteProjectEvidence(id: string): Promise<void> {
  if (!isTauriEnvironment()) return;
  return invokeCommand<void>("delete_project_evidence", { id });
}

export async function listProjectExperiments(
  projectId: string
): Promise<ProjectExperimentRecord[]> {
  if (!isTauriEnvironment()) return [];
  return invokeCommand<ProjectExperimentRecord[]>("list_project_experiments", {
    projectId,
  });
}

export async function upsertProjectExperiment(
  input: UpsertExperimentInput
): Promise<ProjectExperimentRecord> {
  if (!isTauriEnvironment()) {
    return {
      id: input.id ?? `exp_${Date.now()}`,
      project_id: input.project_id,
      task_id: input.task_id ?? null,
      title: input.title,
      protocol_summary: input.protocol_summary ?? "",
      dataset_name: input.dataset_name ?? null,
      parameters_json: input.parameters_json ?? "{}",
      metrics_json: input.metrics_json ?? "{}",
      notes: input.notes ?? null,
      status: input.status ?? "planned",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }
  return invokeCommand<ProjectExperimentRecord>("upsert_project_experiment", { input });
}

export async function deleteProjectExperiment(id: string): Promise<void> {
  if (!isTauriEnvironment()) return;
  return invokeCommand<void>("delete_project_experiment", { id });
}

export async function listProjectSubmissions(
  projectId: string
): Promise<ProjectSubmission[]> {
  if (!isTauriEnvironment()) return [];
  return invokeCommand<ProjectSubmission[]>("list_project_submissions", { projectId });
}

export async function createProjectSubmission(
  input: CreateSubmissionInput
): Promise<ProjectSubmission> {
  if (!isTauriEnvironment()) {
    return {
      id: `sub_${Date.now()}`,
      project_id: input.project_id,
      venue_id: input.venue_id ?? null,
      venue_name: input.venue_name,
      reference_code: input.reference_code ?? null,
      submitted_at: input.submitted_at ?? null,
      status: input.status ?? "drafting",
      decision_evidence: input.decision_evidence ?? null,
      manuscript_version: input.manuscript_version ?? null,
      notes: input.notes ?? null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }
  return invokeCommand<ProjectSubmission>("create_project_submission", { input });
}

export async function updateProjectSubmission(
  input: UpdateSubmissionInput
): Promise<ProjectSubmission> {
  if (!isTauriEnvironment()) {
    return {
      id: input.id,
      project_id: "",
      venue_id: input.venue_id ?? null,
      venue_name: input.venue_name,
      reference_code: input.reference_code ?? null,
      submitted_at: input.submitted_at ?? null,
      status: input.status,
      decision_evidence: input.decision_evidence ?? null,
      manuscript_version: input.manuscript_version ?? null,
      notes: input.notes ?? null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }
  return invokeCommand<ProjectSubmission>("update_project_submission", { input });
}

export async function deleteProjectSubmission(id: string): Promise<void> {
  if (!isTauriEnvironment()) return;
  return invokeCommand<void>("delete_project_submission", { id });
}

export async function bindRecordToProject(
  tableKind: ScopedTableKind,
  recordId: string,
  projectId: string | null
): Promise<void> {
  if (!isTauriEnvironment()) return;
  return invokeCommand<void>("bind_record_to_project", {
    tableKind,
    recordId,
    projectId,
  });
}

export async function listScopedRecordIds(
  tableKind: ScopedTableKind,
  projectId: string | null
): Promise<string[]> {
  if (!isTauriEnvironment()) return [];
  return invokeCommand<string[]>("list_scoped_record_ids", {
    tableKind,
    projectId,
  });
}

export async function exportProjectBundle(
  projectId: string,
  outputPath: string
): Promise<ProjectBundleExportResult> {
  if (!isTauriEnvironment()) {
    throw new Error("Project ZIP bundle export requires the desktop Tauri runtime.");
  }
  return invokeCommand<ProjectBundleExportResult>("export_project_bundle", {
    projectId,
    outputPath,
  });
}
