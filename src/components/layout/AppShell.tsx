import React, { Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useApp } from "../../context/AppContext";
import { PageTransition, type PageTransitionDirection } from "../animation";
import { Sidebar } from "./Sidebar";
import { Toolbar } from "./Toolbar";
import { TitleBar } from "./TitleBar";
import { BottomBar } from "./BottomBar";
import { ToastContainer } from "../ui/ToastContainer";
import { CommandPalette } from "../ui/CommandPalette";
import { AboutModal } from "../ui/AboutModal";
import { SupportDonationModal } from "../ui/SupportDonationModal";
import { OnboardingWizard } from "../../features/onboarding/OnboardingWizard";
import { FeedbackCenterModal } from "../../features/feedback/FeedbackCenterModal";
import { PaperDetailDrawer } from "../../features/paper-details/PaperDetailDrawer";
import { DesktopLifecycleHost } from "./DesktopLifecycleHost";
import { GlobalOcrHost } from "../ocr/GlobalOcrHost";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { GlobalAiChatDrawer } from "../chat/GlobalAiChatDrawer";

const EmbeddedPdfViewer = React.lazy(() =>
  import("../pdf-viewer/EmbeddedPdfViewer").then((mod) => ({
    default: mod.EmbeddedPdfViewer,
  }))
);

const NAV_SECTION_META: Record<string, { rail: number; order: number }> = {
  // Rail 0: Research
  dashboard: { rail: 0, order: 0 },
  discover: { rail: 0, order: 1 },
  literature_workspace: { rail: 0, order: 2 },
  library: { rail: 0, order: 3 },
  paper_comparison: { rail: 0, order: 4 },
  review_matrix: { rail: 0, order: 4 },
  paper_orchestra: { rail: 0, order: 5 },
  publish_guide: { rail: 0, order: 6 },
  // Rail 1: AI Tools
  ai_tools: { rail: 1, order: 0 },
  ai_writing_detector: { rail: 1, order: 1 },
  plagiarism_checker: { rail: 1, order: 2 },
  ai_humanizer: { rail: 1, order: 3 },
  academic_writing_assistant: { rail: 1, order: 4 },
  paraphrasing_tool: { rail: 1, order: 5 },
  citation_checker: { rail: 1, order: 6 },
  readability_analyzer: { rail: 1, order: 7 },
  research_integrity: { rail: 1, order: 8 },
  // Rail 2: Workspace
  projects: { rail: 2, order: 0 },
  tasks: { rail: 2, order: 1 },
  collections: { rail: 2, order: 2 },
  sticky_notes: { rail: 2, order: 3 },
  history: { rail: 2, order: 4 },
  downloads: { rail: 2, order: 4 },
  activity: { rail: 2, order: 4 },
  // Rail 3: System
  ai_models: { rail: 3, order: 0 },
  ai_hub: { rail: 3, order: 0 },
  research_assistant: { rail: 3, order: 0 },
  ai_diagnostics: { rail: 3, order: 1 },
  sources: { rail: 3, order: 2 },
  settings: { rail: 3, order: 3 },
  privacy_security: { rail: 3, order: 4 },
};

function getTransitionDirection(
  prevSection: string,
  nextSection: string
): PageTransitionDirection {
  const prev = NAV_SECTION_META[prevSection];
  const next = NAV_SECTION_META[nextSection];
  if (!prev || !next) return "forward";
  if (prev.rail !== next.rail) {
    return next.rail > prev.rail ? "rail-forward" : "rail-back";
  }
  return next.order >= prev.order ? "forward" : "back";
}

// Feature screens
import { DashboardView } from "../../features/dashboard/DashboardView";
import { DiscoverView } from "../../features/discover/DiscoverView";
import { LibraryView } from "../../features/library/LibraryView";
import { DownloadsView } from "../../features/downloads/DownloadsView";
import { HistoryActivityView } from "../../features/activity/HistoryActivityView";
import { ProjectContextBar } from "../../features/projects/ProjectContextBar";
import { CollectionsView } from "../../features/collections/CollectionsView";
import { StickyNotesView } from "../../features/sticky-notes";
import { SourcesView } from "../../features/sources/SourcesView";
import { ActivityView } from "../../features/activity/ActivityView";
import { SettingsView } from "../../features/settings/SettingsView";
import { AiHubView } from "../../features/ai-hub/AiHubView";
import { ReviewMatrixView } from "../../features/review-matrix/ReviewMatrixView";
import { AiToolsHubView } from "../../features/ai-tools/AiToolsHubView";
import { AiToolWorkspaceView } from "../../features/ai-tools/AiToolWorkspaceView";
import { AcademicWritingWorkspaceView } from "../../features/writing-workspace";
import { CitationCheckerWorkspaceView } from "../../features/citation-checker";
import { ReadabilityAnalyzerView } from "../../features/readability";
import { ResearchIntegrityView } from "../../features/integrity";
import { PrivacySecurityView } from "../../features/privacy/PrivacySecurityView";
import { LiteratureWorkspaceView } from "../../features/literature-workspace/LiteratureWorkspaceView";
import { LockScreenView } from "../../features/auth";
import { ProjectsView } from "../../features/projects/ProjectsView";
import { TasksWorkspaceView } from "../../features/tasks/TasksWorkspaceView";
import { AiDiagnosticsView } from "../../features/ai-hub/AiDiagnosticsView";
import { PaperOrchestraView } from "../../features/paper-orchestra";
import { PublishGuideView } from "../../features/publish-guide";

