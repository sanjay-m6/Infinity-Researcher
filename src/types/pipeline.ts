export type AspectRatio =
  | "1:1"
  | "1:4"
  | "2:3"
  | "3:2"
  | "3:4"
  | "4:1"
  | "4:3"
  | "4:5"
  | "5:4"
  | "9:16"
  | "16:9"
  | "21:9";

export type PlotType = "plot" | "diagram";
export type DataSource = "idea.md" | "experimental_log.md" | "both";
export type WebSearchProvider = "auto" | "tavily" | "serper" | "duck_duck_go";

export interface ExternalToolStatus {
  available: boolean;
  executable: string | null;
  version: string | null;
  details: string;
}

export interface EnvironmentHealth {
  pdflatex: ExternalToolStatus;
  bibtex: ExternalToolStatus;
  tectonic: ExternalToolStatus;
  python: ExternalToolStatus;
  matplotlib: ExternalToolStatus;
  numpy: ExternalToolStatus;
  pdfium: ExternalToolStatus;
  pdftoppm: ExternalToolStatus;
  gemini_configured: boolean;
  vertex_configured: boolean;
  openai_configured: boolean;
  semantic_scholar_configured: boolean;
  tavily_configured: boolean;
  serper_configured: boolean;
  smtp_configured: boolean;
  ready_for_full_compile: boolean;
}

export interface TexInstallProgress {
  stage: string;
  downloaded_bytes: number;
  total_bytes: number | null;
  percent: number;
  message: string;
}

export interface MaskedOrchestratorSettings {
  has_gemini_api_key: boolean;
  has_vertex_ai_config: boolean;
  has_openai_api_key: boolean;
  has_semantic_scholar_api_key: boolean;
  has_tavily_api_key: boolean;
  has_serper_api_key: boolean;
  has_smtp_password: boolean;
  vertex_ai_project: string | null;
  vertex_ai_location: string | null;
  openai_base_url: string | null;
  web_search_provider: WebSearchProvider;
  smtp_host: string | null;
  smtp_port: number;
  smtp_username: string | null;
  smtp_from_email: string | null;
  python_executable: string | null;
  pdflatex_executable: string | null;
  bibtex_executable: string | null;
  pdftoppm_executable: string | null;
}

export interface SaveOrchestratorSettingsRequest {
  gemini_api_key?: string;
  vertex_ai_project?: string;
  vertex_ai_location?: string;
  vertex_ai_access_token?: string;
  openai_api_key?: string;
  openai_base_url?: string;
  semantic_scholar_api_key?: string;
  tavily_api_key?: string;
  serper_api_key?: string;
  web_search_provider?: WebSearchProvider;
  smtp_host?: string;
  smtp_port?: number;
  smtp_username?: string;
  smtp_password?: string;
  smtp_from_email?: string;
  python_executable?: string;
  pdflatex_executable?: string;
  bibtex_executable?: string;
  pdftoppm_executable?: string;
}

export interface PlotPlanItem {
  figure_id: string;
  title: string;
  plot_type: PlotType;
  data_source: DataSource;
  objective: string;
  aspect_ratio: AspectRatio;
}

export interface IntroductionStrategy {
  hook_hypothesis: string;
  problem_gap_hypothesis: string;
  search_directions: string[];
  citation_candidates?: string[];
}

export interface RelatedWorkSubsection {
  subsection_title: string;
  methodology_cluster: string;
  sota_investigation_mission: string;
  limitation_hypothesis: string;
  limitation_search_queries: string[];
  bridge_to_our_method: string;
  citation_candidates?: string[];
}

export interface RelatedWorkStrategy {
  overview: string;
  subsections: RelatedWorkSubsection[];
}

export interface IntroRelatedWorkPlan {
  introduction_strategy: IntroductionStrategy;
  related_work_strategy: RelatedWorkStrategy;
}

export interface SubsectionPlan {
  subsection_title: string;
  content_bullets: string[];
  citation_hints?: string[];
  citation_candidates?: string[];
}

export interface SectionPlanItem {
  section_title: string;
  subsections: SubsectionPlan[];
}

export interface Outline {
  plotting_plan: PlotPlanItem[];
  intro_related_work_plan: IntroRelatedWorkPlan;
  section_plan: SectionPlanItem[];
}

