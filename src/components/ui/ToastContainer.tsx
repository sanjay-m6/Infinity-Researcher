import React from "react";
import { useApp } from "../../context/AppContext";
import { CheckCircle2, AlertCircle, Info, AlertTriangle } from "lucide-react";

export const ToastContainer: React.FC = () => {
  const { toast } = useApp();

  if (!toast) return null;

  const iconMap = {
    success: <CheckCircle2 className="w-4 h-4 text-success shrink-0" strokeWidth={1.5} />,
    warning: <AlertTriangle className="w-4 h-4 text-warning shrink-0" strokeWidth={1.5} />,
    error: <AlertCircle className="w-4 h-4 text-destructive shrink-0" strokeWidth={1.5} />,
    info: <Info className="w-4 h-4 text-info shrink-0" strokeWidth={1.5} />,
  };

  const borderStyles = {
    success: "border-success/30",
    warning: "border-warning/30",
    error: "border-destructive/30",
    info: "border-info/30",
  }[toast.type];

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-8 right-5 z-[60] pointer-events-none flex flex-col gap-2 max-w-sm"
    >
      <div
        className={`pointer-events-auto flex items-center gap-3 px-4 py-3 bg-card border ${borderStyles} rounded-xl shadow-md dark:shadow-none text-sm text-foreground transition-[transform,opacity] duration-200`}
      >
        {iconMap[toast.type]}
        <span className="font-medium text-xs sm:text-sm leading-snug">
          {toast.message}
        </span>
      </div>
    </div>
  );
};
