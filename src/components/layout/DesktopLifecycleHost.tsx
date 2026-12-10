import React, { useEffect, useState } from "react";
import { useApp } from "../../context/AppContext";
import {
  hideWindowToTray,
  quitApplication,
  setCloseBehavior,
  type ActiveBackgroundTasksSummary,
  type CloseRequestedPayload,
} from "../../lib/desktop-api";
import { CloseConfirmModal } from "../ui/CloseConfirmModal";

const EMPTY_TASKS: ActiveBackgroundTasksSummary = {
  total_active: 0,
  active_downloads: 0,
  active_pipelines: 0,
  active_crawls: 0,
  local_ai_running: false,
  descriptions: [],
};

export const DesktopLifecycleHost: React.FC = () => {
  const { isTauri, showToast, setActiveSection, user } = useApp();
  const [closePromptOpen, setClosePromptOpen] = useState(false);
  const [activeTasks, setActiveTasks] = useState<ActiveBackgroundTasksSummary>(EMPTY_TASKS);

  useEffect(() => {
    if (!isTauri) return;

    let mounted = true;
    const unlisteners: Array<() => void> = [];

    void import("@tauri-apps/api/event")
      .then(async ({ listen }) => {
        if (!mounted) return;

        const unlistenClose = await listen<CloseRequestedPayload>(
          "app:close-requested",
          (event) => {
            if (!mounted) return;
            setActiveTasks(event.payload?.active_tasks ?? EMPTY_TASKS);
            setClosePromptOpen(true);
          }
        );
        if (mounted) {
          unlisteners.push(unlistenClose);
        } else {
          unlistenClose();
        }

        const unlistenTray = await listen("app:minimized-to-tray", () => {
          if (!mounted) return;
          showToast(
            "Infinity Researcher moved to the system tray. Click the tray icon to reopen.",
            "info"
          );
        });
        if (mounted) {
          unlisteners.push(unlistenTray);
        } else {
          unlistenTray();
        }

        const unlistenUpdates = await listen("app:open-updates", () => {
          if (!mounted) return;
          if (user) {
            setActiveSection("settings");
          }
        });
        if (mounted) {
          unlisteners.push(unlistenUpdates);
        } else {
          unlistenUpdates();
        }
      })
      .catch(() => {
        // Non-Tauri browser preview
      });

    return () => {
      mounted = false;
      for (const fn of unlisteners) {
        fn();
      }
    };
  }, [isTauri, showToast, setActiveSection, user]);

  const handleMinimizeToTray = async (rememberChoice: boolean) => {
    if (rememberChoice) {
      await setCloseBehavior("minimize_to_tray").catch(() => {});
    }
    setClosePromptOpen(false);
    await hideWindowToTray();
  };

  const handleQuit = async (rememberChoice: boolean) => {
    if (rememberChoice) {
      await setCloseBehavior("exit").catch(() => {});
    }
    setClosePromptOpen(false);
    await quitApplication();
  };

  return (
    <CloseConfirmModal
      isOpen={closePromptOpen}
      activeTasks={activeTasks}
      onCancel={() => setClosePromptOpen(false)}
      onMinimizeToTray={handleMinimizeToTray}
      onQuit={handleQuit}
    />
  );
};
