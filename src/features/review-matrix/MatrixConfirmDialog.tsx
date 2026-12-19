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
      className="w-[calc(100vw-2rem)] max-w-md rounded-xl shadow-lg dark:shadow-none overflow-hidden"
    >
      <div className="bg-card rounded-xl border border-border overflow-hidden select-text">
        <div className="px-6 py-4 border-b border-destructive/25 bg-destructive-muted flex items-start gap-3">
          <div className="p-2 rounded-lg bg-destructive/10 text-destructive shrink-0">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" strokeWidth={1.5} />
          </div>
          <div className="min-w-0 space-y-1">
            <h1
              id={titleId}
              className="text-base font-semibold text-foreground leading-snug"
            >
              {title}
            </h1>
            <p className="text-xs text-destructive font-medium">
              Confirmation required
            </p>
          </div>
        </div>

        <div id={descId} className="p-6 space-y-3 text-sm text-foreground">
          <p className="leading-relaxed">{description}</p>
          {impactDetail && (
            <p className="p-3 rounded-lg bg-surface-muted border border-border text-xs text-muted-foreground leading-relaxed">
              {impactDetail}
            </p>
          )}
        </div>

        <div className="px-6 py-3 border-t border-border bg-surface-muted flex items-center justify-end gap-2">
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