export interface CitationMapEntry {
  citation_key: string;
  title: string;
  authors: string[];
  venue: string;
  year: number;
  abstract_text: string;
  citation_count: number;
  found_in_section: string;
}

export interface CriticHistoryEntry {
  round: number;
  suggestions: string;
  revised_description: string;
}

export interface PlottingResult {
  figure_id: string;
  title: string;
  task_name: string;
  description: string;
  caption: string;
  aspect_ratio: AspectRatio;
  critic_history: CriticHistoryEntry[];
  image_path: string | null;
}

export interface FigureInfo {
  name: string;
  caption: string;
}

export interface UploadedFigureInput {
  filename: string;
  caption: string;
  source_path?: string | null;
  base64_data?: string | null;
}

export interface AgentReviewResult {
  Summary: string;
  Strengths: string[];
  Weaknesses: string[];
  Originality: number;
  Quality: number;
  Clarity: number;
  Significance: number;
  Questions: string[];
  Limitations: string[];
  "Ethical Concerns": boolean;
  Soundness: number;
  Presentation: number;
  Contribution: number;
  Overall: number;
  Confidence: number;
  Decision: string;
}

export interface ReviewScores {
  Originality: number;
  Quality: number;
  Clarity: number;
  Significance: number;
  Soundness: number;
  Presentation: number;
  Contribution: number;
  Overall: number;
  Confidence: number;
}

export type RefinementOutcome =
  | "ACCEPTED_SCORE_INCREASE"
  | "REJECTED_SCORE_DECREASE"
  | "REJECTED_DEGRADATION"
  | "ACCEPTED_NEUTRAL_IMPROVEMENT";

export interface AgentPlan {
  addressed_weaknesses: string[];
  integrated_answers: string[];
  actions_taken: string[];
  [key: string]: unknown;
}

export interface ContentWorklogEntry {
  round: number;
  agent_plan: AgentPlan;
  scores_before: ReviewScores;
  scores_after: ReviewScores;
  deltas: Record<string, number>;
  total_gain: number;
  total_drop: number;
  outcome: RefinementOutcome;
  pdf_path: string | null;
  tex_path: string | null;
  grid_images: string[];
}

export interface FormattingIssue {
  detected_issue: string;
  suggested_fix: string;
}

export interface FormattingOtherIssue {
  page: string;
  element: string;
  detected_issue: string;
  suggested_fix: string;
}

export interface FormattingReview {
  figure_and_tables: Record<string, FormattingIssue>;
  other_issues: FormattingOtherIssue[];
}

export type FormatOutcome = "ACCEPTED_COMPILE_SUCCESS" | "REJECTED_COMPILE_FAILURE";

export interface FormatWorklogEntry {
  round: number;
  review: FormattingReview;
  latex_candidate_path: string;
  pdf_candidate_path: string | null;
  grid_images: string[];
  outcome: FormatOutcome;
  compile_error: string | null;
}

export type CitationPriority = "P0" | "P1";

export interface CitationItemMatch {
  raw_reference: string;
  clean_title: string;
  paper_id: string | null;
  priority: CitationPriority | null;
  matched: boolean;
}

export interface CitationF1Result {
  overall_precision: number;
  overall_recall: number;
  overall_f1: number;
  p0_recall: number;
  p1_recall: number;
  gt_total: number;
  pred_total: number;
  matched_count: number;
  p0_total: number;
  p0_matched: number;
  p1_total: number;
  p1_matched: number;
  gt_citations: CitationItemMatch[];
  pred_citations: CitationItemMatch[];
}

export interface LitReviewQualityResult {
  coverage: number;
  relevance: number;
  critical_analysis: number;
  positioning: number;
  organization: number;
  citation_rigor: number;
  weighted_overall: number;
  cited_count: number;
  avg_citation_count: number;
  rationale: Record<string, unknown>;
}

export type Sxs5PtCategory = "win" | "leaning_win" | "tie" | "leaning_loss" | "loss";
export type Sxs3PtCategory = "win" | "tie" | "loss";

export interface SxsSingleEval {
  order: string;
  winner: string;
  score_for_p1: number;
  reasoning: string;
  raw_json: Record<string, unknown>;
}

