import React, { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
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
import { isTauriEnvironment } from "../lib/tauri-bridge";

export interface AppProps {
  initialPapers?: Paper[];
  initialCollections?: Collection[];
  initialJobs?: DownloadJob[];
  initialActivity?: ActivityEvent[];
  initialUser?: User | null;
}

const MainAppContent: React.FC = () => {
  const { user, isSessionLoading, isAboutModalOpen, setIsAboutModalOpen } = useApp();
  const readySignaledRef = useRef(false);

  useEffect(() => {
    if (isSessionLoading || readySignaledRef.current || !isTauriEnvironment()) {
      return;
    }

    let raf = 0;
    let fallbackTimer = 0;
    const notifyReady = () => {
      if (readySignaledRef.current) return;
      readySignaledRef.current = true;
      window.clearTimeout(fallbackTimer);
      cancelAnimationFrame(raf);
      void invoke<void>("app_frontend_ready").catch(() => {});
    };

    raf = requestAnimationFrame(notifyReady);
    // Windows WebView2 can pause requestAnimationFrame while a window is hidden (visible: false).
    fallbackTimer = window.setTimeout(notifyReady, 60);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(fallbackTimer);
    };
  }, [isSessionLoading]);

  if (isSessionLoading) {
    // Keep the hidden main window cleanly matched to the active theme while the native
    // splash window tracks real initialization progress and session restoration.
    return <div className="h-screen w-screen bg-background" aria-hidden="true" />;
  }

  if (!user) {
    return (
      <div
        key="shell-auth"
        className="motion-shell-enter flex flex-col h-screen w-screen overflow-hidden bg-background text-foreground font-sans antialiased selection:bg-primary/20"
      >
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
  return (
    <div key="shell-app" className="motion-shell-enter h-full w-full">
      <AppShell />
    </div>
  );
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
