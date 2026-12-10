import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { CloseConfirmModal } from "../components/ui/CloseConfirmModal";
import { ErrorBoundary } from "../components/ui/ErrorBoundary";
import { SettingsView } from "../features/settings/SettingsView";
import { AppProvider } from "../context/AppContext";
import * as desktopApi from "../lib/desktop-api";

describe("CloseConfirmModal — Native Dialog & Tray Flow", () => {
  it("renders active background tasks warning and remembers tray minimization choice", async () => {
    const onCancel = vi.fn();
    const onMinimize = vi.fn();
    const onQuit = vi.fn();

    render(
      <CloseConfirmModal
        isOpen={true}
        activeTasks={{
          total_active: 2,
          active_downloads: 1,
          active_pipelines: 1,
          active_crawls: 0,
          local_ai_running: false,
          descriptions: [
            "1 active PaperOrchestra synthesis pipeline",
            "1 PDF download in progress",
          ],
        }}
        onCancel={onCancel}
        onMinimizeToTray={onMinimize}
        onQuit={onQuit}
      />
    );

    expect(
      screen.getByRole("heading", { name: /Close Infinity Researcher\?/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/2 background tasks are currently active/i)).toBeInTheDocument();
    expect(
      screen.getByText(/1 active PaperOrchestra synthesis pipeline/i)
    ).toBeInTheDocument();

    const rememberCheckbox = screen.getByLabelText(/Remember this choice/i);
    fireEvent.click(rememberCheckbox);

    fireEvent.click(screen.getByRole("button", { name: /Minimize to Tray/i }));
    await waitFor(() => {
      expect(onMinimize).toHaveBeenCalledWith(true);
    });
  });

  it("invokes quit handler without remember when unchecked", async () => {
    const onCancel = vi.fn();
    const onMinimize = vi.fn();
    const onQuit = vi.fn();

    render(
      <CloseConfirmModal
        isOpen={true}
        activeTasks={{
          total_active: 0,
          active_downloads: 0,
          active_pipelines: 0,
          active_crawls: 0,
          local_ai_running: false,
          descriptions: [],
        }}
        onCancel={onCancel}
        onMinimizeToTray={onMinimize}
        onQuit={onQuit}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Quit App/i }));
    await waitFor(() => {
      expect(onQuit).toHaveBeenCalledWith(false);
    });
  });
});

describe("SettingsView — System Tray, Close Alert & Auto-Start", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("renders system tray, close alert, and autostart controls and persists updates", async () => {
    const setCloseSpy = vi
      .spyOn(desktopApi, "setCloseBehavior")
      .mockResolvedValue("minimize_to_tray");
    const setAutoSpy = vi
      .spyOn(desktopApi, "setAutostartEnabled")
      .mockResolvedValue(true);
    const setMinSpy = vi
      .spyOn(desktopApi, "setStartMinimizedToTray")
      .mockResolvedValue(true);

    render(
      <AppProvider>
        <SettingsView />
      </AppProvider>
    );

    expect(
      screen.getByText(/System Tray, Close Alert & Auto-Start/i)
    ).toBeInTheDocument();

    const closeSelect = screen.getByLabelText(/When Closing Window/i);
    fireEvent.change(closeSelect, { target: { value: "minimize_to_tray" } });
    await waitFor(() => {
      expect(setCloseSpy).toHaveBeenCalledWith("minimize_to_tray");
    });

    const autostartToggle = screen.getByLabelText(/Launch at System Startup/i);
    fireEvent.click(autostartToggle);
    await waitFor(() => {
      expect(setAutoSpy).toHaveBeenCalledWith(true);
    });

    const startMinToggle = screen.getByLabelText(/Start Minimized in System Tray/i);
    fireEvent.click(startMinToggle);
    await waitFor(() => {
      expect(setMinSpy).toHaveBeenCalledWith(true);
    });
  });
});

describe("ErrorBoundary — Section-Scoped Recovery", () => {
  it("recovers automatically when resetKey changes after an error", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const ProblemChild: React.FC<{ shouldThrow: boolean }> = ({ shouldThrow }) => {
      if (shouldThrow) {
        throw new Error("Simulated section crash");
      }
      return <div>Healthy Workspace Section</div>;
    };

    const { rerender } = render(
      <ErrorBoundary resetKey="tab-a" sectionName="Discover">
        <ProblemChild shouldThrow={true} />
      </ErrorBoundary>
    );

    expect(screen.getByText(/Issue in Discover panel/i)).toBeInTheDocument();
    expect(screen.getByText(/Simulated section crash/i)).toBeInTheDocument();

    rerender(
      <ErrorBoundary resetKey="tab-b" sectionName="Library">
        <ProblemChild shouldThrow={false} />
      </ErrorBoundary>
    );

    expect(screen.getByText("Healthy Workspace Section")).toBeInTheDocument();
    consoleSpy.mockRestore();
  });
});
