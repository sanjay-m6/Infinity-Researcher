import React, { useState, useEffect } from "react";
import { useApp } from "../../context/AppContext";
import { useTheme } from "../../hooks/useTheme";
import {
  minimizeWindow,
  toggleMaximizeWindow,
  closeWindow,
  isWindowMaximized,
  startDraggingWindow,
  openExternalUrl,
} from "../../lib/desktop-api";
import applicationIcon from "../../assets/application.png";
import { Minus, Square, Copy, X, ShieldCheck, Sun, Moon } from "lucide-react";
import { AppIcon } from "../icons/AppIcon";
import { GithubIcon } from "../ui/GithubIcon";

export const TitleBar: React.FC = () => {
  const { isTauri, setIsAboutModalOpen, activeSection, user, backendHealth } = useApp();
  const { resolvedTheme, toggleTheme } = useTheme();
  const [isMaximized, setIsMaximized] = useState(false);
  const isHealthy = backendHealth?.status === "healthy";

  useEffect(() => {
    if (!isTauri) return;

    let isMounted = true;
    let resizeTimeout: ReturnType<typeof setTimeout> | undefined;
    let unlistenResize: (() => void) | undefined;

    const checkMaximized = async () => {
      try {
        const max = await isWindowMaximized();
        if (isMounted) setIsMaximized(max);
      } catch {
        // Ignored in non-tauri or initial mount
      }
    };

    void checkMaximized();

    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) =>
        getCurrentWindow().onResized(() => {
          clearTimeout(resizeTimeout);
          resizeTimeout = setTimeout(() => {
            void checkMaximized();
          }, 120);
        })
      )
      .then((unlisten) => {
        if (isMounted) {
          unlistenResize = unlisten;
        } else {
          unlisten();
        }
      })
      .catch(() => {
        // Fallback silently in preview environments
      });

    return () => {
      isMounted = false;
      clearTimeout(resizeTimeout);
      unlistenResize?.();
    };
  }, [isTauri]);

  const handleMinimize = async () => {
    await minimizeWindow();
  };

  const handleToggleMaximize = async () => {
    const nextState = await toggleMaximizeWindow();
    setIsMaximized(nextState);
  };

  const handleClose = async () => {
    await closeWindow();
  };

  const handleTitleBarMouseDown = async (e: React.MouseEvent) => {
    if (
      e.button === 0 &&
      (e.target as HTMLElement).closest("button, a, input, select") === null
    ) {
      if (isTauri) {
        try {
          await startDraggingWindow();
        } catch {
          try {
            const { getCurrentWindow } = await import("@tauri-apps/api/window");
            await getCurrentWindow().startDragging();
          } catch {
            // Ignored
          }
        }
      }
    }
  };

  return (
    <header
      aria-label="Window title bar"
      data-tauri-drag-region
      onMouseDown={handleTitleBarMouseDown}
      onDoubleClick={handleToggleMaximize}
      className="h-9 w-full bg-surface-muted border-b border-border text-foreground flex items-center justify-between select-none z-40 shrink-0 text-xs px-2 transition-colors duration-150"
    >
      {/* Left: App Logo & Title (Draggable region + click for About dialog) */}
      <div data-tauri-drag-region className="flex items-center gap-2 px-1 py-1">
        <button
          type="button"
          onClick={() => setIsAboutModalOpen(true)}
          title="Infinity Researcher — Discover. Understand. Research. Created by Sanjay (Infinity Web Technology)"
          className="flex items-center gap-2 group cursor-pointer"
        >
          <div className="w-5 h-5 shrink-0 flex items-center justify-center">
            <img
              src={applicationIcon}
              alt="Infinity Researcher"
              className="w-full h-full object-contain"
            />
          </div>
          <span
            data-tauri-drag-region
            className="font-semibold text-foreground tracking-tight text-xs group-hover:text-primary transition-colors"
          >
            Infinity Researcher
          </span>
        </button>
        <span
          className={`hidden sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium border ${
            !user && isHealthy
              ? "bg-success-muted text-success border-success/25"
              : "bg-card text-muted-foreground border-border"
          }`}
        >
          {!user ? (
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isHealthy ? "bg-success" : "bg-muted-foreground"
              }`}
            />
          ) : (
            <AppIcon
              icon={ShieldCheck}
              size="xs"
              className="text-muted-foreground"
            />
          )}
          <span>Local Core</span>
        </span>
      </div>

      {/* Center: Draggable region showing active section when signed in */}
      <div
        data-tauri-drag-region
        className="flex-1 flex items-center justify-center px-4 text-center select-none"
      >
        {user && (
          <span
            data-tauri-drag-region
            className="text-xs font-normal text-muted-foreground capitalize"
          >
            {activeSection.replace(/_/g, " ")}
          </span>
        )}
      </div>

      {/* Right: Window Control Buttons (Auth screen retains quick theme & repo shortcuts) */}
      <div className="flex items-center h-full">
        {!user && (
          <>
            <button
              type="button"
              onClick={toggleTheme}
              className="p-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer mr-0.5"
              title={
                resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"
              }
              aria-label="Toggle theme"
            >
              {resolvedTheme === "dark" ? (
                <Sun className="w-3.5 h-3.5" strokeWidth={1.5} />
              ) : (
                <Moon className="w-3.5 h-3.5" strokeWidth={1.5} />
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                void openExternalUrl("https://github.com/sanjay-m6/Infinity-Researcher")
              }
              className="p-1.5 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer mr-1"
              title="Open GitHub Repository (sanjay-m6/Infinity-Researcher)"
            >
              <GithubIcon className="w-3.5 h-3.5" />
            </button>
          </>
        )}

        {/* Window controls */}
        <div className="flex items-center h-full">
          {/* Minimize */}
          <button
            type="button"
            onClick={handleMinimize}
            aria-label="Minimize window"
            title="Minimize"
            className="w-10 h-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
          >
            <AppIcon icon={Minus} size="sm" />
          </button>

          {/* Maximize / Restore */}
          <button
            type="button"
            onClick={handleToggleMaximize}
            aria-label={isMaximized ? "Restore window" : "Maximize window"}
            title={isMaximized ? "Restore" : "Maximize"}
            className="w-10 h-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
          >
            <AppIcon
              icon={isMaximized ? Copy : Square}
              size="xs"
              className={isMaximized ? "rotate-180" : ""}
            />
          </button>

          {/* Close */}
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close window"
            title="Close"
            className="w-10 h-full flex items-center justify-center text-muted-foreground hover:text-destructive-foreground hover:bg-destructive transition-colors cursor-pointer"
          >
            <AppIcon icon={X} size="sm" />
          </button>
        </div>
      </div>
    </header>
  );
};
