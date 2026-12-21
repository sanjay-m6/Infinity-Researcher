import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Compass,
  FileText,
  Wand2,
  AlertTriangle,
  Info,
} from "lucide-react";
import {
  createResearchProject,
  listResearchDomains,
  getAppSetting,
  generateAiProjectPlan,
  upsertProjectResearchProfile,
  recommendResearchTitles,
  saveTopicCandidate,
  type CreateProjectInput,
  type ResearchProject,
  type TopicCandidate,
} from "../../lib/desktop-api";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Alert, AlertDescription } from "../../components/ui/Alert";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { Modal } from "../../components/ui/Modal";
import { DomainSelector } from "./components/DomainSelector";
import { useApp } from "../../context/AppContext";
import { isTauriEnvironment } from "../../lib/tauri-bridge";
import { discoverSessionStore } from "../discover/discoverSessionStore";
import { exportKeywords, keywordList, recentSources, searchTitlePapers, titleWindow } from "./titleDiscovery";
import {
  clearSavedProjectWizardDraft,
  getSavedProjectWizardDraft,
  setSavedProjectWizardDraft,
} from "./projectWizardDraftStore";

interface ProjectWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onProjectCreated: (
    project: ResearchProject,
    opts: { planFailedMessage?: string | null }
  ) => void;
}

const STEPS = [
  { id: 1, label: "Purpose" },
  { id: 2, label: "Domain" },
  { id: 3, label: "Constraints" },
  { id: 4, label: "Topic" },
  { id: 5, label: "Brief" },
  { id: 6, label: "Roadmap" },
  { id: 7, label: "Confirm" },
] as const;

const PURPOSE_TEMPLATES = [
  {
    type: "literature_review",
    title: "Literature Review",
    desc: "Search strategy, screening, evidence matrix, synthesis, and manuscript. No forced experiments.",
    phases: ["Search Strategy", "Screening", "Evidence Matrix", "Gap Synthesis", "Manuscript"],
    defaultObjective:
      "Conduct a structured review of prior studies, synthesize methodologies, and document open research gaps.",
    defaultQuestions:
      "What primary methods appear in the included literature?\nWhat limitations remain unresolved?",
    supported: true,
  },
  {
    type: "empirical_ml",
    title: "Experimental / ML Study",
    desc: "Question, literature, protocol, data, experiments, evaluation, and writing.",
    phases: ["Question & Protocol", "Literature", "Data Preparation", "Experiments", "Evaluation", "Writing"],
    defaultObjective:
      "Design and evaluate a reproducible experimental pipeline against appropriate baselines.",
    defaultQuestions:
      "How does the proposed approach compare with baseline methods under controlled constraints?",
    supported: true,
  },
  {
    type: "thesis_dissertation",
    title: "Thesis / Dissertation",
    desc: "Proposal, milestones, chapters, feedback loops, revisions, and final delivery.",
    phases: ["Proposal", "Literature Chapter", "Methodology", "Results / Analysis", "Revisions", "Final Delivery"],
    defaultObjective:
      "Complete a multi-chapter thesis or dissertation with traceable evidence and milestone reviews.",
    defaultQuestions:
      "What coherent contribution or synthesis ties the chapters together?",
    supported: true,
  },
  {
    type: "comparative_study",
    title: "Comparative Analysis",
    desc: "Side-by-side empirical or conceptual comparison across methods or frameworks.",
    phases: ["Criteria", "Selection", "Comparison", "Limitations", "Report"],
    defaultObjective:
      "Compare competing approaches systematically under explicitly documented conditions.",
    defaultQuestions:
      "Under which conditions does each compared approach show strengths or trade-offs?",
    supported: true,
  },
  {
    type: "custom",
    title: "Blank / Custom / Software / Report",
    desc: "Internal report, coursework, software project, or custom research workflow without forced publication.",
    phases: ["Scope", "Execution", "Verification", "Final Deliverable"],
    defaultObjective: "",
    defaultQuestions: "",
    supported: true,
  },
] as const;

type PlanMode = "manual" | "template" | "ai_after_create";

