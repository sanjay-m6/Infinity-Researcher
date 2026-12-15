import React, { Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useApp } from "../../context/AppContext";
import { PageTransition } from "../animation";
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
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { GlobalAiChatDrawer } from "../chat/GlobalAiChatDrawer";

const EmbeddedPdfViewer = React.lazy(() =>
  import("../pdf-viewer/EmbeddedPdfViewer").then((mod) => ({
    default: mod.EmbeddedPdfViewer,
  }))
);

// Feature screens
import { DashboardView } from "../../features/dashboard/DashboardView";
import { LibraryView } from "../../features/library/LibraryView";
import { DownloadsView } from "../../features/downloads/DownloadsView";
import { CollectionsView } from "../../features/collections/CollectionsView";
import { SourcesView } from "../../features/sources/SourcesView";
import { ActivityView } from "../../features/activity/ActivityView";
import { LockScreenView } from "../../features/auth";

const DiscoverView = React.lazy(() =>
  import("../../features/discover/DiscoverView").then((m) => ({
    default: m.DiscoverView,
  }))
);
const SettingsView = React.lazy(() =>
  import("../../features/settings/SettingsView").then((m) => ({
    default: m.SettingsView,
  }))
);
const AiHubView = React.lazy(() =>
  import("../../features/ai-hub/AiHubView").then((m) => ({ default: m.AiHubView }))
);
const ReviewMatrixView = React.lazy(() =>
  import("../../features/review-matrix/ReviewMatrixView").then((m) => ({
    default: m.ReviewMatrixView,
  }))
);
const AiToolsHubView = React.lazy(() =>
  import("../../features/ai-tools/AiToolsHubView").then((m) => ({
    default: m.AiToolsHubView,
  }))
);
const AiToolWorkspaceView = React.lazy(() =>
  import("../../features/ai-tools/AiToolWorkspaceView").then((m) => ({
    default: m.AiToolWorkspaceView,
  }))
);
const AcademicWritingWorkspaceView = React.lazy(() =>
  import("../../features/writing-workspace").then((m) => ({
    default: m.AcademicWritingWorkspaceView,
  }))
);
const CitationCheckerWorkspaceView = React.lazy(() =>
  import("../../features/citation-checker").then((m) => ({
    default: m.CitationCheckerWorkspaceView,
  }))
);
const ReadabilityAnalyzerView = React.lazy(() =>
  import("../../features/readability").then((m) => ({
    default: m.ReadabilityAnalyzerView,
  }))
);
const ResearchIntegrityView = React.lazy(() =>
  import("../../features/integrity").then((m) => ({ default: m.ResearchIntegrityView }))
);
const PrivacySecurityView = React.lazy(() =>
  import("../../features/privacy/PrivacySecurityView").then((m) => ({
    default: m.PrivacySecurityView,
  }))
);
const LiteratureWorkspaceView = React.lazy(() =>
  import("../../features/literature-workspace/LiteratureWorkspaceView").then((m) => ({
    default: m.LiteratureWorkspaceView,
  }))
);
const ProjectsView = React.lazy(() =>
  import("../../features/projects/ProjectsView").then((m) => ({
    default: m.ProjectsView,
  }))
);
const TasksWorkspaceView = React.lazy(() =>
  import("../../features/tasks/TasksWorkspaceView").then((m) => ({
    default: m.TasksWorkspaceView,
  }))
);
const AiDiagnosticsView = React.lazy(() =>
  import("../../features/ai-hub/AiDiagnosticsView").then((m) => ({
    default: m.AiDiagnosticsView,
  }))
);
const PaperOrchestraView = React.lazy(() =>
  import("../../features/paper-orchestra").then((m) => ({
    default: m.PaperOrchestraView,
  }))
);
const PublishGuideView = React.lazy(() =>
  import("../../features/publish-guide").then((m) => ({ default: m.PublishGuideView }))
);

function ScreenLoading() {
  return (
    <div role="status" className="p-6 text-sm text-slate-600 dark:text-slate-300">
      Loading workspace…
    </div>
  );
}

