import type { TopicCandidate } from "../../lib/desktop-api";

export type ProjectWizardPlanMode = "manual" | "template" | "ai_after_create";

export interface ProjectWizardDraftState {
  step: number;
  selectedTemplate: string;
  selectedDomainId: string | null;
  selectedSubdomainId: string | null;
  customDomainText: string;
  priority: "low" | "medium" | "high" | "critical";
  startDate: string;
  targetDeadline: string;
  tagsInput: string;
  experienceLevel: string;
  availableData: string;
  hardwareAccess: string;
  timeBudget: string;
  intendedOutput: string;
  topicMode: "manual" | "recommend";
  topicQuery: string;
  topicCandidates: TopicCandidate[];
  pinnedCandidateId: string | null;
  compareIds: string[];
  savedCandidateIds: string[];
  topicModeBanner: {
    mode: string;
    message: string;
    verifiedCount: number;
  } | null;
  topicContextKey: string;
  ideaCount: number;
  interests: string[];
  reuseResults: boolean;
  title: string;
  description: string;
  objective: string;
  researchQuestions: string;
  hypotheses: string;
  expectedOutcomes: string;
  planMode: ProjectWizardPlanMode;
}

export interface ProjectsUiSessionState {
  search: string;
  statusFilter: string;
  domainFilter: string;
  viewMode: "grid" | "list";
  isWizardOpen: boolean;
}

const DEFAULT_PROJECTS_UI: ProjectsUiSessionState = {
  search: "",
  statusFilter: "active",
  domainFilter: "",
  viewMode: "grid",
  isWizardOpen: false,
};

let savedWizardDraft: ProjectWizardDraftState | null = null;
let savedProjectsUi: ProjectsUiSessionState = { ...DEFAULT_PROJECTS_UI };

export function getSavedProjectWizardDraft(): ProjectWizardDraftState | null {
  return savedWizardDraft;
}

export function setSavedProjectWizardDraft(
  draft: ProjectWizardDraftState | null
): void {
  savedWizardDraft = draft;
}

export function clearSavedProjectWizardDraft(): void {
  savedWizardDraft = null;
}

export function getSavedProjectsUiState(): ProjectsUiSessionState {
  return savedProjectsUi;
}

export function updateSavedProjectsUiState(
  partial: Partial<ProjectsUiSessionState>
): void {
  savedProjectsUi = { ...savedProjectsUi, ...partial };
}

export function resetProjectsUiSessionStore(): void {
  savedWizardDraft = null;
  savedProjectsUi = { ...DEFAULT_PROJECTS_UI };
}