export interface SxsComparisonResult {
  mode: string;
  total_score: number;
  category_5pt: Sxs5PtCategory;
  category_3pt: Sxs3PtCategory;
  run1: SxsSingleEval;
  run2: SxsSingleEval;
}

export interface TimeBreakdown {
  outline_secs: number;
  literature_secs: number;
  plotting_secs: number;
  section_writing_secs: number;
  content_refinement_secs: number;
  format_refinement_secs: number;
  total_secs: number;
  retry_attempts: number;
}

export type PipelineStageStatus =
  | "pending"
  | "running"
  | "completed"
  | "skipped"
  | "failed"
  | "cancelled";

export type PipelineEvent =
  | {
      type: "log";
      run_id: string;
      stage: string;
      level: string;
      message: string;
      timestamp: string;
    }
  | {
      type: "step";
      run_id: string;
      stage: string;
      status: PipelineStageStatus;
      detail: string | null;
      timestamp: string;
    }
  | {
      type: "figure";
      run_id: string;
      result: PlottingResult;
    }
  | {
      type: "review";
      run_id: string;
      version: number;
      review: AgentReviewResult;
      entry: ContentWorklogEntry | null;
    }
  | {
      type: "complete";
      run_id: string;
      final_pdf_path: string;
      latex_zip_path: string | null;
      time_breakdown: TimeBreakdown;
    }
  | {
      type: "error";
      run_id: string;
      stage: string;
      error: string;
      cancelled: boolean;
    };

export interface TemplateDescriptor {
  id: string;
  label: string;
  category: string;
  column_layout: string;
  page_limit: string;
  path: string;
  guidelines_preview: string;
  page_size?: string;
  margins_summary?: string;
  column_width?: string;
  citation_style?: string;
  font_spec?: string;
  review_mode?: string;
  venue_explanation?: string;
  end_matter_rules?: string[];
  tex_preview?: string;
}

export interface ExampleDescriptor {
  id: string;
  name: string;
  description: string;
  template_id: string;
}

export interface ExamplePayload {
  name: string;
  description: string;
  template_id: string;
  research_cutoff: string;
  idea_markdown: string;
  experimental_log_markdown: string;
  figures: UploadedFigureInput[];
}

export interface UpstreamResearchRequest {
  topic: string;
  seed_context: string;
  model_name: string;
  max_iterations: number;
  run_experiments: boolean;
  output_dir?: string;
}

export interface UpstreamExperimentScript {
  iteration: number;
  hypothesis: string;
  python_code: string;
  stdout: string;
  stderr: string;
  success: boolean;
}

export interface UpstreamResearchResult {
  idea_markdown: string;
  experimental_log_markdown: string;
  scripts: UpstreamExperimentScript[];
  generated_figures: UploadedFigureInput[];
  raw_materials_dir: string | null;
}

export interface StartPaperRunRequest {
  run_id?: string;
  idea_markdown: string;
  experimental_log_markdown: string;
  uploaded_figures: UploadedFigureInput[];
  template_dir_or_id: string;
  output_dir?: string;
  writer_model_name: string;
  reflection_model_name: string;
  plotting_model_name: string;
  image_model_name: string;
  writer_provider_id?: string;
  reflection_provider_id?: string;
  plotting_provider_id?: string;
  image_provider_id?: string;
  research_cutoff: string;
  use_plotting: boolean;
  plotting_max_critic_rounds: number;
  max_reflections: number;
  max_formatting_loops: number;
  recipient_email?: string;
}

export interface StartPaperRunResponse {
  run_id: string;
  raw_materials_dir: string;
  output_dir: string;
}

export interface RunArtifactsSnapshot {
  run_id: string;
  output_dir: string;
  idea_markdown: string;
  experimental_log_markdown: string;
  outline: Outline | null;
  outline_v1: Outline | null;
  citation_map: CitationMapEntry[];
  references_bib: string;
  plotting_results: PlottingResult[];
  figures_info: FigureInfo[];
  raw_draft_tex: string | null;
  final_tex: string | null;
  final_pdf_path: string | null;
  latex_zip_path: string | null;
  review_v0: AgentReviewResult | null;
  v0_grid_images: string[];
  content_worklog: ContentWorklogEntry[];
  format_worklog: FormatWorklogEntry[];
  time_breakdown: TimeBreakdown | null;
}
