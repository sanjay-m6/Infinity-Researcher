import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Download,
  FolderOpen,
  KeyRound,
  LayoutTemplate,
  Mail,
  RefreshCw,
  Sparkles,
  XCircle,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { isTauriEnvironment } from "../../../lib/tauri-bridge";
import { listAiProviders } from "../../../lib/desktop-api";
import type { AiProvider } from "../../../lib/desktop-api/types";
import { Button } from "../../../components/ui/Button";
import { Badge } from "../../../components/ui/Badge";
import { Modal } from "../../../components/ui/Modal";
import type {
  EnvironmentHealth,
  ExampleDescriptor,
  MaskedOrchestratorSettings,
  SaveOrchestratorSettingsRequest,
  TemplateDescriptor,
  TexInstallProgress,
  WebSearchProvider,
} from "../../../types/pipeline";
import {
  getModelsForProviderRole,
  inferProviderIdForModel,
  normalizeOrchestratorProviders,
  PAPER_ORCHESTRA_ROLE_LABELS,
  type OrchestratorModelRole,
} from "../modelCatalog";

export interface OrchestratorConfigState {
  writerModel: string;
  reflectionModel: string;
  plottingModel: string;
  imageModel: string;
  writerProviderId: string;
  reflectionProviderId: string;
  plottingProviderId: string;
  imageProviderId: string;
  templateDirOrId: string;
  researchCutoff: string;
  usePlotting: boolean;
  plottingMaxCriticRounds: number;
  maxReflections: number;
  maxFormattingLoops: number;
  recipientEmail: string;
}

interface OrchestratorSidebarProps {
  config: OrchestratorConfigState;
  onChange: (next: OrchestratorConfigState) => void;
  templates: TemplateDescriptor[];
  examples: ExampleDescriptor[];
  selectedExampleId: string;
  onSelectExampleId: (id: string) => void;
  health: EnvironmentHealth | null;
  settings: MaskedOrchestratorSettings | null;
  isLoadingExample: boolean;
  isCheckingHealth: boolean;
  isInstallingTex: boolean;
  texInstallProgress: TexInstallProgress | null;
  isRunning: boolean;
  onLoadExample: (exampleId: string) => void;
  onRefreshHealth: () => void;
  onInstallBuiltinTex: () => void;
  onSaveSettings: (req: SaveOrchestratorSettingsRequest) => Promise<void>;
  onOpenTemplateSelector?: () => void;
}

