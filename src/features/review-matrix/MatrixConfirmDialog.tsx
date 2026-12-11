import React, { useEffect, useId, useRef } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import { Button } from "../../components/ui/Button";

export interface MatrixConfirmDialogProps {
  isOpen: boolean;
  title: string;
  description: string;
  impactDetail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  isConfirming?: boolean;
  onCancel: () => void;
  onConfirm: () => void | Promise<void>;
}

export const MatrixConfirmDialog: React.FC<MatrixConfirmDialogProps> = ({
  isOpen,
  title,
  description,
  impactDetail,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  isConfirming = false,
  onCancel,
  onConfirm,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      }
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <dialog
      ref={dialogRef}
      closedby={isConfirming ? "none" : "closerequest"}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(e) => {
        if (isConfirming) {
          e.preventDefault();
        }
      }}
      onClose={() => {
        if (!isConfirming) {
          onCancel();
        }
      }}
      className="w-[calc(100vw-2rem)] max-w-md rounded-xl shadow-2xl overflow-hidden"
    >
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden select-text">
        <div className="px-5 py-4 border-b border-rose-200/80 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/30 flex items-start gap-3">
          <div className="p-2 rounded-lg bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 shrink-0">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <h1
              id={titleId}
              className="text-base font-semibold text-slate-900 dark:text-white leading-snug"
            >
              {title}
            </h1>
            <p className="text-xs text-rose-800 dark:text-rose-300 font-medium">
              Confirmation required
            </p>
          </div>
        </div>

        <div id={descId} className="p-5 space-y-3 text-sm text-slate-700 dark:text-slate-300">
          <p className="leading-relaxed">{description}</p>
          {impactDetail && (
            <p className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {impactDetail}
            </p>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            autoFocus
            disabled={isConfirming}
            onClick={onCancel}
            className="text-xs"
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={isConfirming}
            onClick={() => void onConfirm()}
            className="inline-flex items-center gap-1.5 text-xs"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isConfirming ? "Deleting..." : confirmLabel}</span>
          </Button>
        </div>
      </div>
    </dialog>
  );
};
