import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, MonitorDown, Power, ShieldAlert, X } from "lucide-react";
import type { ActiveBackgroundTasksSummary } from "../../lib/desktop-api";

export interface CloseConfirmModalProps {
  isOpen: boolean;
  activeTasks: ActiveBackgroundTasksSummary;
  onCancel: () => void;
  onMinimizeToTray: (rememberChoice: boolean) => Promise<void> | void;
  onQuit: (rememberChoice: boolean) => Promise<void> | void;
}

export const CloseConfirmModal: React.FC<CloseConfirmModalProps> = ({
  isOpen,
  activeTasks,
  onCancel,
  onMinimizeToTray,
  onQuit,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [rememberChoice, setRememberChoice] = useState(false);
  const [isBusy, setIsBusy] = useState<"tray" | "quit" | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      setIsBusy(null);
      setRememberChoice(false);
      if (typeof dialog.showModal === "function") {
        if (!dialog.open) {
          try {
            dialog.showModal();
          } catch {
            dialog.setAttribute("open", "");
          }
        }
      } else {
        dialog.setAttribute("open", "");
      }
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
      dialog.returnValue = "";
    }
  }, [isOpen]);

  const handleCloseEvent = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = "";
    }
    if (isOpen && !isBusy) {
      onCancel();
    }
  };

  const handleMinimize = async () => {
    if (isBusy) return;
    setIsBusy("tray");
    try {
      await onMinimizeToTray(rememberChoice);
    } finally {
      setIsBusy(null);
    }
  };

  const handleQuit = async () => {
    if (isBusy) return;
    setIsBusy("quit");
    try {
      await onQuit(rememberChoice);
    } finally {
      setIsBusy(null);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="close-confirm-title"
      closedby="closerequest"
      onCancel={(e) => {
        if (isBusy) {
          e.preventDefault();
          return;
        }
        onCancel();
      }}
      onClose={handleCloseEvent}
      className="m-auto w-[calc(100vw-2rem)] max-w-md rounded-xl bg-transparent p-0 text-foreground open:block"
    >
      <div className="rounded-xl border border-border bg-card shadow-lg dark:shadow-none p-5 sm:p-6 space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 border ${
                activeTasks.total_active > 0
                  ? "bg-warning-muted border-warning/25 text-warning"
                  : "bg-primary/10 border-primary/20 text-primary"
              }`}
            >
              {activeTasks.total_active > 0 ? (
                <ShieldAlert className="w-5 h-5" strokeWidth={1.5} />
              ) : (
                <MonitorDown className="w-5 h-5" strokeWidth={1.5} />
              )}
            </div>
            <div>
              <h1
                id="close-confirm-title"
                className="text-base font-semibold text-foreground leading-tight"
              >
                Close Infinity Researcher?
              </h1>
              <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                Hide to the system tray to keep background work running, or exit completely.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            disabled={Boolean(isBusy)}
            aria-label="Cancel and stay open"
            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        {/* Active Background Tasks Warning */}
        {activeTasks.total_active > 0 && (
          <div className="p-3 rounded-lg bg-warning-muted border border-warning/25 space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-warning">
              <AlertTriangle className="w-4 h-4 shrink-0 text-warning" strokeWidth={1.5} />
              <span className="tabular-nums">
                {activeTasks.total_active} background{" "}
                {activeTasks.total_active === 1 ? "task is" : "tasks are"} currently active
              </span>
            </div>
            <ul className="space-y-1 pl-6 text-xs text-warning list-disc">
              {activeTasks.descriptions.map((desc, idx) => (
                <li key={idx}>{desc}</li>
              ))}
            </ul>
            <p className="text-[11px] text-muted-foreground">
              Minimizing to the tray keeps running tasks active; quitting cancels them.
            </p>
          </div>
        )}

        {/* Remember Choice Checkbox */}
        <label className="flex items-center gap-2.5 p-3 rounded-lg bg-surface-muted border border-border cursor-pointer select-none">
          <input
            type="checkbox"
            checked={rememberChoice}
            onChange={(e) => setRememberChoice(e.target.checked)}
            disabled={Boolean(isBusy)}
            className="w-4 h-4 rounded border-border text-primary focus:ring-ring cursor-pointer"
          />
          <span className="text-xs text-foreground">
            Remember this choice when closing (can be changed anytime in Settings)
          </span>
        </label>

        {/* Footer Actions — Safe Cancel button receives initial autofocus */}
        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-1">
          <button
            type="button"
            autoFocus
            onClick={onCancel}
            disabled={Boolean(isBusy)}
            className="px-3.5 py-2 rounded-lg text-xs font-medium text-foreground bg-surface-muted border border-border hover:bg-muted transition-colors cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={() => void handleMinimize()}
            disabled={Boolean(isBusy)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium text-primary-foreground bg-primary hover:bg-primary-hover transition-colors cursor-pointer disabled:opacity-60"
          >
            <MonitorDown className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>{isBusy === "tray" ? "Hiding..." : "Minimize to Tray"}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleQuit()}
            disabled={Boolean(isBusy)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium text-destructive-foreground bg-destructive hover:opacity-90 transition-colors cursor-pointer disabled:opacity-60"
          >
            <Power className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>{isBusy === "quit" ? "Closing..." : "Quit App"}</span>
          </button>
        </div>
      </div>
    </dialog>
  );
};
