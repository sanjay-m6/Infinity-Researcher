import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  AlertCircle,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Copy,
  Cpu,
  Edit2,
  ExternalLink,
  HardDrive,
  HelpCircle,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  Shield,
  Unlock,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { useReducedMotionPreference } from "../../hooks/use-reduced-motion-preference";
import { motionEase } from "../../lib/animations/tokens";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button } from "../../components/ui/Button";
import { InAppModelManagerModal } from "../ai-tools/components/InAppModelManagerModal";
import {
  DEFAULT_AI_PROVIDERS,
  DEFAULT_AI_TASK_ROUTES,
  clearAiProviderCredential,
  getAiHardwareInfo,
  getAiSettings,
  getErrorMessage,
  listAiProviders,
  listAiTaskRoutes,
  setAiProviderCredential,
  setAiProviderEnabled,
  setAiProviderModel,
  setAiTaskRoute,
  testAiProvider,
  updateAiSettings,
} from "../../lib/desktop-api";
import type {
  AiHardwareInfo,
  AiProvider,
  AiProviderTaskRoute,
  AiSettings,
  ProviderTestResult,
} from "../../lib/desktop-api/types";

type ConfigTab = "ai_config" | "local_config";

type ProviderHealthState = "connected" | "failed" | "not_configured" | "untested";

function deriveProviderHealthState(
  provider: AiProvider,
  testRes?: ProviderTestResult
): ProviderHealthState {
  if (testRes && !testRes.success) {
    return "failed";
  }
  const requiresKey = !provider.is_local && provider.auth_type !== "none";
  const hasKey = Boolean(provider.credential_ref);
  if (requiresKey && !hasKey) {
    return "not_configured";
  }
  if (testRes?.success || provider.last_health_status === "connected") {
    return "connected";
  }
  const normalizedStatus = (provider.last_health_status || "").toLowerCase();
  if (
    normalizedStatus === "disconnected" ||
    normalizedStatus === "failed" ||
    normalizedStatus === "error"
  ) {
    return "failed";
  }
  return "untested";
}

function getHealthMeta(state: ProviderHealthState) {
  switch (state) {
    case "connected":
      return {
        label: "Connected",
        badgeClass: "bg-success-muted text-success border-success/25",
        textClass: "text-success font-medium",
        accentVar: "var(--success)",
        Icon: CheckCircle2,
      };
    case "failed":
      return {
        label: "Failed",
        badgeClass: "bg-destructive-muted text-destructive border-destructive/25",
        textClass: "text-destructive font-medium",
        accentVar: "var(--destructive)",
        Icon: AlertCircle,
      };
    case "not_configured":
      return {
        label: "Not Configured",
        badgeClass: "bg-warning-muted text-warning border-warning/25",
        textClass: "text-warning font-medium",
        accentVar: "var(--warning)",
        Icon: KeyRound,
      };
    default:
      return {
        label: "Untested",
        badgeClass: "bg-surface-muted text-muted-foreground border-border",
        textClass: "text-muted-foreground",
        accentVar: "var(--primary)",
        Icon: HelpCircle,
      };
  }
}

interface CopyValueButtonProps {
  value: string;
  label: string;
  onCopied?: () => void;
  onError?: () => void;
}

const CopyValueButton: React.FC<CopyValueButtonProps> = ({
  value,
  label,
  onCopied,
  onError,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      onCopied?.();
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      onError?.();
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      title={copied ? "Copied" : `Copy ${label}`}
      aria-label={`Copy ${label}`}
      className="text-muted-foreground hover:text-primary p-0.5 rounded transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {copied ? (
        <Check className="w-3.5 h-3.5 text-success" strokeWidth={1.75} />
      ) : (
        <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
      )}
    </button>
  );
};

const POPULAR_PROVIDER_MODELS: Record<string, string[]> = {
  nvidia_nim: [
    "nvidia/nemotron-3-ultra-550b-a55b",
    "mistralai/mistral-large-4-1t-a52b",
    "meta/llama-3.3-70b-instruct",
    "deepseek-ai/deepseek-r1",
    "nvidia/llama-3.1-nemotron-70b-instruct",
  ],
  in_app_local: [
    "DeepSeek-R1-Distill-Qwen-8B-Q4_K_M.gguf",
    "qwen2.5-7b-instruct-q4_k_m.gguf",
    "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf",
    "qwen2.5-3b-instruct-q4_k_m.gguf",
    "Mistral-7B-Instruct-v0.3-Q4_K_M.gguf",
  ],
  ollama_local: ["llama3.2:latest", "mistral:latest", "qwen2.5:latest"],
  groq_cloud: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "mixtral-8x7b-32768"],
  openrouter: [
    "meta-llama/llama-3.2-3b-instruct:free",
    "google/gemini-2.0-flash-exp:free",
  ],
  gemini_api: ["gemini-1.5-flash", "gemini-1.5-pro"],
  cerebras: ["llama3.1-8b", "llama3.1-70b"],
  huggingface: ["meta-llama/Llama-3.2-3B-Instruct", "mistralai/Mistral-7B-Instruct-v0.3"],
};

