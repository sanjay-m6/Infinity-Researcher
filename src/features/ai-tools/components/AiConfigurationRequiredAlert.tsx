import React, { useState } from "react";
import { AlertTriangle, Cpu, KeyRound } from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { useApp } from "../../../context/AppContext";
import { InAppModelManagerModal } from "./InAppModelManagerModal";
import type { AiToolReadinessState } from "../useAiToolReadiness";

interface AiConfigurationRequiredAlertProps {
  readiness: AiToolReadinessState;
  contextLabel?: string;
  compact?: boolean;
}

export const AiConfigurationRequiredAlert: React.FC<
  AiConfigurationRequiredAlertProps
> = ({ readiness, contextLabel = "AI analysis and rewriting", compact = false }) => {
  const { setActiveSection } = useApp();
  const [isModelModalOpen, setIsModelModalOpen] = useState(false);

  if (readiness.isLoading || readiness.hasAnyAiEngine) {
    return null;
  }

  return (
    <>
      <div
        role="alert"
        className={`rounded-2xl border border-amber-300 dark:border-amber-700/80 bg-amber-50/90 dark:bg-amber-950/35 ${
          compact ? "p-3.5" : "p-4 sm:p-5"
        } flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs`}
      >
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-xl bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 shrink-0 mt-0.5">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="space-y-1">
            <h3 className="text-xs sm:text-sm font-bold text-amber-950 dark:text-amber-100">
              AI Engine Required — Configure API Key or Install Local LLM
            </h3>
            <p className="text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
              No configured Cloud API key and no installed/running Local LLM were detected
              for {contextLabel}. Heuristic offline fallbacks are disabled — please configure
              an API key or install/start a Local LLM to continue.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setActiveSection("ai_models")}
            className="text-xs h-8 gap-1.5 border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-100 hover:bg-amber-100/60 dark:hover:bg-amber-900/40"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Configure API Key</span>
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setIsModelModalOpen(true)}
            className="text-xs h-8 gap-1.5 bg-amber-600 hover:bg-amber-700 text-white"
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Install Local LLM</span>
          </Button>
        </div>
      </div>

      <InAppModelManagerModal
        isOpen={isModelModalOpen}
        onClose={() => {
          setIsModelModalOpen(false);
          void readiness.refreshReadiness();
        }}
        onStatusChange={() => {
          void readiness.refreshReadiness();
        }}
      />
    </>
  );
};
