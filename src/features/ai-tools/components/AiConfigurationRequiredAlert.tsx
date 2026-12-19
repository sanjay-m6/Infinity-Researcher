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

  const showAlert = !readiness.isLoading && !readiness.hasAnyAiEngine;

  if (!showAlert && !isModelModalOpen) {
    return null;
  }

  return (
    <>
      {showAlert && (
      <div
        role="alert"
        className={`rounded-xl border border-warning/25 bg-warning-muted ${
          compact ? "p-3" : "p-4 sm:p-5"
        } flex flex-col sm:flex-row sm:items-center justify-between gap-3`}
      >
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-card text-warning border border-warning/25 shrink-0 mt-0.5">
            <AlertTriangle className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <div className="space-y-1">
            <h3 className="text-xs sm:text-sm font-semibold text-foreground">
              AI engine required — configure API key or install local LLM
            </h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              No configured cloud API key and no installed or running local LLM were
              detected for {contextLabel}. Offline fallbacks are disabled — configure an
              API key or install a local LLM to continue.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setActiveSection("ai_models")}
            className="text-xs h-8 gap-1.5"
          >
            <KeyRound className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Configure API Key</span>
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setIsModelModalOpen(true)}
            className="text-xs h-8 gap-1.5"
          >
            <Cpu className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Install Local LLM</span>
          </Button>
        </div>
      </div>
      )}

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
