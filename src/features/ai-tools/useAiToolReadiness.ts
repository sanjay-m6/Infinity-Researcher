import { useCallback, useEffect, useRef, useState } from "react";
import {
  getAiEngineStatus,
  listAiProviders,
  listInstalledAiModels,
  type InstalledModelInfo,
  type LocalAiStatus,
} from "../../lib/desktop-api";
import type { AiProvider } from "../../lib/desktop-api/types";
import { isTauriEnvironment } from "../../lib/tauri-bridge";
import { normalizeOrchestratorProviders } from "../paper-orchestra/modelCatalog";

export interface AiToolReadinessState {
  isLoading: boolean;
  providers: AiProvider[];
  readyProviders: AiProvider[];
  engineStatus: LocalAiStatus | null;
  installedModels: InstalledModelInfo[];
  hasLocalLlm: boolean;
  hasConfiguredApiKey: boolean;
  hasAnyAiEngine: boolean;
  refreshReadiness: () => Promise<void>;
}

/**
 * Determines whether a given provider actually has usable local runtime capacity
 * or an explicitly configured credential / healthy verification status.
 */
export function isAiProviderConfiguredAndReady(
  provider: AiProvider,
  engineStatus: LocalAiStatus | null,
  installedModels: InstalledModelInfo[]
): boolean {
  if (!provider.is_enabled) {
    return false;
  }

  if (provider.is_local) {
    if (provider.id === "in_app_local") {
      return Boolean(engineStatus?.is_running) || installedModels.length > 0;
    }
    // Avoid trusting optimistic static mock health status outside desktop or when untested
    if (!isTauriEnvironment()) {
      return provider.last_health_status === "healthy";
    }
    return (
      provider.last_health_status === "healthy" ||
      provider.last_health_status === "connected"
    );
  }

  // Cloud providers require a saved/non-empty credential_ref (masked by backend when present)
  return Boolean(provider.credential_ref && provider.credential_ref.trim().length > 0);
}

export function useAiToolReadiness(): AiToolReadinessState {
  const [isLoading, setIsLoading] = useState(true);
  const hasLoadedOnceRef = useRef(false);
  const [providers, setProviders] = useState<AiProvider[]>(() =>
    normalizeOrchestratorProviders([])
  );
  const [engineStatus, setEngineStatus] = useState<LocalAiStatus | null>(null);
  const [installedModels, setInstalledModels] = useState<InstalledModelInfo[]>([]);

  const refreshReadiness = useCallback(async () => {
    if (!hasLoadedOnceRef.current) {
      setIsLoading(true);
    }
    try {
      const [provRes, engineRes, modelsRes] = await Promise.allSettled([
        listAiProviders(),
        getAiEngineStatus(),
        listInstalledAiModels(),
      ]);

      const rawProviders = provRes.status === "fulfilled" ? provRes.value : [];
      const nextProviders = normalizeOrchestratorProviders(rawProviders);
      const nextEngine = engineRes.status === "fulfilled" ? engineRes.value : null;
      const nextModels =
        modelsRes.status === "fulfilled" && Array.isArray(modelsRes.value)
          ? modelsRes.value
          : [];

      setProviders(nextProviders);
      setEngineStatus(nextEngine);
      setInstalledModels(nextModels);
    } finally {
      hasLoadedOnceRef.current = true;
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshReadiness();
  }, [refreshReadiness]);

  const readyProviders = providers.filter((p) =>
    isAiProviderConfiguredAndReady(p, engineStatus, installedModels)
  );

  const hasLocalLlm =
    Boolean(engineStatus?.is_running) ||
    installedModels.length > 0 ||
    readyProviders.some((p) => p.is_local);

  const hasConfiguredApiKey = readyProviders.some((p) => !p.is_local);
  const hasAnyAiEngine = hasLocalLlm || hasConfiguredApiKey;

  return {
    isLoading,
    providers,
    readyProviders,
    engineStatus,
    installedModels,
    hasLocalLlm,
    hasConfiguredApiKey,
    hasAnyAiEngine,
    refreshReadiness,
  };
}