export const ProjectWizardModal: React.FC<ProjectWizardModalProps> = ({
  isOpen,
  onClose,
  onProjectCreated,
}) => {
  const { setActiveSection, showToast, executeGlobalSearch } = useApp();

  const initialDraft = React.useMemo(() => getSavedProjectWizardDraft(), []);

  const [step, setStep] = useState<number>(initialDraft?.step ?? 1);
  const [selectedTemplate, setSelectedTemplate] = useState<string>(
    initialDraft?.selectedTemplate ?? "literature_review"
  );
  const [selectedDomainId, setSelectedDomainId] = useState<string | null>(
    initialDraft?.selectedDomainId ?? null
  );
  const [selectedSubdomainId, setSelectedSubdomainId] = useState<string | null>(
    initialDraft?.selectedSubdomainId ?? null
  );
  const [customDomainText, setCustomDomainText] = useState(
    initialDraft?.customDomainText ?? ""
  );
  const [priority, setPriority] = useState<"low" | "medium" | "high" | "critical">(
    initialDraft?.priority ?? "medium"
  );
  const [startDate, setStartDate] = useState(initialDraft?.startDate ?? "");
  const [targetDeadline, setTargetDeadline] = useState(
    initialDraft?.targetDeadline ?? ""
  );
  const [tagsInput, setTagsInput] = useState(initialDraft?.tagsInput ?? "");

  // Persisted research profile constraints (project_research_profiles in SQLite)
  const [experienceLevel, setExperienceLevel] = useState(
    initialDraft?.experienceLevel ?? "Unknown"
  );
  const [availableData, setAvailableData] = useState(
    initialDraft?.availableData ?? "Unknown"
  );
  const [hardwareAccess, setHardwareAccess] = useState(
    initialDraft?.hardwareAccess ?? "Unknown"
  );
  const [timeBudget, setTimeBudget] = useState(initialDraft?.timeBudget ?? "Unknown");
  const [intendedOutput, setIntendedOutput] = useState(
    initialDraft?.intendedOutput ?? "Research paper (optional venue)"
  );

  // Topic & Brief
  const [topicMode, setTopicMode] = useState<"manual" | "recommend">(
    initialDraft?.topicMode ?? "manual"
  );
  const [topicQuery, setTopicQuery] = useState(initialDraft?.topicQuery ?? "");
  const [topicCandidates, setTopicCandidates] = useState<TopicCandidate[]>(
    initialDraft?.topicCandidates ?? []
  );
  const [pinnedCandidateId, setPinnedCandidateId] = useState<string | null>(
    initialDraft?.pinnedCandidateId ?? null
  );
  const previousSelection = React.useRef<TopicCandidate | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>(
    initialDraft?.compareIds ?? []
  );
  const [savedCandidateIds, setSavedCandidateIds] = useState<string[]>(
    initialDraft?.savedCandidateIds ?? []
  );
  const [topicModeBanner, setTopicModeBanner] = useState<{
    mode: string;
    message: string;
    verifiedCount: number;
  } | null>(initialDraft?.topicModeBanner ?? null);
  const [topicContextKey, setTopicContextKey] = useState<string>(
    initialDraft?.topicContextKey ?? ""
  );
  const [isRecommendingTopics, setIsRecommendingTopics] = useState(false);
  const titleRun = React.useRef<AbortController | null>(null);
  const [titleProgress, setTitleProgress] = useState("");
  const [ideaCount, setIdeaCount] = useState(initialDraft?.ideaCount ?? 10);
  const [interests, setInterests] = useState<string[]>(initialDraft?.interests ?? []);
  const [reuseResults, setReuseResults] = useState(initialDraft?.reuseResults ?? false);
  const cancelTitles = () => {
    titleRun.current?.abort();
    setIsRecommendingTopics(false);
    setTitleProgress("");
  };
  useEffect(() => {
    if (!isOpen || step !== 4 || topicMode !== "recommend") cancelTitles();
    return () => titleRun.current?.abort();
  }, [isOpen, step, topicMode]);
  const [title, setTitle] = useState(initialDraft?.title ?? "");
  const [description, setDescription] = useState(initialDraft?.description ?? "");
  const [objective, setObjective] = useState(initialDraft?.objective ?? "");
  const [researchQuestions, setResearchQuestions] = useState(
    initialDraft?.researchQuestions ?? ""
  );
  const [hypotheses, setHypotheses] = useState(initialDraft?.hypotheses ?? "");
  const [expectedOutcomes, setExpectedOutcomes] = useState(
    initialDraft?.expectedOutcomes ?? ""
  );

  // Plan preview
  const [planMode, setPlanMode] = useState<PlanMode>(initialDraft?.planMode ?? "manual");

  // UI state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const resetDraft = () => {
    clearSavedProjectWizardDraft();
    setStep(1);
    setSelectedTemplate("literature_review");
    setSelectedDomainId(null);
    setSelectedSubdomainId(null);
    setCustomDomainText("");
    setPriority("medium");
    setStartDate("");
    setTargetDeadline("");
    setTagsInput("");
    setExperienceLevel("Unknown");
    setAvailableData("Unknown");
    setHardwareAccess("Unknown");
    setTimeBudget("Unknown");
    setIntendedOutput("Research paper (optional venue)");
    setTopicMode("manual");
    setIdeaCount(10);
    setInterests([]);
    setReuseResults(false);
    setTopicQuery("");
    setTopicCandidates([]);
    previousSelection.current = null;
    setPinnedCandidateId(null);
    setCompareIds([]);
    setSavedCandidateIds([]);
    setTopicModeBanner(null);
    setTopicContextKey("");
    setIsRecommendingTopics(false);
    setTitle("");
    setDescription("");
    setObjective("");
    setResearchQuestions("");
    setHypotheses("");
    setExpectedOutcomes("");
    setPlanMode("manual");
    setIsSubmitting(false);
    setError(null);
    setConfirmDiscardOpen(false);
  };

  // Persist active draft across sidebar tab switches and "Search in Discover".
  // Explicit Cancel (clean), Discard draft, and successful Create clear it.
  useEffect(() => {
    const hasProgress = Boolean(
      step > 1 ||
        selectedTemplate !== "literature_review" ||
        selectedDomainId ||
        selectedSubdomainId ||
        customDomainText.trim() ||
        priority !== "medium" ||
        startDate ||
        targetDeadline ||
        tagsInput.trim() ||
        experienceLevel !== "Unknown" ||
        availableData !== "Unknown" ||
        timeBudget !== "Unknown" ||
        intendedOutput !== "Research paper (optional venue)" ||
        topicMode !== "manual" ||
        topicQuery.trim() ||
        topicCandidates.length > 0 ||
        title.trim() ||
        description.trim() ||
        objective.trim() ||
        researchQuestions.trim() ||
        hypotheses.trim() ||
        expectedOutcomes.trim() ||
        planMode !== "manual"
    );
    if (!hasProgress) {
      if (isOpen) clearSavedProjectWizardDraft();
      return;
    }
    setSavedProjectWizardDraft({
      step,
      selectedTemplate,
      selectedDomainId,
      selectedSubdomainId,
      customDomainText,
      priority,
      startDate,
      targetDeadline,
      tagsInput,
      experienceLevel,
      availableData,
      hardwareAccess,
      timeBudget,
      intendedOutput,
      topicMode,
      topicQuery,
      topicCandidates,
      pinnedCandidateId,
      compareIds,
      savedCandidateIds,
      topicModeBanner,
      topicContextKey,
      ideaCount,
      interests,
      reuseResults,
      title,
      description,
      objective,
      researchQuestions,
      hypotheses,
      expectedOutcomes,
      planMode,
    });
  }, [
    isOpen,
    step,
    selectedTemplate,
    selectedDomainId,
    selectedSubdomainId,
    customDomainText,
    priority,
    startDate,
    targetDeadline,
    tagsInput,
    experienceLevel,
    availableData,
    hardwareAccess,
    timeBudget,
    intendedOutput,
    topicMode,
    topicQuery,
    topicCandidates,
    pinnedCandidateId,
    compareIds,
    savedCandidateIds,
    topicModeBanner,
    topicContextKey,
    ideaCount,
    interests,
    reuseResults,
    title,
    description,
    objective,
    researchQuestions,
    hypotheses,
    expectedOutcomes,
    planMode,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    let current = true;
    const setting = async (name: string, fallback: string) =>
      (await getAppSetting(name).catch(() => null)) || localStorage.getItem(fallback);
    void Promise.all([
      setting("research_interests", "rps_interests"),
      setting("project_idea_count", "rps_project_idea_count"),
      setting("project_hardware", "rps_project_hardware"),
    ]).then(([topics, count, device]) => {
      if (!current) return;
      if (device) setHardwareAccess(prev => prev === "Unknown" ? device : prev);
      const n = Number(count);
      if (Number.isInteger(n) && n >= 10 && n <= 20) setIdeaCount(n);
      const values: unknown = JSON.parse(topics || "[]");
      if (Array.isArray(values)) setInterests(values.filter(v => typeof v === "string" && v.trim()));
    }).catch(() => { /* Keep the manual controls when preferences are unavailable. */ });
    return () => { current = false; };
  }, [isOpen]);

  if (!isOpen) return null;

  const isDirty = Boolean(
    title.trim() ||
      description.trim() ||
      objective.trim() ||
      researchQuestions.trim() ||
      hypotheses.trim() ||
      expectedOutcomes.trim() ||
      customDomainText.trim() ||
      tagsInput.trim() ||
      startDate ||
      targetDeadline
  );

  const activeTemplate =
    PURPOSE_TEMPLATES.find((t) => t.type === selectedTemplate) ?? PURPOSE_TEMPLATES[0];

  const handleRequestClose = () => {
    if (isSubmitting) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    resetDraft();
    onClose();
  };

  const handleSelectTemplate = (type: string) => {
    setSelectedTemplate(type);
    const preset = PURPOSE_TEMPLATES.find((t) => t.type === type);
    if (preset) {
      if (preset.defaultObjective && !objective.trim()) {
        setObjective(preset.defaultObjective);
      }
      if (preset.defaultQuestions && !researchQuestions.trim()) {
        setResearchQuestions(preset.defaultQuestions);
      }
    }
  };

  const dateOrderInvalid = Boolean(startDate && targetDeadline && targetDeadline < startDate);

  const discover = discoverSessionStore.getState();
  const windowDates = titleWindow();
  const contextFor = (query: string) => JSON.stringify([selectedTemplate, selectedDomainId, selectedSubdomainId, customDomainText, experienceLevel, availableData, hardwareAccess, timeBudget, intendedOutput, query, startDate, targetDeadline, ideaCount, reuseResults]);
  const currentTopicContextKey = contextFor(topicQuery.trim());
  const isTopicResultsStale = Boolean(
    topicCandidates.length > 0 && topicContextKey && topicContextKey !== currentTopicContextKey
  );

  const handleRecommendTitles = async () => {
    setError(null);
    titleRun.current?.abort();
    const controller = new AbortController();
    titleRun.current = controller;
    const { signal } = controller;
    setIsRecommendingTopics(true);
    setTitleProgress("Preparing recent papers…");
    try {
      const domainId = selectedSubdomainId || selectedDomainId;
      const domain = customDomainText.trim() || (domainId
        ? (await listResearchDomains().catch(() => [])).find(d => d.id === domainId)?.name
        : "");
      if (signal.aborted) return;
      const keywords = keywordList(topicQuery).join(", ");
      if (!keywords) {
        setError("Enter keywords or choose a saved interest first.");
        return;
      }
      setTopicQuery(keywords);
      let papers = recentSources([]);
      let coverage = "";
      if (reuseResults) {
        papers = recentSources(discover.discoveredResults);
        coverage = "Using the current Discover snapshot. ";
      } else if (isTauriEnvironment() && navigator.onLine !== false) {
        try {
          const result = await searchTitlePapers(keywordList(keywords).join(" "), signal, count =>
            setTitleProgress(`Discover • ${count} records received…`));
          if (signal.aborted) return;
          papers = result;
          coverage = result.partial ? "Partial search. " : "";
        } catch {
          if (signal.aborted) return;
          coverage = "Discover unavailable. ";
        }
      } else coverage = "Live search requires the online desktop app. ";
      const sources = papers.sources;
      if (papers.uncertain) coverage += `${papers.uncertain} records excluded for uncertain dates. `;
      setTitleProgress("Ranking project ideas in Rust...");
      const resp = await recommendResearchTitles({
        result_count: ideaCount,
        interests,
        session_key: "wizard",
        domain: domain || null,
        keywords,
        purpose: activeTemplate.title,
        experience_level: experienceLevel !== "Unknown" ? experienceLevel : null,
        available_data: availableData !== "Unknown" ? availableData : null,
        available_hardware: hardwareAccess !== "Unknown" ? hardwareAccess : null,
        intended_output: intendedOutput,
        duration_days: startDate && targetDeadline && targetDeadline > startDate
          ? (Date.parse(targetDeadline) - Date.parse(startDate)) / 86400000 : null,
        fetched_sources: sources,
      });
      if (signal.aborted) return;
      const incoming = resp.candidates;
      setTopicModeBanner({
        mode: resp.mode,
        message: coverage + resp.message + (resp.mode === "native" && !resp.verified_source_count ? " No matching papers. Keyword-based drafts only." : ""),
        verifiedCount: resp.verified_source_count,
      });
      setCompareIds([]);
      setTopicContextKey(contextFor(keywords));
      setTopicCandidates(incoming);
      setPinnedCandidateId(null);
    } catch (err) {
      if (signal.aborted) return;
      setTopicModeBanner({
        mode: "offline_fallback",
        message:
          err instanceof Error
            ? err.message
            : "Title recommender unavailable. Enter a manual title or explore Discover.",
        verifiedCount: 0,
      });
    } finally {
      if (!signal.aborted) {
        setIsRecommendingTopics(false);
        setTitleProgress("");
      }
    }
  };

  const handleSelectCandidate = (cand: TopicCandidate) => {
    const previous = previousSelection.current;
    previousSelection.current = cand;
    setPinnedCandidateId(cand.id);
    setTitle(cand.title);
    if (!objective.trim() && cand.proposed_solution) {
      setObjective(cand.proposed_solution);
    }
    if ((!description.trim() || description === previous?.problem_statement) && cand.problem_statement) {
      setDescription(cand.problem_statement);
    }
    if ((!researchQuestions.trim() || researchQuestions === previous?.research_question) && cand.research_question) {
      setResearchQuestions(cand.research_question);
    }
    showToast(`Selected "${cand.title}". You can edit it freely below.`, "info");
  };

  const handleToggleCompare = (id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) {
        showToast("Compare up to 3 candidate titles side by side.", "info");
        return prev;
      }
      return [...prev, id];
    });
  };

  const handleSaveCandidateForLater = async (cand: TopicCandidate) => {
    try {
      await saveTopicCandidate({
        ...cand,
        status: pinnedCandidateId === cand.id ? "selected" : "shortlisted",
      });
      setSavedCandidateIds((prev) => (prev.includes(cand.id) ? prev : [...prev, cand.id]));
      showToast(`Saved "${cand.title}" for later.`, "success");
    } catch {
      showToast("Could not save candidate locally.", "error");
    }
  };

  const handleContinue = () => {
    setError(null);
    if (step === 3 && dateOrderInvalid) {
      setError("Target deadline must be on or after the start date.");
      return;
    }
    if ((step === 4 || step === 7) && !title.trim()) {
      setError("Please enter a project title to continue (manual titles work offline without AI).");
      return;
    }
    setStep((s) => Math.min(7, s + 1));
  };

  const handleCreate = async () => {
    if (isSubmitting) return;
    if (!title.trim()) {
      setError("Please provide a project title.");
      setStep(4);
      return;
    }
    if (dateOrderInvalid) {
      setError("Target deadline must be on or after the start date.");
      setStep(3);
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const tags = tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      const input: CreateProjectInput = {
        title: title.trim(),
        description: description.trim() || null,
        objective: objective.trim() || null,
        research_questions: researchQuestions.trim() || null,
        hypotheses: hypotheses.trim() || null,
        expected_outcomes: expectedOutcomes.trim() || null,
        primary_domain_id: selectedDomainId || null,
        subdomain_id: selectedSubdomainId || null,
        custom_domain_text: customDomainText.trim() || null,
        priority,
        start_date: startDate ? new Date(startDate).toISOString() : null,
        target_deadline: targetDeadline ? new Date(targetDeadline).toISOString() : null,
        template_type: selectedTemplate,
        tags,
      };

      const created = await createResearchProject(input);

      // Persist structured research constraints in project_research_profiles (SQLite)
      await upsertProjectResearchProfile({
        project_id: created.id,
        experience_level: experienceLevel !== "Unknown" ? experienceLevel : null,
        dataset_availability: availableData !== "Unknown" ? availableData : null,
        available_hardware: hardwareAccess !== "Unknown" ? hardwareAccess : null,
        publication_goal: intendedOutput || null,
        intended_output: intendedOutput || null,
        available_duration_days:
          startDate && targetDeadline
            ? Math.max(
                1,
                Math.round(
                  (new Date(targetDeadline).getTime() - new Date(startDate).getTime()) /
                    86400000
                )
              )
            : null,
      }).catch(() => undefined);

      // Attach any selected topic candidate to the newly persisted project
      const pinned = topicCandidates.find((c) => c.id === pinnedCandidateId);
      if (pinned) {
        await saveTopicCandidate({
          ...pinned,
          project_id: created.id,
          status: "selected",
        }).catch(() => undefined);
      }

      // If user chose AI plan generation, attempt ONLY after real project ID exists.
      // Never re-create the project if plan generation fails!
      let planFailedMessage: string | null = null;
      if (planMode === "ai_after_create") {
        try {
          await generateAiProjectPlan(created.id);
          showToast(
            "Project created. Review and apply your AI roadmap inside Plan → AI Project Planner.",
            "info"
          );
        } catch (planErr) {
          planFailedMessage =
            planErr instanceof Error
              ? planErr.message
              : "AI plan generation failed. Use Retry plan inside your created project.";
        }
      } else {
        showToast(`Created project "${created.title}".`, "success");
      }

      onProjectCreated(created, { planFailedMessage });
      resetDraft();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to create project. Your draft inputs are preserved."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (!confirmDiscardOpen) handleRequestClose();
      }}
      maxWidth="4xl"
      title="New research project"
      description={`Step ${step} of 7 · ${STEPS[step - 1].label} · Works offline without AI`}
      bodyClassName="flex flex-col flex-1 min-h-0 overflow-hidden p-0"
      footer={
        <div className="flex items-center justify-between gap-3 w-full">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isSubmitting}
              onClick={handleRequestClose}
            >
              Cancel
            </Button>
          </div>

          <div className="flex items-center gap-2">
            {step > 1 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isSubmitting}
                onClick={() => setStep((s) => Math.max(1, s - 1))}
              >
                <ArrowLeft className="w-3.5 h-3.5 mr-1" strokeWidth={1.5} />
                Back
              </Button>
            )}
            {step < 7 ? (
              <Button type="button" variant="primary" size="sm" onClick={handleContinue}>
                <span>Continue</span>
                <ArrowRight className="w-3.5 h-3.5 ml-1" strokeWidth={1.5} />
              </Button>
            ) : (
              <Button
                type="button"
                variant="primary"
                size="sm"
                isLoading={isSubmitting}
                disabled={isSubmitting || !title.trim()}
                onClick={handleCreate}
              >
                {isSubmitting ? "Creating project…" : "Create project"}
              </Button>
            )}
          </div>
        </div>
      }
    >
      {/* Step Indicator */}
      <div className="flex items-center justify-between gap-3 px-6 py-2 border-b border-border bg-surface-muted shrink-0">
        <ol
          aria-label="Project creation steps"
          className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0"
        >
          {STEPS.map((s) => {
            const active = step === s.id;
            const done = step > s.id;
            return (
              <li key={s.id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (s.id <= step || title.trim()) setStep(s.id);
                  }}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] transition-colors cursor-pointer tabular-nums ${
                    active
                      ? "bg-primary text-primary-foreground font-medium"
                      : done
                        ? "bg-primary/10 text-primary font-medium hover:bg-primary/15"
                        : "text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <span className="font-mono text-[10px]">
                    {done ? <Check className="w-3 h-3" strokeWidth={1.5} /> : s.id}
                  </span>
                  <span>{s.label}</span>
                </button>
              </li>
            );
          })}
        </ol>
        <div className="hidden sm:flex items-center gap-2 shrink-0">
          <Badge variant="outline" size="sm">
            Draft — not saved yet
          </Badge>
          <button
            type="button"
            onClick={() => setStep(4)}
            className="inline-flex items-center rounded-md border border-primary/25 bg-primary/5 px-2.5 py-1 text-[11px] font-medium text-primary hover:bg-primary/10 transition-colors cursor-pointer"
          >
            Use my own title
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-5">
          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="w-4 h-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {/* Step 1: Purpose */}
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  What kind of project are you starting?
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Publication is always optional. Literature reviews skip experimental stages automatically.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {PURPOSE_TEMPLATES.map((tpl) => {
                  const selected = selectedTemplate === tpl.type;
                  return (
                    <button
                      key={tpl.type}
                      type="button"
                      onClick={() => handleSelectTemplate(tpl.type)}
                      className={`text-left p-4 rounded-xl border transition-colors cursor-pointer space-y-2 ${
                        selected
                          ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                          : "border-border bg-background hover:border-primary/40"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {tpl.title}
                        </span>
                        {selected && <Badge variant="primary" size="sm">Selected</Badge>}
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed">{tpl.desc}</p>
                      <div className="flex flex-wrap gap-1 pt-1">
                        {tpl.phases.map((phase) => (
                          <span
                            key={phase}
                            className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground"
                          >
                            {phase}
                          </span>
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Step 2: Domain */}
          {step === 2 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Domain and specialization (optional)
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Choose a domain to organize your workspace and filter projects later. Changing domains keeps all other draft inputs intact.
                </p>
              </div>
              <DomainSelector
                selectedDomainId={selectedDomainId}
                selectedSubdomainId={selectedSubdomainId}
                customDomainText={customDomainText}
                onChange={(domainId, subdomainId, customText) => {
                  setSelectedDomainId(domainId);
                  setSelectedSubdomainId(subdomainId);
                  if (customText !== undefined) setCustomDomainText(customText);
                }}
              />
            </div>
          )}

          {/* Step 3: Constraints */}
          {step === 3 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Schedule dates, priority & optional constraints
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Every constraint is optional — leave Unknown if you have not decided yet.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="wiz-start-date" className="text-xs font-semibold text-foreground block">
                    Start Date (persisted)
                  </label>
                  <input
                    id="wiz-start-date"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="wiz-target-date" className="text-xs font-semibold text-foreground block">
                    Target Deadline (persisted)
                  </label>
                  <input
                    id="wiz-target-date"
                    type="date"
                    value={targetDeadline}
                    aria-invalid={dateOrderInvalid || undefined}
                    onChange={(e) => setTargetDeadline(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl border bg-background text-xs text-foreground ${
                      dateOrderInvalid ? "border-destructive" : "border-border"
                    }`}
                  />
                  {dateOrderInvalid && (
                    <span className="text-[11px] text-destructive">
                      Deadline must be on or after start date.
                    </span>
                  )}
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="wiz-priority" className="text-xs font-semibold text-foreground block">
                    Priority (persisted)
                  </label>
                  <select
                    id="wiz-priority"
                    value={priority}
                    onChange={(e) =>
                      setPriority(e.target.value as "low" | "medium" | "high" | "critical")
                    }
                    className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="wiz-tags" className="text-xs font-semibold text-foreground block">
                  Tags (persisted, comma-separated)
                </label>
                <input
                  id="wiz-tags"
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="e.g., NLP, Tamil, Literature Review"
                  className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground"
                />
              </div>

              <Alert variant="info">
                <Info className="w-4 h-4" />
                <AlertDescription className="text-[11px]">
                  Dates, priority, tags, and the optional research profile constraints below are
                  persisted with this project in SQLite (<code>project_research_profiles</code>).
                  Weekly time budget is retained in session preview only.
                </AlertDescription>
              </Alert>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {[
                  { id: "exp", label: "Experience level (persisted)", val: experienceLevel, set: setExperienceLevel, opts: ["Unknown", "Beginner / First paper", "Undergraduate", "Graduate / Thesis", "Experienced researcher"] },
                  { id: "data", label: "Available data (persisted)", val: availableData, set: setAvailableData, opts: ["Unknown", "Public datasets", "No dataset yet", "Own / Institutional data", "Literature only"] },
                  { id: "hw", label: "Hardware access (persisted)", val: hardwareAccess, set: setHardwareAccess, opts: ["Unknown", "CPU laptop only", "Consumer GPU", "Lab / Cloud GPU", "Not applicable"] },
                  { id: "time", label: "Weekly time budget (preview)", val: timeBudget, set: setTimeBudget, opts: ["Unknown", "< 5 hrs / week", "5–10 hrs / week", "10–20 hrs / week", "Full-time"] },
                  { id: "out", label: "Intended output (persisted)", val: intendedOutput, set: setIntendedOutput, opts: ["Research paper (optional venue)", "Internal report (no venue)", "Literature review", "Thesis / Dissertation", "Coursework", "Software project"] },
                ].map((c) => (
                  <div key={c.id} className="space-y-1">
                    <label htmlFor={`wiz-c-${c.id}`} className="text-[11px] font-medium text-muted-foreground block">
                      {c.label}
                    </label>
                    <select
                      id={`wiz-c-${c.id}`}
                      value={c.val}
                      onChange={(e) => c.set(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-border bg-background text-xs text-foreground"
                    >
                      {c.opts.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Step 4: Topic */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Choose or enter your project title
                  </h3>
                  <p className="text-xs text-muted-foreground mt-1">
                    Use research keywords to generate project titles and proposal abstracts locally. No AI or model download required.
                  </p>
                </div>
                <div className="inline-flex rounded-lg border border-border bg-surface-muted p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setTopicMode("manual")}
                    className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                      topicMode === "manual"
                        ? "bg-card text-foreground font-medium"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Enter my own title
                  </button>
                  <button
                    type="button"
                    onClick={() => setTopicMode("recommend")}
                    className={`px-2.5 py-1 rounded-md inline-flex items-center gap-1 cursor-pointer transition-colors ${
                      topicMode === "recommend"
                        ? "bg-card text-primary font-medium"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Wand2 className="w-3 h-3" strokeWidth={1.5} />
                    Recommend titles (Rust)
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="wiz-title" className="text-xs font-semibold text-foreground block">
                  Working Project Title <span className="text-destructive">*</span>
                </label>
                <input
                  id="wiz-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Tamil text classification or Review of learning analytics"
                  className="w-full px-3 py-2 rounded-lg border border-input bg-background text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <p className="text-[11px] text-muted-foreground">
                  You can rename your project anytime. Unicode scripts (such as Tamil) are fully supported.
                </p>
              </div>

              {topicMode === "recommend" && (
                <div className="p-4 rounded-xl border border-border bg-surface-muted space-y-3">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      aria-label="Topic recommendation keywords"
                      disabled={isRecommendingTopics}
                      value={topicQuery}
                      onChange={(e) => setTopicQuery(e.target.value)}
                      placeholder="Keywords, e.g. Tamil, sentiment classification"
                      className="flex-1 px-3 py-2 rounded-lg border border-input bg-background text-xs text-foreground"
                    />
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      isLoading={isRecommendingTopics}
                      onClick={() => void handleRecommendTitles()}
                    >
                      <Wand2 className="w-3.5 h-3.5 mr-1" strokeWidth={1.5} />
                      {topicCandidates.length > 0 ? "Regenerate" : "Generate Suggestions"}
                    </Button>
                  </div>

                  <div className="space-y-2 text-xs text-muted-foreground">
                    <div className="flex items-center flex-wrap gap-2">
                      <label>Projects
                        <select className="ml-2 rounded border border-border bg-background p-1" value={ideaCount} disabled={isRecommendingTopics} onChange={e=>setIdeaCount(Number(e.target.value))}>
                          {Array.from({length:11},(_,i)=><option key={i}>{i+10}</option>)}
                        </select>
                      </label>
                      <Button type="button" size="xs" variant="outline" disabled={!keywordList(topicQuery).length} onClick={()=>exportKeywords(topicQuery)}>Export keywords (.txt)</Button>
                      {interests.map(item=><button key={item} type="button" disabled={isRecommendingTopics} className="rounded-full border border-border px-2 py-1 hover:text-primary" onClick={()=>setTopicQuery(keywordList(topicQuery+", "+item).join(", "))}>+ {item}</button>)}
                    </div>
                    <p>Discover · {discover.activeEngine === "python" ? "Python" : "Rust"} · {windowDates.from} – {windowDates.to}. Only entered keywords are searched. Ranking and abstract generation run locally in Rust.</p>
                    {discover.discoveredResults.length > 0 && (
                      <label className="flex gap-2 items-center">
                        <input type="checkbox" checked={reuseResults} disabled={isRecommendingTopics}
                          onChange={e => setReuseResults(e.target.checked)} />
                        Use existing Discover results instead of searching ({discover.submittedQuery || "current session"})
                      </label>
                    )}
                    {isRecommendingTopics && <div className="flex items-center gap-2">
                      <span role="status">{titleProgress}</span>
                      <Button type="button" size="xs" variant="outline" onClick={cancelTitles}>Stop</Button>
                    </div>}
                  </div>

                  {isTopicResultsStale && (
                    <Alert variant="warning">
                      <AlertTriangle className="w-4 h-4" />
                      <AlertDescription className="text-[11px]">
                        Domain or constraints changed since these suggestions were generated. Click Regenerate to refresh.
                      </AlertDescription>
                    </Alert>
                  )}

                  {topicModeBanner && (
                    <Alert variant={topicModeBanner.mode === "native" ? "info" : "warning"}>
                      <Info className="w-4 h-4" />
                      <AlertDescription className="text-xs">
                        <strong>{topicModeBanner.mode === "native" ? "Native Rust · " + topicModeBanner.verifiedCount + " related papers" : "Offline / Manual fallback"}</strong>{" "}
                        {topicModeBanner.message}
                      </AlertDescription>
                    </Alert>
                  )}

                  {topicCandidates.length > 0 && (
                    <div className="space-y-3">
                      <div className="space-y-3">
                        {topicCandidates.map((cand, index) => {
                          const isSelected = pinnedCandidateId === cand.id;
                          const isCompared = compareIds.includes(cand.id);
                          const isSaved = savedCandidateIds.includes(cand.id);
                          return (
                            <div
                              key={cand.id}
                              className={`p-4 rounded-xl border bg-card space-y-2 text-xs ${
                                isSelected
                                  ? "border-primary ring-1 ring-primary/30"
                                  : "border-border"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="font-semibold text-foreground leading-snug tabular-nums">
                                  {index + 1}. {cand.title}
                                </span>
                              </div>
                              <p className="text-xs leading-relaxed text-muted-foreground"><strong>Proposal abstract. </strong>{cand.problem_statement}</p>
                              {cand.supporting_sources.length > 0 && (
                                <details className="text-[11px]">
                                  <summary className="cursor-pointer text-primary">View related papers</summary>
                                  {cand.supporting_sources.map((paper, index) => (
                                    <p key={index} className="mt-1 break-words">
                                      {paper.title} · {paper.year} · {paper.source} {paper.doi}
                                    </p>
                                  ))}
                                </details>
                              )}
                              {cand.limitations && (
                                <p className="text-[10px] text-muted-foreground">
                                  Limitations: {cand.limitations}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/50">
                                <Button
                                  type="button"
                                  variant={isSelected ? "secondary" : "primary"}
                                  size="xs"
                                  onClick={() => handleSelectCandidate(cand)}
                                >
                                  {isSelected ? "Selected" : "Select"}
                                </Button>
                                <Button
                                  type="button"
                                  variant={isCompared ? "secondary" : "outline"}
                                  size="xs"
                                  onClick={() => handleToggleCompare(cand.id)}
                                >
                                  {isCompared ? "Comparing" : "Compare"}
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  disabled={isSaved}
                                  onClick={() => void handleSaveCandidateForLater(cand)}
                                >
                                  {isSaved ? "Saved" : "Save for later"}
                                </Button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {compareIds.length >= 2 && (
                        <div className="p-3 rounded-xl border border-primary/25 bg-card space-y-2 text-[11px]">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-foreground">
                              Side-by-side comparison ({compareIds.length})
                            </span>
                            <button
                              type="button"
                              onClick={() => setCompareIds([])}
                              className="text-primary hover:underline cursor-pointer"
                            >
                              Clear
                            </button>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                            {topicCandidates
                              .filter((c) => compareIds.includes(c.id))
                              .map((c) => (
                                <div
                                  key={c.id}
                                  className="p-2.5 rounded-lg border border-border bg-background space-y-1"
                                >
                                  <div className="font-semibold text-foreground">{c.title}</div>
                                  <div className="text-muted-foreground">{c.problem_statement}</div>
                                </div>
                              ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="p-3 rounded-xl border border-dashed border-border bg-surface-muted flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Compass className="w-4 h-4 text-primary shrink-0" />
                  <span>Prefer exploring primary literature directly before choosing a title?</span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const q = topicQuery.trim() || title.trim();
                    if (q) executeGlobalSearch(q);
                    else setActiveSection("discover");
                    onClose();
                  }}
                >
                  Search in Discover
                </Button>
              </div>
            </div>
          )}

          {/* Step 5: Brief */}
          {step === 5 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Research brief (editable & optional)
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  All fields below save with your project. Leave any field empty to refine later in Overview → Brief.
                </p>
              </div>
              <div className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="wiz-desc" className="text-xs font-semibold text-foreground block">
                    Background / Problem Statement
                  </label>
                  <textarea
                    id="wiz-desc"
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Context and motivation for this project..."
                    className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="wiz-obj" className="text-xs font-semibold text-foreground block">
                    Primary Objective
                  </label>
                  <textarea
                    id="wiz-obj"
                    rows={2}
                    value={objective}
                    onChange={(e) => setObjective(e.target.value)}
                    placeholder="What concrete outcome should this project accomplish?"
                    className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground"
                  />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="wiz-rq" className="text-xs font-semibold text-foreground block">
                      Research Questions
                    </label>
                    <textarea
                      id="wiz-rq"
                      rows={3}
                      value={researchQuestions}
                      onChange={(e) => setResearchQuestions(e.target.value)}
                      placeholder="RQ1: ...&#10;RQ2: ..."
                      className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs font-mono text-foreground"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="wiz-hyp" className="text-xs font-semibold text-foreground block">
                      Hypotheses (optional)
                    </label>
                    <textarea
                      id="wiz-hyp"
                      rows={3}
                      value={hypotheses}
                      onChange={(e) => setHypotheses(e.target.value)}
                      placeholder="H1: ... (omit for exploratory reviews)"
                      className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <label htmlFor="wiz-out" className="text-xs font-semibold text-foreground block">
                    Expected Outputs (optional)
                  </label>
                  <textarea
                    id="wiz-out"
                    rows={2}
                    value={expectedOutcomes}
                    onChange={(e) => setExpectedOutcomes(e.target.value)}
                    placeholder="Report, review matrix, reproducible code, preprint, or thesis chapter..."
                    className="w-full px-3 py-2 rounded-xl border border-border bg-background text-xs text-foreground"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Step 6: Roadmap Preview */}
          {step === 6 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Roadmap & planning approach
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Choose how to start your plan inside the new project. AI plan generation requires a persisted project ID, so it runs only after Step 7 creates your project.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  {
                    id: "manual" as PlanMode,
                    title: "Manual start (empty plan)",
                    desc: "Add your own tasks and milestones inside Plan anytime. Works 100% offline.",
                  },
                  {
                    id: "template" as PlanMode,
                    title: "Use CPM template after create",
                    desc: "Pick from 14 built-in research schedule templates inside Plan → Critical Path.",
                  },
                  {
                    id: "ai_after_create" as PlanMode,
                    title: "Generate AI plan after create",
                    desc: "Attempts plan generation after the project ID exists. If AI fails, the created project still opens with Retry.",
                  },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPlanMode(opt.id)}
                    className={`text-left p-4 rounded-xl border transition-colors cursor-pointer space-y-2 ${
                      planMode === opt.id
                        ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                        : "border-border bg-background hover:border-primary/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-foreground">{opt.title}</span>
                      {opt.id === "ai_after_create" && (
                        <Wand2 className="w-3.5 h-3.5 text-primary shrink-0" strokeWidth={1.5} />
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">{opt.desc}</p>
                  </button>
                ))}
              </div>

              <div className="p-4 rounded-xl border border-border bg-muted/20 space-y-2">
                <div className="text-xs font-semibold text-foreground">
                  Suggested phases for {activeTemplate.title}
                </div>
                <div className="flex flex-wrap gap-2">
                  {activeTemplate.phases.map((phase, idx) => (
                    <span
                      key={phase}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] text-foreground"
                    >
                      <span className="font-mono text-primary font-semibold tabular-nums">{idx + 1}.</span>
                      {phase}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Step 7: Confirm */}
          {step === 7 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-foreground">
                  Confirm and create project
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Review what will be persisted in your local SQLite database. Clicking Create runs once and opens Overview.
                </p>
              </div>

              <div className="rounded-xl border border-border bg-background divide-y divide-border text-xs">
                {[
                  { label: "Title", value: title.trim() || "(Missing — required)", editStep: 4 },
                  { label: "Purpose / Template", value: activeTemplate.title, editStep: 1 },
                  {
                    label: "Domain",
                    value: customDomainText.trim() || selectedDomainId || "Not specified",
                    editStep: 2,
                  },
                  {
                    label: "Dates & Priority",
                    value: `${startDate || "No start"} → ${targetDeadline || "No deadline"} · ${priority}`,
                    editStep: 3,
                  },
                  {
                    label: "Brief Summary",
                    value: objective.trim() || description.trim() || "Empty (can add later)",
                    editStep: 5,
                  },
                  {
                    label: "Plan Mode",
                    value:
                      planMode === "manual"
                        ? "Manual start"
                        : planMode === "template"
                          ? "CPM template picker after create"
                          : "AI plan generation after create",
                    editStep: 6,
                  },
                ].map((row) => (
                  <div
                    key={row.label}
                    className="flex items-start justify-between gap-4 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-muted-foreground">
                        {row.label}
                      </div>
                      <div className="text-foreground font-medium mt-0.5 break-words">
                        {row.value}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setStep(row.editStep)}
                      className="text-[11px] font-semibold text-primary hover:underline shrink-0 cursor-pointer"
                    >
                      Edit
                    </button>
                  </div>
                ))}
              </div>

              <Alert variant="info">
                <FileText className="w-4 h-4" />
                <AlertDescription className="text-[11px]">
                  Research profile constraints ({intendedOutput}, data: {availableData}, hardware:{" "}
                  {hardwareAccess}, experience: {experienceLevel}) are saved to this project&apos;s
                  SQLite profile. Existing projects and your global Library remain untouched.
                </AlertDescription>
              </Alert>
            </div>
          )}
      </div>
    </Modal>

      <ConfirmDialog
        isOpen={confirmDiscardOpen}
        onClose={() => setConfirmDiscardOpen(false)}
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          resetDraft();
          onClose();
        }}
        title="Discard unsaved project draft?"
        message="This draft has not been saved to your database yet. Leaving now discards all fields you entered."
        confirmLabel="Discard draft"
        cancelLabel="Stay"
        isDestructive={true}
      />
    </>
  );
};