export const OrchestratorSidebar: React.FC<OrchestratorSidebarProps> = ({
  config,
  onChange,
  templates,
  examples,
  selectedExampleId,
  onSelectExampleId,
  health,
  settings,
  isLoadingExample,
  isCheckingHealth,
  isInstallingTex,
  texInstallProgress,
  isRunning,
  onLoadExample,
  onRefreshHealth,
  onInstallBuiltinTex,
  onSaveSettings,
  onOpenTemplateSelector,
}) => {
  const [isKeysOpen, setIsKeysOpen] = useState(false);
  const [isSmtpOpen, setIsSmtpOpen] = useState(false);
  const [providers, setProviders] = useState<AiProvider[]>(() =>
    normalizeOrchestratorProviders([])
  );
  const [customRoleInput, setCustomRoleInput] = useState<
    Record<OrchestratorModelRole, boolean>
  >({
    writer: false,
    reflection: false,
    plotting: false,
    image: false,
  });

  useEffect(() => {
    let active = true;
    listAiProviders()
      .then((list) => {
        if (!active) return;
        setProviders(normalizeOrchestratorProviders(list));
      })
      .catch(() => {
        // Keep normalized DEFAULT_AI_PROVIDERS fallback
      });
    return () => {
      active = false;
    };
  }, []);

  const enabledProvidersCount = useMemo(
    () => providers.filter((p) => p.is_enabled).length || providers.length,
    [providers]
  );

  const ROLE_KEYS: Record<
    OrchestratorModelRole,
    {
      modelKey: "writerModel" | "reflectionModel" | "plottingModel" | "imageModel";
      providerKey:
        | "writerProviderId"
        | "reflectionProviderId"
        | "plottingProviderId"
        | "imageProviderId";
    }
  > = {
    writer: { modelKey: "writerModel", providerKey: "writerProviderId" },
    reflection: { modelKey: "reflectionModel", providerKey: "reflectionProviderId" },
    plotting: { modelKey: "plottingModel", providerKey: "plottingProviderId" },
    image: { modelKey: "imageModel", providerKey: "imageProviderId" },
  };

  const handleRoleProviderChange = (
    role: OrchestratorModelRole,
    newProviderId: string
  ) => {
    const { modelKey, providerKey } = ROLE_KEYS[role];
    const targetProvider = providers.find((p) => p.id === newProviderId);
    const availableModels = getModelsForProviderRole(targetProvider, role);
    const nextModel = availableModels[0] || targetProvider?.default_model || config[modelKey];
    setCustomRoleInput((prev) => ({ ...prev, [role]: false }));
    onChange({
      ...config,
      [providerKey]: newProviderId,
      [modelKey]: nextModel,
    });
  };

  const handleApplyProviderToAllRoles = (newProviderId: string) => {
    const targetProvider = providers.find((p) => p.id === newProviderId);
    if (!targetProvider) return;
    const textModel =
      getModelsForProviderRole(targetProvider, "writer")[0] ||
      targetProvider.default_model ||
      config.writerModel;
    const imgModels = getModelsForProviderRole(targetProvider, "image");
    setCustomRoleInput({
      writer: false,
      reflection: false,
      plotting: false,
      image: false,
    });
    onChange({
      ...config,
      writerProviderId: newProviderId,
      reflectionProviderId: newProviderId,
      plottingProviderId: newProviderId,
      writerModel: textModel,
      reflectionModel: textModel,
      plottingModel: textModel,
      ...(imgModels.length > 0 &&
      (newProviderId === "gemini_api" ||
        newProviderId === "gemini" ||
        newProviderId === "openai")
        ? {
            imageProviderId: newProviderId,
            imageModel: imgModels[0],
          }
        : {}),
    });
  };

  // Keys modal local draft (never pre-populates existing plain secrets)
  const [geminiKey, setGeminiKey] = useState("");
  const [openaiKey, setOpenaiKey] = useState("");
  const [vertexProject, setVertexProject] = useState(settings?.vertex_ai_project ?? "");
  const [vertexLocation, setVertexLocation] = useState(settings?.vertex_ai_location ?? "");
  const [vertexToken, setVertexToken] = useState("");
  const [s2Key, setS2Key] = useState("");
  const [tavilyKey, setTavilyKey] = useState("");
  const [serperKey, setSerperKey] = useState("");
  const [searchProvider, setSearchProvider] = useState<WebSearchProvider>(
    settings?.web_search_provider ?? "auto"
  );

  // SMTP modal draft
  const [smtpHost, setSmtpHost] = useState(settings?.smtp_host ?? "smtp.gmail.com");
  const [smtpPort, setSmtpPort] = useState(String(settings?.smtp_port ?? 465));
  const [smtpUser, setSmtpUser] = useState(settings?.smtp_username ?? "");
  const [smtpPassword, setSmtpPassword] = useState("");
  const [smtpFrom, setSmtpFrom] = useState(settings?.smtp_from_email ?? "");

  const update = <K extends keyof OrchestratorConfigState>(
    key: K,
    val: OrchestratorConfigState[K]
  ) => {
    onChange({ ...config, [key]: val });
  };

  const handleBrowseCustomTemplate = async () => {
    if (!isTauriEnvironment()) return;
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked === "string" && picked.trim().length > 0) {
      update("templateDirOrId", picked);
    }
  };

  const handleSaveKeys = async () => {
    await onSaveSettings({
      gemini_api_key: geminiKey || undefined,
      openai_api_key: openaiKey || undefined,
      vertex_ai_project: vertexProject || undefined,
      vertex_ai_location: vertexLocation || undefined,
      vertex_ai_access_token: vertexToken || undefined,
      semantic_scholar_api_key: s2Key || undefined,
      tavily_api_key: tavilyKey || undefined,
      serper_api_key: serperKey || undefined,
      web_search_provider: searchProvider,
    });
    setGeminiKey("");
    setOpenaiKey("");
    setVertexToken("");
    setS2Key("");
    setTavilyKey("");
    setSerperKey("");
    setIsKeysOpen(false);
  };

  const handleSaveSmtp = async () => {
    await onSaveSettings({
      smtp_host: smtpHost,
      smtp_port: Number(smtpPort) || 465,
      smtp_username: smtpUser,
      smtp_password: smtpPassword || undefined,
      smtp_from_email: smtpFrom,
    });
    setSmtpPassword("");
    setIsSmtpOpen(false);
  };

  return (
    <aside className="w-80 shrink-0 border-r border-border bg-card/60 flex flex-col h-full overflow-y-auto p-4 gap-4">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Run Configuration
          </h2>
          <Badge variant="primary" size="sm">
            PaperOrchestra
          </Badge>
        </div>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium text-muted-foreground">Example Preset</span>
          <select
            aria-label="Example Preset"
            value={selectedExampleId}
            disabled={isRunning || isLoadingExample}
            onChange={(e) => onSelectExampleId(e.target.value)}
            className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
          >
            {examples.length === 0 ? (
              <option value="cvpr_example">TSAM — CVPR 2025</option>
            ) : (
              examples.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.name}
                </option>
              ))
            )}
          </select>
        </label>

        <Button
          variant="secondary"
          size="sm"
          onClick={() => onLoadExample(selectedExampleId)}
          isLoading={isLoadingExample}
          disabled={isRunning}
          className="w-full justify-center"
        >
          <Sparkles className="w-3.5 h-3.5" />
          Load Selected Example
        </Button>
      </div>

      {/* Environment Health Card */}
      <div className="rounded-lg border border-border bg-background/70 p-3 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-medium">
            <Activity className="w-3.5 h-3.5 text-primary" />
            <span>Environment Health Check</span>
          </div>
          <button
            type="button"
            onClick={onRefreshHealth}
            disabled={isCheckingHealth}
            title="Re-check host toolchain & API credentials"
            className="p-1 rounded hover:bg-muted text-muted-foreground cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isCheckingHealth ? "animate-spin" : ""}`} />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
          <StatusPill label="pdflatex" ok={health?.pdflatex.available ?? false} detail={health?.pdflatex.details} />
          <StatusPill label="bibtex" ok={health?.bibtex.available ?? false} detail={health?.bibtex.details} />
          <StatusPill
            label="Built-in TeX"
            ok={health?.tectonic.available ?? false}
            detail={health?.tectonic.details}
          />
          <StatusPill
            label="matplotlib"
            ok={(health?.python.available && health?.matplotlib.available) ?? false}
            detail={health?.matplotlib.details}
          />
          <StatusPill
            label="PDF Raster"
            ok={(health?.pdfium.available || health?.pdftoppm.available) ?? false}
            detail={health?.pdfium.available ? health?.pdfium.details : health?.pdftoppm.details}
          />
          <StatusPill
            label="Gemini/Vertex"
            ok={(health?.gemini_configured || health?.vertex_configured) ?? false}
          />
          <StatusPill label="OpenAI" ok={health?.openai_configured ?? false} />
        </div>

        {health && !health.ready_for_full_compile && (
          <div className="flex flex-col gap-1.5 pt-1">
            <Button
              size="xs"
              variant="primary"
              isLoading={isInstallingTex}
              disabled={isRunning || isInstallingTex}
              onClick={onInstallBuiltinTex}
              className="w-full justify-center"
            >
              <Download className="w-3 h-3" />
              {isInstallingTex
                ? `Installing Built-in TeX (${texInstallProgress?.percent ?? 0}%)`
                : "Install Built-in TeX Compiler"}
            </Button>
            {isInstallingTex && texInstallProgress && (
              <div className="text-[10px] text-muted-foreground leading-tight">
                <div className="w-full h-1.5 rounded bg-muted overflow-hidden mb-1">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{ width: `${texInstallProgress.percent}%` }}
                  />
                </div>
                {texInstallProgress.message}
              </div>
            )}
          </div>
        )}

        <div className="flex gap-1.5 pt-1">
          <Button
            size="xs"
            variant="outline"
            className="flex-1"
            onClick={() => {
              setVertexProject(settings?.vertex_ai_project ?? "");
              setVertexLocation(settings?.vertex_ai_location ?? "");
              setSearchProvider(settings?.web_search_provider ?? "auto");
              setIsKeysOpen(true);
            }}
          >
            <KeyRound className="w-3 h-3" />
            API & Search Keys
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setSmtpHost(settings?.smtp_host ?? "smtp.gmail.com");
              setSmtpPort(String(settings?.smtp_port ?? 465));
              setSmtpUser(settings?.smtp_username ?? "");
              setSmtpFrom(settings?.smtp_from_email ?? "");
              setIsSmtpOpen(true);
            }}
          >
            <Mail className="w-3 h-3" />
            SMTP
          </Button>
        </div>
      </div>

      {/* Multi-Model Configurator */}
      <div className="flex flex-col gap-2.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <Cpu className="w-3.5 h-3.5 text-primary" />
            <span>Multi-Model Configurator</span>
          </div>
          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-muted text-muted-foreground border border-border">
            {enabledProvidersCount} active
          </span>
        </div>

        {/* Apply provider preset across text/reasoning roles */}
        <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-2 py-1">
          <span className="text-[10px] font-medium text-muted-foreground shrink-0">
            Quick Sync
          </span>
          <div className="relative flex-1 min-w-0">
            <select
              aria-label="Apply Provider to All Roles"
              value=""
              disabled={isRunning}
              onChange={(e) => {
                if (e.target.value) {
                  handleApplyProviderToAllRoles(e.target.value);
                }
              }}
              className="w-full appearance-none rounded border border-border bg-background pl-2 pr-6 py-1 text-[11px] font-medium text-foreground cursor-pointer focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
            >
              <option value="">Sync provider across roles...</option>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.is_local ? "Local" : "Cloud"}: {p.display_name}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none w-3 h-3 text-muted-foreground absolute right-1.5 top-1/2 -translate-y-1/2" />
          </div>
        </div>

        {(["writer", "reflection", "plotting", "image"] as OrchestratorModelRole[]).map(
          (role) => {
            const { modelKey, providerKey } = ROLE_KEYS[role];
            const currentModel = config[modelKey];
            const storedProviderId = config[providerKey];
            const activeProviderId = providers.some((p) => p.id === storedProviderId)
              ? storedProviderId
              : inferProviderIdForModel(currentModel, providers);
            const activeProvider = providers.find((p) => p.id === activeProviderId);
            const modelOptions = getModelsForProviderRole(activeProvider, role);
            const isCustomValue = !modelOptions.includes(currentModel);
            const showCustomInput = customRoleInput[role];
            const roleLabel = PAPER_ORCHESTRA_ROLE_LABELS[role];

            return (
              <div
                key={role}
                className="rounded-lg border border-border bg-background/70 p-2 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-muted-foreground text-[11px]">
                    {roleLabel}
                  </span>
                  <span
                    className={`px-1.5 py-0.2 rounded text-[9px] font-semibold border ${
                      activeProvider?.is_local
                        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300 border-emerald-500/30"
                        : "bg-blue-500/10 text-blue-600 dark:text-blue-300 border-blue-500/30"
                    }`}
                  >
                    {activeProvider?.is_local ? "Local" : "Cloud"}
                  </span>
                </div>

                {/* Provider selector */}
                <div className="relative">
                  <select
                    aria-label={`${roleLabel} Provider`}
                    value={activeProviderId}
                    disabled={isRunning}
                    onChange={(e) => handleRoleProviderChange(role, e.target.value)}
                    className="w-full appearance-none rounded-md border border-border bg-background pl-2.5 pr-7 py-1.5 text-[11px] font-medium text-foreground cursor-pointer focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
                  >
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.display_name} ({p.is_local ? "Local" : "Cloud"})
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none w-3.5 h-3.5 text-muted-foreground absolute right-2 top-1/2 -translate-y-1/2" />
                </div>

                {/* Model selector / Custom model ID editor */}
                {!showCustomInput ? (
                  <div className="relative">
                    <select
                      aria-label={roleLabel}
                      value={currentModel}
                      disabled={isRunning}
                      onChange={(e) => {
                        if (e.target.value === "__custom__") {
                          setCustomRoleInput((prev) => ({ ...prev, [role]: true }));
                          return;
                        }
                        update(modelKey, e.target.value);
                      }}
                      className="w-full appearance-none rounded-md border border-border bg-background pl-2.5 pr-7 py-1.5 text-xs font-mono text-foreground cursor-pointer focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-50"
                    >
                      {modelOptions.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                      {isCustomValue && currentModel && (
                        <option value={currentModel}>{currentModel} (Custom)</option>
                      )}
                      <option value="__custom__">Enter custom model ID...</option>
                    </select>
                    <ChevronDown className="pointer-events-none w-3.5 h-3.5 text-muted-foreground absolute right-2 top-1/2 -translate-y-1/2" />
                  </div>
                ) : (
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      aria-label={`${roleLabel} Custom ID`}
                      value={currentModel}
                      disabled={isRunning}
                      placeholder="Enter custom model identifier..."
                      onChange={(e) => update(modelKey, e.target.value)}
                      className="flex-1 min-w-0 rounded-md border border-border bg-background px-2 py-1 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() =>
                        setCustomRoleInput((prev) => ({ ...prev, [role]: false }))
                      }
                      className="px-2 py-1 rounded-md border border-border bg-muted text-[10px] font-medium hover:bg-muted/80 cursor-pointer shrink-0"
                    >
                      Presets
                    </button>
                  </div>
                )}
              </div>
            );
          }
        )}
      </div>

      {/* Venue Template & Cutoff */}
      <div className="flex flex-col gap-2.5 text-xs border-t border-border pt-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-muted-foreground">LaTeX Template</span>
          <div className="flex items-center gap-2.5">
            {onOpenTemplateSelector && (
              <button
                type="button"
                disabled={isRunning}
                onClick={onOpenTemplateSelector}
                title="Explore and inspect LaTeX venue templates"
                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline cursor-pointer disabled:opacity-50"
              >
                <LayoutTemplate className="w-3 h-3" />
                Explore
              </button>
            )}
            <button
              type="button"
              disabled={isRunning}
              onClick={handleBrowseCustomTemplate}
              className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline cursor-pointer disabled:opacity-50"
            >
              <FolderOpen className="w-3 h-3" />
              Custom Folder
            </button>
          </div>
        </div>
        <select
          aria-label="LaTeX Template"
          value={
            templates.some((t) => t.id === config.templateDirOrId || t.path === config.templateDirOrId)
              ? config.templateDirOrId
              : "__custom__"
          }
          disabled={isRunning}
          onChange={(e) => {
            if (e.target.value !== "__custom__") {
              update("templateDirOrId", e.target.value);
            }
          }}
          className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
        >
          {templates.map((tpl) => (
            <option key={tpl.id} value={tpl.id}>
              {tpl.label} — {tpl.column_layout} ({tpl.page_limit})
            </option>
          ))}
          {!templates.some((t) => t.id === config.templateDirOrId) && (
            <option value="__custom__">Custom: {config.templateDirOrId}</option>
          )}
        </select>
        {(() => {
          const activeTpl = templates.find((t) => t.id === config.templateDirOrId);
          return activeTpl ? (
            <div className="text-[11px] text-muted-foreground leading-snug">
              {activeTpl.category} &bull; {activeTpl.column_layout} &bull; {activeTpl.page_limit}
            </div>
          ) : null;
        })()}

        <label className="flex flex-col gap-1">
          <span className="font-medium text-muted-foreground">Literature Cutoff (YYYY-MM)</span>
          <input
            type="text"
            pattern="\d{4}-\d{2}"
            placeholder="2025-03"
            disabled={isRunning}
            value={config.researchCutoff}
            onChange={(e) => update("researchCutoff", e.target.value)}
            className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </label>
      </div>

      {/* Plotting & Refinement Loops */}
      <div className="flex flex-col gap-3 text-xs border-t border-border pt-3">
        <label className="flex items-center justify-between cursor-pointer select-none">
          <span className="font-medium">Enable Figure Generation (PaperBanana)</span>
          <input
            type="checkbox"
            checked={config.usePlotting}
            disabled={isRunning}
            onChange={(e) => update("usePlotting", e.target.checked)}
            className="rounded border-border text-primary"
          />
        </label>

        <label className="flex flex-col gap-1">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Max Critic Rounds</span>
            <span className="font-mono font-semibold">{config.plottingMaxCriticRounds}</span>
          </div>
          <input
            type="range"
            min={1}
            max={5}
            step={1}
            disabled={isRunning || !config.usePlotting}
            value={config.plottingMaxCriticRounds}
            onChange={(e) => update("plottingMaxCriticRounds", Number(e.target.value))}
          />
        </label>

        <label className="flex flex-col gap-1">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Max Reflection Rounds</span>
            <span className="font-mono font-semibold">{config.maxReflections}</span>
          </div>
          <input
            type="range"
            min={0}
            max={5}
            step={1}
            disabled={isRunning}
            value={config.maxReflections}
            onChange={(e) => update("maxReflections", Number(e.target.value))}
          />
        </label>

        <label className="flex flex-col gap-1">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Max Formatting Loops</span>
            <span className="font-mono font-semibold">{config.maxFormattingLoops}</span>
          </div>
          <input
            type="range"
            min={0}
            max={3}
            step={1}
            disabled={isRunning}
            value={config.maxFormattingLoops}
            onChange={(e) => update("maxFormattingLoops", Number(e.target.value))}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="font-medium text-muted-foreground">Notification Email (Optional)</span>
          <input
            type="email"
            placeholder="researcher@university.edu"
            disabled={isRunning}
            value={config.recipientEmail}
            onChange={(e) => update("recipientEmail", e.target.value)}
            className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </label>
      </div>

      {/* API & Search Keys Modal */}
      <Modal
        isOpen={isKeysOpen}
        onClose={() => setIsKeysOpen(false)}
        title="LLM, Search & Academic API Credentials"
        description="Stored locally inside app data directory (`paper_orchestra_config.json`). Blank password fields preserve existing saved keys."
        maxWidth="lg"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setIsKeysOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={handleSaveKeys}>
              Save Credentials
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <SecretField
            label={`Gemini API Key ${settings?.has_gemini_api_key ? "(Configured)" : ""}`}
            value={geminiKey}
            onChange={setGeminiKey}
            placeholder="AIza..."
          />
          <SecretField
            label={`OpenAI API Key ${settings?.has_openai_api_key ? "(Configured)" : ""}`}
            value={openaiKey}
            onChange={setOpenaiKey}
            placeholder="Enter OpenAI API key..."
          />
          <label className="flex flex-col gap-1">
            <span className="font-medium text-muted-foreground">Vertex AI Project</span>
            <input
              type="text"
              value={vertexProject}
              onChange={(e) => setVertexProject(e.target.value)}
              placeholder="my-gcp-project"
              className="rounded-md border border-border bg-background px-2.5 py-1.5"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium text-muted-foreground">Vertex AI Location</span>
            <input
              type="text"
              value={vertexLocation}
              onChange={(e) => setVertexLocation(e.target.value)}
              placeholder="us-central1"
              className="rounded-md border border-border bg-background px-2.5 py-1.5"
            />
          </label>
          <SecretField
            label={`Vertex AI Access Token ${settings?.has_vertex_ai_config ? "(Optional override)" : ""}`}
            value={vertexToken}
            onChange={setVertexToken}
            placeholder="Optional bearer token (else gcloud CLI)"
          />
          <SecretField
            label={`Semantic Scholar API Key ${settings?.has_semantic_scholar_api_key ? "(Configured)" : ""}`}
            value={s2Key}
            onChange={setS2Key}
            placeholder="Optional X-API-KEY"
          />
          <SecretField
            label={`Tavily API Key ${settings?.has_tavily_api_key ? "(Configured)" : ""}`}
            value={tavilyKey}
            onChange={setTavilyKey}
            placeholder="tvly-..."
          />
          <SecretField
            label={`Serper API Key ${settings?.has_serper_api_key ? "(Configured)" : ""}`}
            value={serperKey}
            onChange={setSerperKey}
            placeholder="Serper search key..."
          />
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="font-medium text-muted-foreground">OpenAI Fallback Web Search Adapter</span>
            <select
              value={searchProvider}
              onChange={(e) => setSearchProvider(e.target.value as WebSearchProvider)}
              className="rounded-md border border-border bg-background px-2.5 py-1.5"
            >
              <option value="auto">Auto (Tavily → Serper → DuckDuckGo + Semantic Scholar)</option>
              <option value="tavily">Tavily</option>
              <option value="serper">Serper</option>
              <option value="duck_duck_go">DuckDuckGo + Semantic Scholar (Zero-Key)</option>
            </select>
          </label>
        </div>
      </Modal>

      {/* SMTP Config Modal */}
      <Modal
        isOpen={isSmtpOpen}
        onClose={() => setIsSmtpOpen(false)}
        title="SMTP TLS/SSL Notification Settings"
        description="Optional email alert with Final PDF & latex_source.zip attached upon completion."
        maxWidth="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setIsSmtpOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={handleSaveSmtp}>
              Save SMTP Config
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3 text-xs">
          <label className="flex flex-col gap-1">
            <span className="font-medium text-muted-foreground">SMTP Host</span>
            <input
              type="text"
              value={smtpHost}
              onChange={(e) => setSmtpHost(e.target.value)}
              className="rounded-md border border-border bg-background px-2.5 py-1.5"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium text-muted-foreground">Port (Default 465 SSL/TLS)</span>
            <input
              type="number"
              value={smtpPort}
              onChange={(e) => setSmtpPort(e.target.value)}
              className="rounded-md border border-border bg-background px-2.5 py-1.5"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium text-muted-foreground">Username</span>
            <input
              type="text"
              value={smtpUser}
              onChange={(e) => setSmtpUser(e.target.value)}
              className="rounded-md border border-border bg-background px-2.5 py-1.5"
            />
          </label>
          <SecretField
            label={`SMTP App Password ${settings?.has_smtp_password ? "(Configured)" : ""}`}
            value={smtpPassword}
            onChange={setSmtpPassword}
            placeholder="Leave blank to keep existing password"
          />
          <label className="flex flex-col gap-1">
            <span className="font-medium text-muted-foreground">From Address</span>
            <input
              type="email"
              value={smtpFrom}
              onChange={(e) => setSmtpFrom(e.target.value)}
              className="rounded-md border border-border bg-background px-2.5 py-1.5"
            />
          </label>
        </div>
      </Modal>
    </aside>
  );
};

const StatusPill: React.FC<{ label: string; ok: boolean; detail?: string }> = ({
  label,
  ok,
  detail,
}) => (
  <div
    title={detail || (ok ? "Ready" : "Not configured")}
    className={`flex items-center gap-1 rounded px-2 py-1 border ${
      ok
        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
        : "bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300"
    }`}
  >
    {ok ? <CheckCircle2 className="w-3 h-3 shrink-0" /> : <XCircle className="w-3 h-3 shrink-0" />}
    <span className="truncate font-medium">{label}</span>
  </div>
);

const SecretField: React.FC<{
  label: string;
  value: string;
  onChange: (val: string) => void;
  placeholder: string;
}> = ({ label, value, onChange, placeholder }) => (
  <label className="flex flex-col gap-1">
    <span className="font-medium text-muted-foreground">{label}</span>
    <input
      type="password"
      autoComplete="off"
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      className="rounded-md border border-border bg-background px-2.5 py-1.5"
    />
  </label>
);
