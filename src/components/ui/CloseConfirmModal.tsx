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
      className="m-auto w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-0 text-slate-900 dark:text-slate-100 shadow-2xl open:block"
    >
      <div className="p-5 sm:p-6 space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                activeTasks.total_active > 0
                  ? "bg-amber-500/10 border-amber-500/30 text-amber-500"
                  : "bg-indigo-500/10 border-indigo-500/30 text-indigo-500"
              }`}
            >
              {activeTasks.total_active > 0 ? (
                <ShieldAlert className="w-5 h-5" />
              ) : (
                <MonitorDown className="w-5 h-5" />
              )}
            </div>
            <div>
              <h1
                id="close-confirm-title"
                className="text-base font-bold text-slate-900 dark:text-white leading-tight"
              >
                Close Infinity Researcher?
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                Keep working seamlessly by hiding to your system tray, or exit completely.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onCancel}
            disabled={Boolean(isBusy)}
            aria-label="Cancel and stay open"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Active Background Tasks Warning */}
        {activeTasks.total_active > 0 && (
          <div className="p-3.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" />
              <span>
                {activeTasks.total_active} background{" "}
                {activeTasks.total_active === 1 ? "task is" : "tasks are"} currently active
              </span>
            </div>
            <ul className="space-y-1 pl-6 text-[11px] text-amber-700 dark:text-amber-200/90 list-disc">
              {activeTasks.descriptions.map((desc, idx) => (
                <li key={idx}>{desc}</li>
              ))}
            </ul>
            <p className="text-[11px] text-amber-700/80 dark:text-amber-300/80">
              Minimizing to the tray keeps running tasks alive cleanly; quitting cancels them.
            </p>
          </div>
        )}

        {/* Remember Choice Checkbox */}
        <label className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={rememberChoice}
            onChange={(e) => setRememberChoice(e.target.checked)}
            disabled={Boolean(isBusy)}
            className="w-4 h-4 rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
          />
          <span className="text-xs text-slate-600 dark:text-slate-300">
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
            className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={() => void handleMinimize()}
            disabled={Boolean(isBusy)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 transition-colors cursor-pointer shadow-sm disabled:opacity-60"
          >
            <MonitorDown className="w-3.5 h-3.5" />
            <span>{isBusy === "tray" ? "Hiding..." : "Minimize to Tray"}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleQuit()}
            disabled={Boolean(isBusy)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 transition-colors cursor-pointer shadow-sm disabled:opacity-60"
          >
            <Power className="w-3.5 h-3.5" />
            <span>{isBusy === "quit" ? "Closing..." : "Quit App"}</span>
          </button>
        </div>
      </div>
    </dialog>
  );
};