export const AppShell: React.FC = () => {
  const {
    isLocked,
    activeSection,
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

  useEffect(() => {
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

  const renderActiveScreen = () => {
    switch (activeSection) {
      case "dashboard":
        return <DashboardView />;
      case "discover":
        return (
          <Suspense fallback={<ScreenLoading />}>
            <DiscoverView />
          </Suspense>
        );
      case "literature_workspace":
        return <LiteratureWorkspaceView />;
      case "library":
        return <LibraryView />;
      case "paper_comparison":
      case "review_matrix":
        return <ReviewMatrixView />;
      case "research_assistant":
      case "ai_models":
      case "ai_hub":
      case "paper_orchestra":
      case "publish_guide":
        return null;
      case "downloads":
      case "history":
        return <DownloadsView />;
      case "projects":
        return <ProjectsView />;
      case "tasks":
        return <TasksWorkspaceView />;
      case "collections":
        return <CollectionsView />;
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
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-50 dark:bg-[#070b12] text-slate-900 dark:text-slate-100 font-sans antialiased">
      {/* Custom Window Title Bar */}
      <TitleBar />

      {/* Main Workspace (Sidebar + Canvas) */}
      <div className="flex flex-1 min-h-0 w-full overflow-hidden">
        {/* Sidebar Navigation */}
        <Sidebar />

        {/* Main App Canvas */}
        <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
          {/* Top Toolbar */}
          <Toolbar />

          {/* Scrollable View Area */}
          <main
            id="main-content"
            tabIndex={-1}
            className={`flex-1 focus:outline-none ${
              activeSection === "discover" ||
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
                className={`flex-1 h-full w-full flex flex-col min-h-0 ${
                  activeSection === "discover" ? "" : "hidden"
                }`}
              >
                <ErrorBoundary resetKey="discover" sectionName="Discover">
                  <Suspense fallback={<ScreenLoading />}>
                    <DiscoverView />
                  </Suspense>
                </ErrorBoundary>
              </div>
            )}

            {/* PaperOrchestra Synthesis View is persistently kept mounted so background pipeline logs & active run state survive navigation */}
            {hasVisitedPaperOrchestra && (
              <div
                className={`flex-1 h-full w-full flex flex-col min-h-0 ${
                  activeSection === "paper_orchestra" ? "" : "hidden"
                }`}
              >
                <ErrorBoundary resetKey="paper_orchestra" sectionName="Paper Synthesis">
                  <Suspense fallback={<ScreenLoading />}>
                    <PaperOrchestraView />
                  </Suspense>
                </ErrorBoundary>
              </div>
            )}

            {/* Infinity Publish Guide View is persistently kept mounted so background alerts & workspace context survive navigation */}
            {hasVisitedPublishGuide && (
              <div
                className={`flex-1 h-full w-full flex flex-col min-h-0 ${
                  activeSection === "publish_guide" ? "" : "hidden"
                }`}
              >
                <ErrorBoundary resetKey="publish_guide" sectionName="Publish Guide">
                  <Suspense fallback={<ScreenLoading />}>
                    <PublishGuideView />
                  </Suspense>
                </ErrorBoundary>
              </div>
            )}

            {/* AI Workspace & Research Knowledge View is persistently kept mounted so switching tabs never resets reading assistant, chat, or models */}
            {hasVisitedAiHub && (
              <div
                className={`flex-1 h-full w-full flex flex-col min-h-0 ${
                  isAiHubActive ? "" : "hidden"
                }`}
              >
                <ErrorBoundary resetKey="ai_hub" sectionName="AI Workspace">
                  <Suspense fallback={<ScreenLoading />}>
                    <AiHubView />
                  </Suspense>
                </ErrorBoundary>
              </div>
            )}

            {activeSection !== "discover" &&
              activeSection !== "paper_orchestra" &&
              activeSection !== "publish_guide" &&
              !isAiHubActive && (
                <PageTransition
                  routeKey={activeSection}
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
                    <Suspense fallback={<ScreenLoading />}>
                      {renderActiveScreen()}
                    </Suspense>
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
          <div className="fixed inset-0 z-[100] bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
            <div className="w-full h-full max-w-6xl max-h-[96vh] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl overflow-hidden flex flex-col border border-slate-200 dark:border-slate-800">
              <Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                    Loading PDF reader...
                  </div>
                }
              >
                <EmbeddedPdfViewer
                  paperId={readingPaper.id}
                  paperTitle={readingPaper.title}
                  sourceUrl={readingPaper.sourceUrl}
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

      {/* Lock Screen Overlay */}
      {isLocked && <LockScreenView />}
    </div>
  );
};
