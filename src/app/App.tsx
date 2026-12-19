import React from "react";
import { AppProvider, useApp } from "../context/AppContext";
import { AppShell } from "../components/layout/AppShell";
import { AuthView } from "../features/auth";
import { TitleBar } from "../components/layout/TitleBar";
import { DesktopLifecycleHost } from "../components/layout/DesktopLifecycleHost";
import { ToastContainer } from "../components/ui/ToastContainer";
import { AboutModal } from "../components/ui/AboutModal";
import { ErrorBoundary } from "../components/ui/ErrorBoundary";
import { ThemeProvider } from "../components/theme/ThemeProvider";
import { ReducedMotionProvider } from "../components/animation";
import { Paper, Collection, DownloadJob, ActivityEvent } from "../types/domain";
import { User } from "../lib/desktop-api";
import applicationIcon from "../assets/application.png";

export interface AppProps {
  initialPapers?: Paper[];
  initialCollections?: Collection[];
  initialJobs?: DownloadJob[];
  initialActivity?: ActivityEvent[];
  initialUser?: User | null;
}

const MainAppContent: React.FC = () => {
  const { user, isSessionLoading, isAboutModalOpen, setIsAboutModalOpen } = useApp();

  if (isSessionLoading) {
    return (
      <div className="flex flex-col h-screen w-screen overflow-hidden bg-background text-foreground font-sans antialiased">
        <TitleBar />
        <main
          role="status"
          aria-live="polite"
          aria-label="Restoring Infinity Researcher session"
          className="flex-1 grid place-items-center p-6"
        >
          <div className="w-full max-w-[440px] rounded-2xl border border-border bg-card p-7 shadow-sm dark:shadow-none">
            <div className="flex items-center gap-4">
              <div className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-xl border border-border bg-background p-2">
                <img
                  src={applicationIcon}
                  alt=""
                  width={36}
                  height={36}
                  className="h-9 w-9 object-contain"
                />
              </div>
              <div className="min-w-0">
                <h1 className="text-[20px] font-semibold leading-tight tracking-[-0.02em] text-foreground">
                  Infinity Researcher
                </h1>
                <p className="mt-1 text-[13px] font-normal leading-snug text-muted-foreground">
                  Discover. Understand. Research.
                </p>
              </div>
            </div>
            <div className="mt-7">
              <div
                aria-hidden="true"
                className="relative h-[2px] w-full overflow-hidden rounded-[2px] bg-border"
              >
                <div className="ir-boot-bar" />
              </div>
              <div className="mt-3 flex items-center justify-between gap-3 text-xs text-muted-foreground">
                <span>Restoring session</span>
                <span className="font-mono text-[11px] tabular-nums">
                  v0.2.1 · Local
                </span>
              </div>
            </div>
          </div>
        </main>
        <DesktopLifecycleHost />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex flex-col h-screen w-screen overflow-hidden bg-background text-foreground font-sans antialiased selection:bg-primary/20">
        <TitleBar />
        <div className="flex-1 overflow-hidden relative">
          <AuthView />
        </div>
        <AboutModal
          isOpen={isAboutModalOpen}
          onClose={() => setIsAboutModalOpen(false)}
        />
        <ToastContainer />
        <DesktopLifecycleHost />
      </div>
    );
  }
  return <AppShell />;
};

export const App: React.FC<AppProps> = ({
  initialPapers,
  initialCollections,
  initialJobs,
  initialActivity,
  initialUser,
}) => {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ReducedMotionProvider>
          <AppProvider
            initialPapers={initialPapers}
            initialCollections={initialCollections}
            initialJobs={initialJobs}
            initialActivity={initialActivity}
            initialUser={initialUser}
          >
            <MainAppContent />
          </AppProvider>
        </ReducedMotionProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
};

export default App;
