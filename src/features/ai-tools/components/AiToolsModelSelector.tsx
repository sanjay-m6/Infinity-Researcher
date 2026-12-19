import React, { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { AiProvider } from "../../../lib/desktop-api/types";
import {
  getModelsForProviderRole,
  inferProviderIdForModel,
} from "../../paper-orchestra/modelCatalog";
import {
  isAiProviderConfiguredAndReady,
  type AiToolReadinessState,
} from "../useAiToolReadiness";

export interface SelectedAiModelConfig {
  providerId: string;
  modelId: string;
  provider: AiProvider | undefined;
  isReady: boolean;
}

interface AiToolsModelSelectorProps {
  readiness: AiToolReadinessState;
  providerId: string;
  modelId: string;
  onChange: (nextProviderId: string, nextModelId: string, provider?: AiProvider) => void;
  disabled?: boolean;
  label?: string;
}

export const AiToolsModelSelector: React.FC<AiToolsModelSelectorProps> = ({
  readiness,
  providerId,
  modelId,
  onChange,
  disabled = false,
  label = "AI Provider & Model",
}) => {
  const [customMode, setCustomMode] = useState(false);

  const providers = readiness.providers;

  const activeProvider = useMemo(() => {
    const direct = providers.find((p) => p.id === providerId);
    if (direct) return direct;
    const inferredId = inferProviderIdForModel(modelId, providers);
    return providers.find((p) => p.id === inferredId) || providers[0];
  }, [providers, providerId, modelId]);

  const modelOptions = useMemo(
    () => getModelsForProviderRole(activeProvider, "writer"),
    [activeProvider]
  );

  const isCurrentReady = activeProvider
    ? isAiProviderConfiguredAndReady(
        activeProvider,
        readiness.engineStatus,
        readiness.installedModels
      )
    : false;

  const isCustomValue = Boolean(modelId) && !modelOptions.includes(modelId);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {label}
        </span>
        {activeProvider && (
          <span
            className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${
              isCurrentReady
                ? activeProvider.is_local
                  ? "bg-success-muted text-success border-success/25"
                  : "bg-info-muted text-info border-info/25"
                : "bg-warning-muted text-warning border-warning/25"
            }`}
          >
            {isCurrentReady
              ? activeProvider.is_local
                ? "Local ready"
                : "API ready"
              : activeProvider.is_local
                ? "Local not installed"
                : "API key needed"}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <div className="relative min-w-0 flex-[1_1_170px]">
          <select
            aria-label={`${label} Provider`}
            value={activeProvider?.id || providerId}
            disabled={disabled}
            onChange={(e) => {
              const nextProv = providers.find((p) => p.id === e.target.value);
              const nextModels = getModelsForProviderRole(nextProv, "writer");
              const nextModel =
                nextModels[0] || nextProv?.default_model || modelId;
              setCustomMode(false);
              onChange(e.target.value, nextModel, nextProv);
            }}
            className="w-full min-w-0 h-9 appearance-none truncate text-xs font-medium pl-3 pr-8 rounded-lg bg-surface-muted text-foreground border border-input focus:outline-none focus:ring-2 focus:ring-ring cursor-pointer disabled:opacity-50"
          >
            {providers.map((p) => {
              const ready = isAiProviderConfiguredAndReady(
                p,
                readiness.engineStatus,
                readiness.installedModels
              );
              return (
                <option key={p.id} value={p.id}>
                  {p.display_name} ({p.is_local ? "Local" : "Cloud"}
                  {ready ? " · Ready" : " · Setup needed"})
                </option>
              );
            })}
          </select>
          <ChevronDown
            aria-hidden="true"
            strokeWidth={1.5}
            className="pointer-events-none w-3.5 h-3.5 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2"
          />
        </div>

        {!customMode ? (
          <div className="relative min-w-0 flex-[1_1_170px]">
            <select
              aria-label={`${label} Model`}
              value={modelId || activeProvider?.default_model || ""}
              disabled={disabled}
              onChange={(e) => {
                if (e.target.value === "__custom__") {
                  setCustomMode(true);
                  return;
                }
                onChange(
                  activeProvider?.id || providerId,
                  e.target.value,
                  activeProvider
                );
              }}
              className="w-full min-w-0 h-9 appearance-none truncate text-xs font-mono pl-3 pr-8 rounded-lg bg-surface-muted text-foreground border border-input focus:outline-none focus:ring-2 focus:ring-ring cursor-pointer disabled:opacity-50"
            >
              {modelOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
              {isCustomValue && <option value={modelId}>{modelId} (Custom)</option>}
              <option value="__custom__">Enter custom model ID...</option>
            </select>
            <ChevronDown
              aria-hidden="true"
              strokeWidth={1.5}
              className="pointer-events-none w-3.5 h-3.5 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2"
            />
          </div>
        ) : (
          <div className="flex items-center gap-1.5 min-w-0 flex-[1_1_170px]">
            <input
              type="text"
              aria-label={`${label} Custom ID`}
              value={modelId}
              disabled={disabled}
              placeholder="Enter custom model ID"
              onChange={(e) =>
                onChange(
                  activeProvider?.id || providerId,
                  e.target.value,
                  activeProvider
                )
              }
              className="flex-1 min-w-0 h-9 px-2.5 text-xs font-mono rounded-lg bg-surface-muted text-foreground border border-input focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <button
              type="button"
              disabled={disabled}
              onClick={() => setCustomMode(false)}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-secondary text-secondary-foreground hover:bg-secondary-hover transition-colors cursor-pointer"
            >
              Presets
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