const TASK_ROUTES_META = [
  { id: "quick_summary", label: "Quick Summary & Abstract" },
  { id: "deep_analysis", label: "Deep Section Methodology" },
  { id: "qa_citations", label: "Grounded Q&A with Citations" },
  { id: "cross_paper_compare", label: "Cross-Paper Comparison" },
  { id: "recommendations", label: "Recommendation Ranking" },
  { id: "embeddings", label: "Library Vector Embeddings" },
] as const;

function resolveInitialTab(): ConfigTab {
  try {
    const saved = localStorage.getItem("ai_hub_active_tab");
    if (saved === "local_config" || saved === "local") return "local_config";
  } catch {
    // Ignore storage errors
  }
  return "ai_config";
}

export const AiHubView: React.FC = () => {
  const { showToast } = useApp();
  const prefersReducedMotion = useReducedMotionPreference();
  const privacySectionRef = useRef<HTMLDivElement>(null);

  const [activeTab, setActiveTab] = useState<ConfigTab>(resolveInitialTab);
  const [providers, setProviders] = useState<AiProvider[]>(DEFAULT_AI_PROVIDERS);
  const [taskRoutes, setTaskRoutes] =
    useState<AiProviderTaskRoute[]>(DEFAULT_AI_TASK_ROUTES);
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [hardwareInfo, setHardwareInfo] = useState<AiHardwareInfo | null>(null);

  const [testingProviderId, setTestingProviderId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, ProviderTestResult>>({});
  const [apiKeyInputs, setApiKeyInputs] = useState<Record<string, string>>({});
  const [savingKeyId, setSavingKeyId] = useState<string | null>(null);
  const [editingModelProviderId, setEditingModelProviderId] = useState<string | null>(
    null
  );
  const [modelInputs, setModelInputs] = useState<Record<string, string>>({});
  const [isModelPanelOpen, setIsModelPanelOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const selectTab = (tab: ConfigTab) => {
    setActiveTab(tab);
    try {
      localStorage.setItem("ai_hub_active_tab", tab);
    } catch {
      // Ignore storage errors
    }
  };

  const loadProviders = useCallback(async () => {
    try {
      const list = await listAiProviders();
      if (list && list.length > 0) {
        setProviders(list);
      }
    } catch (e) {
      console.error("Failed to load providers:", e);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const s = await getAiSettings();
      setSettings(s);
    } catch (e) {
      console.error("Failed to load AI settings:", e);
    }
  }, []);

  const loadTaskRoutes = useCallback(async () => {
    try {
      const routes = await listAiTaskRoutes();
      if (routes && routes.length > 0) {
        setTaskRoutes(routes);
      }
    } catch (e) {
      console.error("Failed to load task routes:", e);
    }
  }, []);

  const loadHardwareInfo = useCallback(async () => {
    try {
      const info = await getAiHardwareInfo();
      setHardwareInfo(info);
    } catch (e) {
      console.error("Failed to load hardware info:", e);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        loadProviders(),
        loadSettings(),
        loadTaskRoutes(),
        loadHardwareInfo(),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  }, [loadProviders, loadSettings, loadTaskRoutes, loadHardwareInfo]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Keep deep-links working across the rest of the app (e.g. "privacy" / "providers" / "local")
  useEffect(() => {
    const onSelectTab = (evt: Event) => {
      const target = (evt as CustomEvent<string>).detail;
      if (target === "local" || target === "local_config") {
        selectTab("local_config");
        return;
      }
      selectTab("ai_config");
      if (target === "privacy") {
        window.setTimeout(() => {
          privacySectionRef.current?.scrollIntoView?.({
            behavior: "smooth",
            block: "nearest",
          });
        }, 40);
      }
    };
    const onSettingsUpdated = (evt: Event) => {
      const updated = (evt as CustomEvent<AiSettings>).detail;
      if (updated) {
        setSettings(updated);
      } else {
        void loadSettings();
      }
    };
    window.addEventListener("ai-hub:select-tab", onSelectTab);
    window.addEventListener("ai-settings:updated", onSettingsUpdated);
    return () => {
      window.removeEventListener("ai-hub:select-tab", onSelectTab);
      window.removeEventListener("ai-settings:updated", onSettingsUpdated);
    };
  }, [loadSettings]);

  const handleTestProvider = async (providerId: string) => {
    setTestingProviderId(providerId);
    try {
      const res = await testAiProvider(providerId);
      setTestResults((prev) => ({ ...prev, [providerId]: res }));
      if (res.success) {
        showToast(`${res.message} (${res.latency_ms}ms)`, "success");
      } else {
        showToast(res.message, "warning");
      }
      void loadProviders();
    } catch (err: unknown) {
      showToast(getErrorMessage(err, "Could not connect to provider endpoint."), "error");
    } finally {
      setTestingProviderId(null);
    }
  };

  const handleToggleProvider = async (providerId: string, currentEnabled: boolean) => {
    try {
      await setAiProviderEnabled(providerId, !currentEnabled);
      void loadProviders();
      showToast(
        `${!currentEnabled ? "Enabled" : "Disabled"} ${providerId}.`,
        "info"
      );
    } catch (e: unknown) {
      showToast(getErrorMessage(e, "Failed to update provider status."), "error");
    }
  };

  const handleSaveCredential = async (providerId: string) => {
    const key = apiKeyInputs[providerId]?.trim();
    if (!key) {
      showToast("Enter an API key or token to save.", "warning");
      return;
    }
    setSavingKeyId(providerId);
    try {
      await setAiProviderCredential(providerId, key);
      setApiKeyInputs((prev) => ({ ...prev, [providerId]: "" }));
      void loadProviders();
      showToast("Credential saved securely to local vault.", "success");
    } catch (e: unknown) {
      showToast(getErrorMessage(e, "Error saving API key."), "error");
    } finally {
      setSavingKeyId(null);
    }
  };

  const handleClearCredential = async (providerId: string) => {
    try {
      await clearAiProviderCredential(providerId);
      void loadProviders();
      showToast("Saved credential removed.", "info");
    } catch (e: unknown) {
      showToast(getErrorMessage(e, "Error clearing API key."), "error");
    }
  };

  const handleSaveModel = async (providerId: string) => {
    const newModel = modelInputs[providerId]?.trim();
    if (!newModel) return;
    try {
      await setAiProviderModel(providerId, newModel);
      setProviders((prev) =>
        prev.map((p) => (p.id === providerId ? { ...p, default_model: newModel } : p))
      );
      setEditingModelProviderId(null);
      showToast(`Default model updated to ${newModel}.`, "success");
    } catch (e: unknown) {
      showToast(getErrorMessage(e, "Failed to update default model."), "error");
    }
  };

  const handleToggleSetting = async (
    key: keyof AiSettings,
    value: AiSettings[keyof AiSettings]
  ) => {
    const base: AiSettings =
      settings ?? {
        local_only_mode: false,
        never_use_paid_apis: true,
        cloud_paper_sharing_enabled: false,
        active_rag_scope: "paper",
        default_audience_level: "researcher",
        recommendations_diversity_weight: 0.3,
      };
    const updated = { ...base, [key]: value };
    setSettings(updated);
    try {
      await updateAiSettings(updated);
      showToast("AI configuration updated.", "info");
    } catch (e: unknown) {
      showToast(getErrorMessage(e, "Failed to save AI settings."), "error");
    }
  };

  const cloudProviders = useMemo(
    () => providers.filter((p) => !p.is_local),
    [providers]
  );
  const localProviders = useMemo(
    () => providers.filter((p) => p.is_local),
    [providers]
  );

  const summarizeProviders = (list: AiProvider[]) => {
    let connected = 0;
    let notConfigured = 0;
    let untested = 0;
    let failed = 0;
    let configured = 0;
    let enabled = 0;
    for (const p of list) {
      if (p.is_enabled) enabled += 1;
      const state = deriveProviderHealthState(p, testResults[p.id]);
      if (state !== "not_configured") configured += 1;
      if (state === "connected") connected += 1;
      else if (state === "not_configured") notConfigured += 1;
      else if (state === "failed") failed += 1;
      else untested += 1;
    }
    return { connected, notConfigured, untested, failed, configured, enabled, total: list.length };
  };

  const cloudSummary = summarizeProviders(cloudProviders);
  const localSummary = summarizeProviders(localProviders);
  const activeSummary = activeTab === "ai_config" ? cloudSummary : localSummary;

  const renderProviderCard = (p: AiProvider, idx: number) => {
    const isLocal = p.is_local;
    const testRes = testResults[p.id];
    const isTesting = testingProviderId === p.id;
    const isSavedKey = Boolean(p.credential_ref);
    const healthState = deriveProviderHealthState(p, testRes);
    const healthMeta = getHealthMeta(healthState);
    const HealthIcon = healthMeta.Icon;
    const accentVar = !p.is_enabled ? "var(--border)" : healthMeta.accentVar;
    const diagnosticMessage = testRes?.message || p.last_health_message || null;

    return (
      <motion.div
        key={p.id}
        initial={
          prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.99 }
        }
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{
          duration: prefersReducedMotion ? 0.14 : 0.2,
          delay: prefersReducedMotion ? 0 : Math.min(idx * 0.03, 0.15),
          ease: motionEase.out,
        }}
        className={`relative min-w-0 box-border rounded-xl border p-4 bg-card flex flex-col justify-between transition-[border-color,opacity,background-color] duration-150 ${
          p.is_enabled ? "border-border" : "border-border/70 opacity-75"
        }`}
      >
        {/* Top Accent Hairline */}
        <span
          aria-hidden="true"
          style={{ backgroundColor: accentVar }}
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] rounded-t-xl opacity-85"
        />

        <div className="min-w-0">
          {/* Provider Header */}
          <div className="flex items-start justify-between gap-2 mb-2.5 flex-wrap">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-semibold text-sm text-foreground tracking-tight break-words">
                  {p.display_name}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                    isLocal
                      ? "bg-success-muted text-success"
                      : "bg-primary/10 text-primary"
                  }`}
                >
                  {isLocal ? "Local" : "Cloud"}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap mt-1">
                <span className="text-[11px] text-muted-foreground capitalize">
                  {p.access_category.replace(/_/g, " ")}
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium border shrink-0 ${healthMeta.badgeClass}`}
                  title={diagnosticMessage || healthMeta.label}
                >
                  <HealthIcon className="w-2.5 h-2.5" strokeWidth={1.75} />
                  <span>{healthMeta.label}</span>
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleToggleProvider(p.id, p.is_enabled)}
              aria-pressed={p.is_enabled}
              title={
                p.is_enabled
                  ? healthState === "not_configured"
                    ? "Enabled — add an API key to configure this provider"
                    : "Enabled — click to disable"
                  : "Disabled — click to enable"
              }
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors shrink-0 cursor-pointer whitespace-nowrap ${
                !p.is_enabled
                  ? "bg-surface-muted border-border text-muted-foreground hover:text-foreground"
                  : healthState === "not_configured"
                    ? "bg-warning-muted/60 border-warning/35 text-warning hover:bg-warning-muted"
                    : healthState === "failed"
                      ? "bg-destructive-muted/60 border-destructive/35 text-destructive hover:bg-destructive-muted"
                      : healthState === "connected"
                        ? "bg-success-muted/70 border-success/35 text-success hover:bg-success-muted"
                        : "bg-primary/10 border-primary/25 text-primary hover:bg-primary/15"
              }`}
            >
              {p.is_enabled ? "Enabled" : "Disabled"}
            </button>
          </div>

          {/* Capabilities */}
          {p.supported_capabilities.length > 0 && (
            <div className="flex flex-wrap gap-1 mb-2.5">
              {p.supported_capabilities.map((cap) => (
                <span
                  key={cap}
                  className="px-1.5 py-0.5 rounded-md text-[10px] bg-surface-muted text-muted-foreground border border-border/50"
                >
                  {cap}
                </span>
              ))}
            </div>
          )}

          {/* Model & Endpoint Details */}
          <div className="space-y-2 text-xs text-foreground mb-3.5 bg-surface-muted/40 p-3 rounded-lg border border-border/60 min-w-0">
            <div className="flex flex-col gap-1 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-muted-foreground shrink-0">Model</span>
                <div className="flex items-center gap-1 min-w-0 flex-1 justify-end">
                  <span
                    className="font-mono text-foreground font-medium text-[11px] truncate min-w-0"
                    title={p.default_model}
                  >
                    {p.default_model}
                  </span>
                  <CopyValueButton
                    value={p.default_model}
                    label="model identifier"
                    onCopied={() => showToast("Model identifier copied.", "info")}
                    onError={() => showToast("Could not copy to clipboard.", "warning")}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (editingModelProviderId === p.id) {
                        setEditingModelProviderId(null);
                      } else {
                        setEditingModelProviderId(p.id);
                        setModelInputs((prev) => ({
                          ...prev,
                          [p.id]: p.default_model,
                        }));
                      }
                    }}
                    className="text-muted-foreground hover:text-primary p-0.5 rounded transition-colors cursor-pointer shrink-0"
                    title="Change model"
                    aria-label={`Edit model for ${p.display_name}`}
                  >
                    <Edit2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              </div>

              {editingModelProviderId === p.id && (
                <div className="mt-2 pt-2 border-t border-border/60 space-y-2 min-w-0">
                  <label className="text-[10px] font-medium text-muted-foreground block">
                    Model identifier
                  </label>
                  <div className="flex gap-1.5 min-w-0">
                    <input
                      type="text"
                      value={modelInputs[p.id] ?? p.default_model}
                      onChange={(e) =>
                        setModelInputs((prev) => ({
                          ...prev,
                          [p.id]: e.target.value,
                        }))
                      }
                      placeholder="e.g. mistralai/mistral-large-4-1t-a52b"
                      className="flex-1 min-w-0 px-2.5 py-1 text-xs rounded-md border border-border bg-background font-mono text-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25"
                    />
                    <Button
                      type="button"
                      variant="primary"
                      size="xs"
                      className="shrink-0"
                      onClick={() => void handleSaveModel(p.id)}
                    >
                      Save
                    </Button>
                  </div>

                  {((POPULAR_PROVIDER_MODELS[p.id] || []).length > 0 ||
                    (testRes?.detected_models || []).length > 0) && (
                    <div className="space-y-1">
                      <span className="text-[10px] text-muted-foreground">
                        Quick select
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {Array.from(
                          new Set([
                            ...(testRes?.detected_models || []),
                            ...(POPULAR_PROVIDER_MODELS[p.id] || []),
                          ])
                        ).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() =>
                              setModelInputs((prev) => ({
                                ...prev,
                                [p.id]: m,
                              }))
                            }
                            className="text-[10px] px-1.5 py-0.5 rounded bg-background border border-border/70 hover:border-primary/40 hover:text-primary font-mono transition-colors max-w-full truncate cursor-pointer"
                            title={m}
                          >
                            {m.split("/").pop()}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 min-w-0">
              <span className="text-muted-foreground shrink-0">Endpoint</span>
              <div className="flex items-center gap-1 min-w-0 flex-1 justify-end">
                <span
                  className="font-mono text-[11px] text-muted-foreground truncate min-w-0"
                  title={p.endpoint_url}
                >
                  {p.endpoint_url}
                </span>
                <CopyValueButton
                  value={p.endpoint_url}
                  label="endpoint URL"
                  onCopied={() => showToast("Endpoint URL copied.", "info")}
                  onError={() => showToast("Could not copy to clipboard.", "warning")}
                />
              </div>
            </div>

            {p.doc_url && (
              <div className="flex justify-between items-center pt-1.5 border-t border-border/50">
                <span className="text-muted-foreground text-[11px]">Docs</span>
                <a
                  href={p.doc_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary hover:underline inline-flex items-center gap-1 text-[11px] shrink-0"
                >
                  Open <ExternalLink className="w-2.5 h-2.5" strokeWidth={1.5} />
                </a>
              </div>
            )}
          </div>

          {/* API Key Form for Cloud Providers */}
          {!isLocal && (
            <div className="mb-3.5 space-y-1.5 min-w-0">
              <label className="text-[11px] font-medium text-muted-foreground block">
                API key / token
              </label>
              <div className="flex items-center gap-1.5 min-w-0">
                <input
                  type="password"
                  placeholder={isSavedKey ? "•••••••••••• (Saved)" : "Enter API key"}
                  value={apiKeyInputs[p.id] || ""}
                  onChange={(e) =>
                    setApiKeyInputs((prev) => ({
                      ...prev,
                      [p.id]: e.target.value,
                    }))
                  }
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-lg border border-border bg-surface-muted/50 text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="shrink-0"
                  onClick={() => void handleSaveCredential(p.id)}
                  disabled={savingKeyId === p.id}
                >
                  Save
                </Button>
                {isSavedKey && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => void handleClearCredential(p.id)}
                    className="shrink-0 text-destructive border-destructive/25 hover:bg-destructive-muted"
                    title="Clear saved key from vault"
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Connection Test Diagnostic Message */}
          {(testRes || (healthState === "failed" && p.last_health_message)) && (
            <div
              className={`p-2.5 rounded-lg text-[11px] mb-3 border break-words ${
                testRes?.success
                  ? "bg-success-muted text-success border-success/25"
                  : "bg-destructive-muted/60 text-destructive border-destructive/25"
              }`}
            >
              <div className="font-medium">
                {testRes?.message || p.last_health_message}
              </div>
              {testRes && testRes.detected_models.length > 0 && (
                <div className="mt-1 text-[10px] text-muted-foreground">
                  Detected: {testRes.detected_models.slice(0, 3).join(", ")}
                  {testRes.detected_models.length > 3
                    ? ` +${testRes.detected_models.length - 3} more`
                    : ""}
                </div>
              )}
            </div>
          )}

          {/* In-App Local Model Manager Button */}
          {p.id === "in_app_local" && (
            <div className="mb-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsModelPanelOpen(true)}
                className="w-full justify-center gap-1.5 border-primary/25 bg-primary/5 text-primary hover:bg-primary/10"
              >
                <Brain className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Manage Local Models</span>
              </Button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="pt-2.5 border-t border-border/50 flex items-center justify-between gap-2 min-w-0 flex-wrap">
          <div
            className="flex items-center gap-1.5 text-[11px] min-w-0"
            title={diagnosticMessage || healthMeta.label}
          >
            <span className={`inline-flex items-center gap-1 truncate ${healthMeta.textClass}`}>
              <HealthIcon className="w-3 h-3 shrink-0" strokeWidth={1.75} />
              <span>
                {healthState === "connected" && testRes?.latency_ms
                  ? `Connected · ${testRes.latency_ms}ms`
                  : healthMeta.label}
              </span>
            </span>
          </div>

          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => void handleTestProvider(p.id)}
            disabled={isTesting}
            className="gap-1.5 shrink-0 whitespace-nowrap"
          >
            {isTesting ? (
              <RefreshCw className="w-3 h-3 animate-spin" strokeWidth={1.5} />
            ) : (
              <Play className="w-3 h-3" strokeWidth={1.5} />
            )}
            <span>Test Connection</span>
          </Button>
        </div>
      </motion.div>
    );
  };

  return (
    <div className="@container box-border h-full w-full min-w-0 flex-1 overflow-y-auto p-6 [scrollbar-gutter:stable]">
      <div className="w-full min-w-0 space-y-4">
        <PageHeader
          compact
          title="AI & Local Configuration"
          description="Configure cloud API providers, task-to-model routing, local offline runtimes, and privacy boundaries."
          actions={
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  settings?.local_only_mode
                    ? "border-success/30 bg-success-muted text-success"
                    : "border-border bg-surface-muted/50 text-muted-foreground"
                }`}
              >
                {settings?.local_only_mode ? (
                  <Lock className="w-3 h-3 shrink-0" strokeWidth={1.5} />
                ) : (
                  <Unlock className="w-3 h-3 shrink-0" strokeWidth={1.5} />
                )}
                <span>{settings?.local_only_mode ? "Local only" : "Cloud allowed"}</span>
              </span>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refreshAll()}
                disabled={isRefreshing}
                className="gap-1.5 whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`}
                  strokeWidth={1.5}
                />
                <span>Refresh Status</span>
              </Button>
            </div>
          }
        />

        {/* Focused 2-Option Segmented Switcher + Live Health Summary */}
        <div className="flex flex-wrap items-center justify-between gap-3 min-w-0">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div
              role="tablist"
              aria-label="Configuration sections"
              className="inline-flex items-center rounded-xl border border-border bg-surface-muted/50 p-1 shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "ai_config"}
                onClick={() => selectTab("ai_config")}
                title={`${cloudSummary.configured} configured, ${cloudSummary.connected} connected, ${cloudSummary.enabled} enabled of ${cloudSummary.total}`}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === "ai_config"
                    ? "bg-background text-foreground shadow-xs border border-border/80"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                <Cloud className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>AI Config</span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-surface-muted text-muted-foreground tabular-nums">
                  {cloudSummary.configured}/{cloudSummary.total}
                </span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "local_config"}
                onClick={() => selectTab("local_config")}
                title={`${localSummary.connected} connected, ${localSummary.untested} untested, ${localSummary.failed} failed of ${localSummary.total}`}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === "local_config"
                    ? "bg-background text-foreground shadow-xs border border-border/80"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                <Cpu className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Local Config</span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-surface-muted text-muted-foreground tabular-nums">
                  {localSummary.configured}/{localSummary.total}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
              {activeSummary.connected > 0 && (
                <span className="inline-flex items-center gap-1 text-success">
                  <CheckCircle2 className="w-3 h-3" strokeWidth={1.75} />
                  {activeSummary.connected} Connected
                </span>
              )}
              {activeSummary.untested > 0 && (
                <span className="inline-flex items-center gap-1">
                  <HelpCircle className="w-3 h-3" strokeWidth={1.75} />
                  {activeSummary.untested} Untested
                </span>
              )}
              {activeSummary.notConfigured > 0 && (
                <span className="inline-flex items-center gap-1 text-warning">
                  <KeyRound className="w-3 h-3" strokeWidth={1.75} />
                  {activeSummary.notConfigured} Not Configured
                </span>
              )}
              {activeSummary.failed > 0 && (
                <span className="inline-flex items-center gap-1 text-destructive">
                  <AlertCircle className="w-3 h-3" strokeWidth={1.75} />
                  {activeSummary.failed} Failed
                </span>
              )}
            </div>
          </div>

          {activeTab === "local_config" && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setIsModelPanelOpen(true)}
              className="gap-1.5 shrink-0 whitespace-nowrap"
            >
              <Brain className="w-3.5 h-3.5" strokeWidth={1.5} />
              <span>Manage Local Models</span>
            </Button>
          )}
        </div>

        {/* Tab Content */}
        <div key={activeTab} className="motion-subview-enter space-y-5 min-w-0">
          {activeTab === "ai_config" ? (
            <>
              {/* Cloud AI Providers Grid */}
              <section className="space-y-2.5 min-w-0" aria-label="Cloud AI providers">
                <div>
                  <h2 className="text-sm font-semibold text-foreground tracking-tight">
                    Cloud AI Providers
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Configure API keys, default models, and endpoints for cloud LLM services.
                  </p>
                </div>
                <div className="grid grid-cols-1 @[620px]:grid-cols-2 @[920px]:grid-cols-3 gap-4 min-w-0">
                  {cloudProviders.map((p, idx) => renderProviderCard(p, idx))}
                </div>
              </section>

              {/* Task-to-Model Routing Rules */}
              <section className="rounded-xl border border-border bg-card p-5 space-y-4 min-w-0 box-border">
                <div>
                  <h2 className="text-sm font-semibold text-foreground tracking-tight">
                    Task-to-Model Routing Rules
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Assign which configured local or cloud provider handles each research task.
                  </p>
                </div>

                <div className="grid grid-cols-1 @[620px]:grid-cols-2 @[920px]:grid-cols-3 gap-3 min-w-0">
                  {TASK_ROUTES_META.map((task) => {
                    const currentRoute = taskRoutes.find((r) => r.task_type === task.id);
                    const activeProvId = currentRoute?.provider_id || "ollama_local";
                    const assignedProv = providers.find((p) => p.id === activeProvId);
                    const routeModel = assignedProv?.default_model || "default";

                    return (
                      <div
                        key={task.id}
                        className="min-w-0 box-border p-3.5 rounded-xl border border-border bg-surface-muted/40 space-y-2"
                      >
                        <label className="block text-xs font-medium text-foreground">
                          {task.label}
                        </label>
                        <div className="relative min-w-0">
                          <select
                            aria-label={`Provider for ${task.label}`}
                            value={activeProvId}
                            onChange={async (e) => {
                              const newProvId = e.target.value;
                              const prov = providers.find((p) => p.id === newProvId);
                              const model = prov ? prov.default_model : "default";
                              await setAiTaskRoute(task.id, newProvId, model);
                              void loadTaskRoutes();
                              showToast(
                                `Assigned ${task.label} to ${prov?.display_name || newProvId}.`,
                                "info"
                              );
                            }}
                            className="w-full min-w-0 appearance-none text-xs font-medium pl-3 pr-8 py-2 rounded-lg border border-border bg-background text-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 cursor-pointer"
                          >
                            {providers.length === 0 && (
                              <option value="ollama_local">
                                Ollama Local Runtime (Local)
                              </option>
                            )}
                            {!providers.some((p) => p.id === activeProvId) && (
                              <option value={activeProvId}>
                                {activeProvId} (Configured)
                              </option>
                            )}
                            {providers.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.display_name} ({p.is_local ? "Local" : "Cloud"})
                              </option>
                            ))}
                          </select>
                          <ChevronDown
                            className="w-3.5 h-3.5 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            strokeWidth={1.5}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground min-w-0">
                          <div className="flex items-center gap-1 min-w-0 flex-1">
                            <span
                              className="font-mono truncate min-w-0"
                              title={routeModel}
                            >
                              {routeModel}
                            </span>
                            <CopyValueButton
                              value={routeModel}
                              label={`model for ${task.label}`}
                              onCopied={() => showToast("Model identifier copied.", "info")}
                              onError={() =>
                                showToast("Could not copy to clipboard.", "warning")
                              }
                            />
                          </div>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                              assignedProv?.is_local
                                ? "bg-success-muted text-success"
                                : "bg-info-muted text-info"
                            }`}
                          >
                            {assignedProv?.is_local ? "Local" : "Cloud"}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Backend-Enforced Privacy Boundaries */}
              <section
                id="ai-privacy-boundaries"
                ref={privacySectionRef}
                className="rounded-xl border border-border bg-card p-5 space-y-4 min-w-0 box-border"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Shield className="w-4 h-4 text-primary shrink-0" strokeWidth={1.5} />
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-foreground tracking-tight">
                      Backend-Enforced Privacy Boundaries
                    </h2>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Checked inside the Rust/SQLite backend before any outbound network request.
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <label className="flex items-start justify-between gap-4 p-3.5 rounded-lg border border-border bg-surface-muted/35 cursor-pointer hover:bg-surface-muted/55 transition-colors">
                    <div className="min-w-0">
                      <span className="font-medium text-xs text-foreground block">
                        Local-Only Mode
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Disables all outbound cloud AI providers. Only local runtimes are permitted.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings?.local_only_mode || false}
                      onChange={(e) =>
                        void handleToggleSetting("local_only_mode", e.target.checked)
                      }
                      className="w-4 h-4 accent-primary rounded mt-0.5 cursor-pointer shrink-0"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-4 p-3.5 rounded-lg border border-border bg-surface-muted/35 cursor-pointer hover:bg-surface-muted/55 transition-colors">
                    <div className="min-w-0">
                      <span className="font-medium text-xs text-foreground block">
                        Never Use Paid APIs
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Strictly blocks any provider or model route classified as paid.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings?.never_use_paid_apis ?? true}
                      onChange={(e) =>
                        void handleToggleSetting("never_use_paid_apis", e.target.checked)
                      }
                      className="w-4 h-4 accent-primary rounded mt-0.5 cursor-pointer shrink-0"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-4 p-3.5 rounded-lg border border-border bg-surface-muted/35 cursor-pointer hover:bg-surface-muted/55 transition-colors">
                    <div className="min-w-0">
                      <span className="font-medium text-xs text-foreground block">
                        Cloud Paper Context Sharing
                      </span>
                      <span className="text-xs text-muted-foreground">
                        Allows sending paper excerpts to permitted cloud providers when analyzing documents.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings?.cloud_paper_sharing_enabled || false}
                      onChange={(e) =>
                        void handleToggleSetting(
                          "cloud_paper_sharing_enabled",
                          e.target.checked
                        )
                      }
                      className="w-4 h-4 accent-primary rounded mt-0.5 cursor-pointer shrink-0"
                    />
                  </label>
                </div>
              </section>
            </>
          ) : (
            <>
              {/* Local-Only Mode Quick Switch */}
              <label className="flex items-start justify-between gap-4 rounded-xl border border-border bg-card p-4 cursor-pointer hover:border-ring/40 transition-colors min-w-0 box-border">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="h-8 w-8 rounded-lg border border-success/25 bg-success/10 text-success flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4" strokeWidth={1.5} />
                  </div>
                  <div className="min-w-0">
                    <span className="text-sm font-semibold text-foreground block">
                      Local-Only Mode
                    </span>
                    <span className="text-xs text-muted-foreground">
                      Route all AI requests strictly to local runtimes (in-app GGUF, Ollama, LM Studio) with zero outbound cloud calls.
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings?.local_only_mode || false}
                  onChange={(e) =>
                    void handleToggleSetting("local_only_mode", e.target.checked)
                  }
                  className="w-4 h-4 accent-primary rounded mt-1 cursor-pointer shrink-0"
                />
              </label>

              {/* Local Runtimes Grid */}
              <section className="space-y-2.5 min-w-0" aria-label="Local AI runtimes">
                <div>
                  <h2 className="text-sm font-semibold text-foreground tracking-tight">
                    Local Runtimes & Offline Models
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Run models completely offline with no API keys required.
                  </p>
                </div>
                <div className="grid grid-cols-1 @[620px]:grid-cols-2 @[920px]:grid-cols-3 gap-4 min-w-0">
                  {localProviders.map((p, idx) => renderProviderCard(p, idx))}
                </div>
              </section>

              {/* Local Hardware Summary */}
              <section className="rounded-xl border border-border bg-card p-5 space-y-3 min-w-0 box-border">
                <div className="flex items-center gap-2 min-w-0">
                  <HardDrive className="w-4 h-4 text-primary shrink-0" strokeWidth={1.5} />
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-foreground tracking-tight">
                      Local Hardware Snapshot
                    </h2>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Detected capabilities used to guide local model quantization and sizing.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 @[420px]:grid-cols-2 @[760px]:grid-cols-4 gap-3 pt-1 min-w-0">
                  <div className="min-w-0 box-border rounded-lg border border-border/70 bg-surface-muted/40 px-3.5 py-2.5">
                    <div className="text-[11px] text-muted-foreground">OS</div>
                    <div className="text-xs font-semibold text-foreground mt-0.5 font-mono truncate">
                      {hardwareInfo?.os || "Unavailable"}
                    </div>
                  </div>
                  <div className="min-w-0 box-border rounded-lg border border-border/70 bg-surface-muted/40 px-3.5 py-2.5">
                    <div className="text-[11px] text-muted-foreground">Architecture</div>
                    <div className="text-xs font-semibold text-foreground mt-0.5 font-mono truncate">
                      {hardwareInfo?.arch || "Unavailable"}
                    </div>
                  </div>
                  <div className="min-w-0 box-border rounded-lg border border-border/70 bg-surface-muted/40 px-3.5 py-2.5">
                    <div className="text-[11px] text-muted-foreground">CUDA Acceleration</div>
                    <div className="text-xs font-semibold text-foreground mt-0.5 truncate">
                      {hardwareInfo
                        ? hardwareInfo.cuda_available
                          ? "Available"
                          : "CPU / Non-CUDA"
                        : "Unavailable"}
                    </div>
                  </div>
                  <div className="min-w-0 box-border rounded-lg border border-border/70 bg-surface-muted/40 px-3.5 py-2.5">
                    <div className="text-[11px] text-muted-foreground">Suggested VRAM</div>
                    <div className="text-xs font-semibold text-foreground mt-0.5 font-mono tabular-nums truncate">
                      {hardwareInfo?.min_recommended_vram_gb
                        ? `${hardwareInfo.min_recommended_vram_gb} GB+`
                        : "N/A"}
                    </div>
                  </div>
                </div>

                {hardwareInfo?.notice && (
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    {hardwareInfo.notice}
                  </p>
                )}
              </section>
            </>
          )}
        </div>

        {/* In-App Local Model Manager Modal */}
        <InAppModelManagerModal
          isOpen={isModelPanelOpen}
          onClose={() => setIsModelPanelOpen(false)}
          onStatusChange={() => {
            void loadProviders();
          }}
        />
      </div>
    </div>
  );
};