export const AppShell: React.FC = () => {
  const {
    isLocked,
    activeSection,
    setActiveSection,
    activeProjectContext,
    papers,
    readingPaper,
    setReadingPaper,
    isAboutModalOpen,
    setIsAboutModalOpen,
    isDonationModalOpen,
    setIsDonationModalOpen,
    isOnboardingOpen,
    setIsOnboardingOpen,
    isFeedbackCenterOpen,
    setIsFeedbackCenterOpen,
    feedbackCategory,
    showToast,
  } = useApp();
  const [hasVisitedDiscover, setHasVisitedDiscover] = useState(
    activeSection === "discover"
  );
  const isAiHubActive =
    activeSection === "ai_hub" ||
    activeSection === "research_assistant" ||
    activeSection === "ai_models";
  const [hasVisitedAiHub, setHasVisitedAiHub] = useState(isAiHubActive);
  const [hasVisitedPaperOrchestra, setHasVisitedPaperOrchestra] = useState(
    activeSection === "paper_orchestra"
  );
  const [hasVisitedPublishGuide, setHasVisitedPublishGuide] = useState(
    activeSection === "publish_guide"
  );
  const prevSectionRef = useRef<string>(activeSection);
  const [transitionDirection, setTransitionDirection] =
    useState<PageTransitionDirection>("forward");

  useEffect(() => {
    const prev = prevSectionRef.current;
    if (prev !== activeSection) {
      setTransitionDirection(getTransitionDirection(prev, activeSection));
      prevSectionRef.current = activeSection;
    }
    if (activeSection === "discover") {
      setHasVisitedDiscover(true);
    }
    if (isAiHubActive) {
      setHasVisitedAiHub(true);
    }
    if (activeSection === "paper_orchestra") {
      setHasVisitedPaperOrchestra(true);
    }
    if (activeSection === "publish_guide") {
      setHasVisitedPublishGuide(true);
    }
  }, [activeSection, isAiHubActive]);

  const activePageEnterClass = {
    forward: "motion-page-enter-forward",
    back: "motion-page-enter-back",
    "rail-forward": "motion-page-enter-rail-forward",
    "rail-back": "motion-page-enter-rail-back",
  }[transitionDirection];

  const renderActiveScreen = () => {
    switch (activeSection) {
      case "dashboard":
        return <DashboardView />;
      case "discover":
        return <DiscoverView />;
      case "literature_workspace":
        return <LiteratureWorkspaceView />;
      case "library":
        return <LibraryView />;
      case "paper_comparison":
      case "review_matrix":
        return (
          <ReviewMatrixView
            onNotify={showToast}
            onNavigateToDiscoverPdf={(paperId, pageNumber) => {
              const found = papers.find((p) => p.id === paperId);
              if (found) {
                setReadingPaper({
                  id: found.id,
                  title: found.title,
                  sourceUrl: found.pdfUrl || found.landingUrl,
                  targetPage: pageNumber,
                });
              } else {
                setReadingPaper({
                  id: paperId,
                  title: "Paper Document",
                  targetPage: pageNumber,
                });
              }
            }}
            onSendProposalToOrchestra={(title, markdown) => {
              try {
                localStorage.setItem(
                  "paper_orchestra_proposal_handoff_v1",
                  JSON.stringify({ title, markdown })
                );
              } catch {
                // ignore storage quota errors
              }
              setHasVisitedPaperOrchestra(true);
              setActiveSection("paper_orchestra");
              window.dispatchEvent(
                new CustomEvent("paper-orchestra:load-proposal", {
                  detail: { title, markdown },
                })
              );
              showToast(`Loaded "${title}" into Paper Synthesis studio`, "success");
            }}
          />
        );
      case "research_assistant":
      case "ai_models":
      case "ai_hub":
      case "paper_orchestra":
      case "publish_guide":
        return null;
      case "downloads":
        return <DownloadsView />;
      case "history":
        return <HistoryActivityView initialTab="downloads" />;
      case "projects":
        return <ProjectsView />;
      case "tasks":
        return <TasksWorkspaceView />;
      case "collections":
        return <CollectionsView />;
      case "sticky_notes":
        return <StickyNotesView />;
      case "sources":
        return <SourcesView />;
      case "activity":
        return <ActivityView />;
      case "ai_diagnostics":
        return <AiDiagnosticsView />;
      case "ai_tools":
        return <AiToolsHubView />;
      case "ai_humanizer":
      case "academic_writing_assistant":
      case "paraphrasing_tool":
        return <AcademicWritingWorkspaceView toolId={activeSection} />;
      case "citation_checker":
        return <CitationCheckerWorkspaceView />;
      case "readability_analyzer":
        return <ReadabilityAnalyzerView />;
      case "research_integrity":
        return <ResearchIntegrityView />;
      case "ai_writing_detector":
      case "plagiarism_checker":
        return <AiToolWorkspaceView toolId={activeSection} />;
      case "settings":
        return <SettingsView />;
      case "privacy_security":
        return <PrivacySecurityView />;
      default:
        return <DashboardView />;
    }
  };

  return (
    <div className="flex flex-col h-full w-full min-w-0 min-h-0 overflow-hidden bg-background text-foreground font-sans antialiased">
      {/* Custom Window Title Bar */}
      <TitleBar />

      {/* Main Workspace (Sidebar + Canvas) */}
      <div className="flex flex-1 min-h-0 min-w-0 w-full overflow-hidden">
        {/* Sidebar Navigation */}
        <Sidebar />

        {/* Main App Canvas */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-hidden">
          {/* Top Toolbar */}
          <Toolbar />

          {/* Persistent Frame 3 Project Context Bar when navigating scoped or global engines from a project */}
          {activeProjectContext && activeSection !== "projects" && (
            <ProjectContextBar
              isProjectScoped={
                activeSection === "literature_workspace" ||
                activeSection === "review_matrix" ||
                activeSection === "paper_comparison" ||
                activeSection === "academic_writing_assistant" ||
                activeSection === "ai_humanizer" ||
                activeSection === "paraphrasing_tool" ||
                activeSection === "citation_checker" ||
                activeSection === "readability_analyzer" ||
                activeSection === "research_integrity"
              }
              isGlobalWorkspaceWarning={
                activeSection === "discover" ||
                activeSection === "paper_orchestra" ||
                activeSection === "ai_writing_detector" ||
                activeSection === "plagiarism_checker" ||
                activeSection === "publish_guide"
              }
              warningText={
                activeSection === "discover"
                  ? "Search session is shared globally; link results explicitly to this project."
                  : activeSection === "paper_orchestra"
                    ? "Pipeline runs and artifacts remain global; keep one draft active per run."
                    : activeSection === "publish_guide"
                      ? "Venue directory and monitors are global; use Publish → Submission Tracker inside your project for isolated editorial records."
                      : activeSection === "literature_workspace" ||
                        activeSection === "review_matrix" ||
                        activeSection === "paper_comparison"
                        ? "Workspaces and sections created here are scoped to this project (legacy global records stay preserved outside project filters)."
                        : activeSection === "academic_writing_assistant" ||
                          activeSection === "ai_humanizer" ||
                          activeSection === "paraphrasing_tool"
                          ? "Writing sessions and saved revisions are scoped to this project."
                          : activeSection === "citation_checker" ||
                            activeSection === "readability_analyzer" ||
                            activeSection === "research_integrity"
                            ? "New audits and reports are scoped to this project in SQLite."
                            : "This tool runs on shared global context."
              }
            />
          )}

          {/* Scrollable View Area */}
          <main
            id="main-content"
            tabIndex={-1}
            className={`relative flex-1 min-w-0 min-h-0 focus:outline-none ${activeSection === "discover" ||
                activeSection === "review_matrix" ||
                activeSection === "paper_comparison" ||
                activeSection === "literature_workspace" ||
                activeSection === "paper_orchestra" ||
                activeSection === "publish_guide" ||
                isAiHubActive
                ? "overflow-hidden p-0 flex flex-col h-full w-full"
                : "overflow-y-auto px-6 py-6 sm:px-8 sm:py-8"
              }`}
          >
            {/* Discover View is persistently kept mounted once visited so switching tabs never resets query, results, streaming jobs, or PDF state */}
            {hasVisitedDiscover && (
              <div
                className={`flex-1 h-full w-full flex flex-col min-h-0 ${activeSection === "discover" ? activePageEnterClass : "hidden"
                  }`}
              >
                <ErrorBoundary resetKey="discover" sectionName="Discover">
                  <DiscoverView />
                </ErrorBoundary>
              </div>
            )}

            {/* PaperOrchestra Synthesis View is persistently kept mounted so background pipeline logs & active run state survive navigation */}
            {hasVisitedPaperOrchestra && (
              <div
                className={`flex-1 h-full w-full flex flex-col min-h-0 ${activeSection === "paper_orchestra" ? activePageEnterClass : "hidden"
                  }`}
              >
                <ErrorBoundary resetKey="paper_orchestra" sectionName="Paper Synthesis">
                  <PaperOrchestraView />
                </ErrorBoundary>
              </div>
            )}

            {/* Infinity Publish Guide View is persistently kept mounted so background alerts & workspace context survive navigation */}
            {hasVisitedPublishGuide && (
              <div
                className={`flex-1 h-full w-full flex flex-col min-h-0 ${activeSection === "publish_guide" ? activePageEnterClass : "hidden"
                  }`}
              >
                <ErrorBoundary resetKey="publish_guide" sectionName="Publish Guide">
                  <PublishGuideView />
                </ErrorBoundary>
              </div>
            )}

            {/* AI Workspace & Research Knowledge View is persistently kept mounted so switching tabs never resets reading assistant, chat, or models */}
            {hasVisitedAiHub && (
              <div
                className={`flex-1 h-full w-full min-w-0 min-h-0 flex flex-col ${isAiHubActive ? activePageEnterClass : "hidden"
                  }`}
              >
                <ErrorBoundary resetKey="ai_hub" sectionName="AI Workspace">
                  <AiHubView />
                </ErrorBoundary>
              </div>
            )}

            {activeSection !== "discover" &&
              activeSection !== "paper_orchestra" &&
              activeSection !== "publish_guide" &&
              !isAiHubActive && (
                <PageTransition
                  routeKey={activeSection}
                  direction={transitionDirection}
                  optOut={
                    activeSection === "review_matrix" ||
                    activeSection === "paper_comparison" ||
                    activeSection === "literature_workspace"
                  }
                  className={
                    activeSection === "review_matrix" ||
                      activeSection === "paper_comparison" ||
                      activeSection === "literature_workspace"
                      ? "flex-1 h-full w-full flex flex-col min-h-0 overflow-hidden"
                      : "max-w-7xl mx-auto w-full"
                  }
                >
                  <ErrorBoundary
                    resetKey={activeSection}
                    sectionName={activeSection.replace(/_/g, " ")}
                  >
                    {renderActiveScreen()}
                  </ErrorBoundary>
                </PageTransition>
              )}
          </main>
        </div>
      </div>

      {/* Modern Status Bottom Bar */}
      <BottomBar />

      {/* Global AI Chat Drawer with Interactive LiveOrb */}
      <GlobalAiChatDrawer />

      {/* Slide-over Paper Details Drawer */}
      <PaperDetailDrawer />

      {/* Embedded PDF Workspace Modal/Panel */}
      {readingPaper &&
        createPortal(
          <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4 sm:p-6">
            <div className="w-full h-full max-w-6xl max-h-[96vh] bg-card rounded-xl shadow-lg dark:shadow-none overflow-hidden flex flex-col border border-border">
              <Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground">
                    Loading PDF reader...
                  </div>
                }
              >
                <EmbeddedPdfViewer
                  paperId={readingPaper.id}
                  paperTitle={readingPaper.title}
                  sourceUrl={readingPaper.sourceUrl}
                  targetPage={readingPaper.targetPage}
                  onClose={() => setReadingPaper(null)}
                />
              </Suspense>
            </div>
          </div>,
          document.body
        )}

      {/* Floating Notifications */}
      <ToastContainer />

      {/* Ctrl+K Quick Command Palette */}
      <CommandPalette />

      {/* About Infinity Researcher Dialog */}
      <AboutModal isOpen={isAboutModalOpen} onClose={() => setIsAboutModalOpen(false)} />

      {/* Support & Donation Dialog */}
      <SupportDonationModal
        isOpen={isDonationModalOpen}
        onClose={() => setIsDonationModalOpen(false)}
      />

      {/* Dynamic First-Run Onboarding Wizard */}
      <OnboardingWizard
        isOpen={isOnboardingOpen}
        onClose={() => setIsOnboardingOpen(false)}
        onComplete={() => setIsOnboardingOpen(false)}
      />

      {/* GitHub Bug Reporting & Feature Request Center */}
      <FeedbackCenterModal
        isOpen={isFeedbackCenterOpen}
        onClose={() => setIsFeedbackCenterOpen(false)}
        initialCategory={feedbackCategory}
      />

      {/* Desktop Close Alert & System Tray Event Host */}
      <DesktopLifecycleHost />

      {/* Global Hybrid PDF OCR Canvas Bridge & Telemetry Host */}
      <GlobalOcrHost />

      {/* Lock Screen Overlay */}
      {isLocked && <LockScreenView />}
    </div>
  );
};
