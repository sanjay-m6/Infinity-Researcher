import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Cpu,
  Download,
  AlertCircle,
  Zap,
  Play,
  Square,
  Loader2,
  HardDrive,
  CheckCircle2,
  ShieldCheck,
  Box,
} from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { Progress } from "../../../components/ui/Progress";
import { Badge } from "../../../components/ui/Badge";
import { Modal } from "../../../components/ui/Modal";
import {
  getHardwareProfile,
  listInstalledAiModels,
  startInAppAiEngine,
  stopInAppAiEngine,
  getAiEngineStatus,
  downloadAiModel,
  type HardwareProfile,
  type InstalledModelInfo,
  type LocalAiStatus,
  type DownloadProgress,
} from "../../../lib/desktop-api";

export interface ModelTier {
  id:
    | "deepseek-r1-8b"
    | "qwen2.5-7b"
    | "llama-3.1-8b"
    | "qwen2.5-3b"
    | "mistral-7b"
    | string;
  tierName: string;
  targetHardware: string;
  filename: string;
  downloadSizeMb: number;
  downloadUrl: string;
  description: string;
  minRamGb: number;
  badge: string;
  highlight: string;
  category:
    | "Reasoning"
    | "Extraction"
    | "Writing"
    | "Compact"
    | "Tool Use";
  accentColor: string;
}

export const MODEL_TIERS: ModelTier[] = [
  {
    id: "deepseek-r1-8b",
    tierName: "DeepSeek-R1 Distill Qwen 8B",
    targetHardware: "8–16 GB RAM",
    filename: "DeepSeek-R1-Distill-Qwen-8B-Q4_K_M.gguf",
    downloadSizeMb: 4920,
    downloadUrl:
      "https://huggingface.co/bartowski/DeepSeek-R1-Distill-Qwen-8B-GGUF/resolve/main/DeepSeek-R1-Distill-Qwen-8B-Q4_K_M.gguf",
    description:
      "8B distilled reasoning model in Q4_K_M quantization with 32k context window (8k default in sidecar). Suited for step-by-step analysis, formula checks, and multi-paper comparison on CPU or GPU.",
    minRamGb: 8,
    badge: "Recommended",
    highlight: "Q4_K_M · 32k max ctx",
    category: "Reasoning",
    accentColor: "bg-primary/10 text-primary border-primary/20",
  },
  {
    id: "qwen2.5-7b",
    tierName: "Qwen 2.5 7B Instruct",
    targetHardware: "8–16 GB RAM",
    filename: "qwen2.5-7b-instruct-q4_k_m.gguf",
    downloadSizeMb: 4680,
    downloadUrl:
      "https://huggingface.co/Qwen/Qwen2.5-7B-Instruct-GGUF/resolve/main/qwen2.5-7b-instruct-q4_k_m.gguf",
    description:
      "7B instruction-tuned model in Q4_K_M quantization supporting up to 128k context (8k default in sidecar). Suited for structured JSON extraction, matrix summaries, and grounded QA on CPU or GPU.",
    minRamGb: 8,
    badge: "128k context",
    highlight: "Q4_K_M · Structured output",
    category: "Extraction",
    accentColor: "bg-surface-muted border-border text-muted-foreground",
  },
  {
    id: "llama-3.1-8b",
    tierName: "Llama 3.1 8B Instruct",
    targetHardware: "8–16 GB RAM",
    filename: "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf",
    downloadSizeMb: 4920,
    downloadUrl:
      "https://huggingface.co/bartowski/Meta-Llama-3.1-8B-Instruct-GGUF/resolve/main/Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf",
    description:
      "8B instruction-tuned model in Q4_K_M quantization with 128k context support (8k default in sidecar). Suited for drafting, rewriting, summarization, and prose editing on CPU or GPU.",
    minRamGb: 8,
    badge: "General text",
    highlight: "Q4_K_M · 128k max ctx",
    category: "Writing",
    accentColor: "bg-surface-muted border-border text-muted-foreground",
  },
  {
    id: "qwen2.5-3b",
    tierName: "Qwen 2.5 3B Instruct",
    targetHardware: "4–8 GB RAM",
    filename: "qwen2.5-3b-instruct-q4_k_m.gguf",
    downloadSizeMb: 2090,
    downloadUrl:
      "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf",
    description:
      "3B compact instruction model in Q4_K_M quantization with 32k context support. Uses about 2.1 GB on disk for lower-memory laptops running CPU-only summarization and short QA.",
    minRamGb: 4,
    badge: "Low memory",
    highlight: "Q4_K_M · Compact CPU",
    category: "Compact",
    accentColor: "bg-surface-muted border-border text-muted-foreground",
  },
  {
    id: "mistral-7b",
    tierName: "Mistral 7B Instruct v0.3",
    targetHardware: "8–16 GB RAM",
    filename: "Mistral-7B-Instruct-v0.3-Q4_K_M.gguf",
    downloadSizeMb: 4400,
    downloadUrl:
      "https://huggingface.co/bartowski/Mistral-7B-Instruct-v0.3-GGUF/resolve/main/Mistral-7B-Instruct-v0.3-Q4_K_M.gguf",
    description:
      "7B instruction model in Q4_K_M quantization with 32k context window and function-calling support. Suited for structured tool prompts, citation formatting, and general QA on CPU or GPU.",
    minRamGb: 8,
    badge: "Function calling",
    highlight: "Q4_K_M · 32k max ctx",
    category: "Tool Use",
    accentColor: "bg-surface-muted border-border text-muted-foreground",
  },
];

interface InAppModelManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onStatusChange?: (status: LocalAiStatus) => void;
}

export const InAppModelManagerModal: React.FC<InAppModelManagerModalProps> = ({
  isOpen,
  onClose,
  onStatusChange,
}) => {
  const [panelTab, setPanelTab] = useState<"catalog" | "installed" | "cloud">("catalog");
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);
  const [installedModels, setInstalledModels] = useState<InstalledModelInfo[]>([]);
  const [engineStatus, setEngineStatus] = useState<LocalAiStatus>({
    is_running: false,
    port: 11435,
    active_model: null,
    endpoint: "http://127.0.0.1:11435",
  });
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgress | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [groqKey, setGroqKey] = useState("");
  const [saveKeySuccess, setSaveKeySuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const onStatusChangeRef = useRef(onStatusChange);
  const lastReportedStatusRef = useRef<string>("");

  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  // Refresh hardware, installed models, and server status
  // Stable ref avoids infinite effect loops when callers pass inline onStatusChange arrows.
  const refreshState = useCallback(async (forceNotify = false) => {
    try {
      const [hw, installed, status] = await Promise.all([
        getHardwareProfile(),
        listInstalledAiModels(),
        getAiEngineStatus(),
      ]);
      setHardware(hw);
      setInstalledModels(installed);
      setEngineStatus(status);

      const statusKey = `${status.is_running}|${status.port}|${status.active_model ?? ""}|${status.endpoint ?? ""}`;
      if (forceNotify || statusKey !== lastReportedStatusRef.current) {
        lastReportedStatusRef.current = statusKey;
        onStatusChangeRef.current?.(status);
      }
    } catch (err) {
      console.error("Failed to load local AI engine info:", err);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void (async () => {
      try {
        const [hw, installed, status] = await Promise.all([
          getHardwareProfile(),
          listInstalledAiModels(),
          getAiEngineStatus(),
        ]);
        if (!active) return;
        setHardware(hw);
        setInstalledModels(installed);
        setEngineStatus(status);

        const statusKey = `${status.is_running}|${status.port}|${status.active_model ?? ""}|${status.endpoint ?? ""}`;
        if (statusKey !== lastReportedStatusRef.current) {
          lastReportedStatusRef.current = statusKey;
          onStatusChangeRef.current?.(status);
        }
      } catch (err) {
        console.error("Failed to load local AI engine info:", err);
      }
    })();
    const saved = localStorage.getItem("groq_api_key") || "";
    setGroqKey(saved);
    setErrorMessage(null);
    return () => {
      active = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleStartDownload = async (tier: ModelTier) => {
    setDownloadingId(tier.id);
    setDownloadProgress({
      downloaded_bytes: 0,
      total_bytes: tier.downloadSizeMb * 1024 * 1024,
      percentage: 0,
      status: "downloading",
    });
    setErrorMessage(null);

    try {
      await downloadAiModel(tier.id, (prog) => {
        setDownloadProgress(prog);
      });
      await refreshState(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(`Download failed: ${msg}`);
    } finally {
      setDownloadingId(null);
    }
  };

  const handleStartEngine = async (filename: string) => {
    setIsStarting(true);
    setErrorMessage(null);
    try {
      const res = await startInAppAiEngine(filename);
      setEngineStatus(res);
      onStatusChange?.(res);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(`Failed to start sidecar engine: ${msg}`);
    } finally {
      setIsStarting(false);
    }
  };

  const handleStopEngine = async () => {
    try {
      await stopInAppAiEngine();
      const status = await getAiEngineStatus();
      setEngineStatus(status);
      onStatusChange?.(status);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMessage(`Failed to stop sidecar: ${msg}`);
    }
  };

  const handleSaveGroqKey = () => {
    localStorage.setItem("groq_api_key", groqKey.trim());
    setSaveKeySuccess(true);
    setTimeout(() => setSaveKeySuccess(false), 2000);
  };

  const getOptimalMatchLabel = (hw: HardwareProfile | null) => {
    if (!hw) return "Evaluating hardware...";
    const ramGb = hw.total_ram_mb / 1024;
    if (ramGb >= 12) {
      return "Suggested: DeepSeek-R1 8B or Qwen 2.5 7B";
    } else if (ramGb >= 7) {
      return "Suggested: Qwen 2.5 7B or Llama 3.1 8B";
    } else {
      return "Suggested: Qwen 2.5 3B";
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="In-App AI Engine & Model Panel"
      description="Local GGUF runtime (llama.cpp sidecar) — run quantized open-weight models on your machine without telemetry."
      maxWidth="3xl"
      bodyClassName="flex-1 min-h-0 flex flex-col overflow-hidden p-0"
      footer={
        <div className="flex items-center justify-between gap-4 w-full text-xs text-muted-foreground">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
            <span className="truncate">
              Auto-configures --mmap, 4-bit KV cache, and 8k context for 8–16 GB RAM
            </span>
          </div>
          <Button variant="secondary" size="sm" onClick={onClose} className="text-xs shrink-0">
            Done
          </Button>
        </div>
      }
    >
      {/* Hardware Status Banner */}
      <div className="px-6 py-3 bg-surface-muted border-b border-border flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
        <div className="flex items-center gap-4">
          <span className="text-muted-foreground flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
            <span>System RAM:</span>{" "}
            <strong className="text-foreground font-mono tabular-nums font-medium">
              {hardware ? `${(hardware.total_ram_mb / 1024).toFixed(1)} GB` : "—"}
            </strong>
          </span>
          <span className="text-muted-foreground flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
            <span>CPU cores:</span>{" "}
            <strong className="text-foreground font-mono tabular-nums font-medium">
              {hardware ? hardware.cpu_cores : "—"}
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] px-2.5 py-1 rounded-md bg-card text-muted-foreground border border-border">
            {getOptimalMatchLabel(hardware)}
          </span>

          {engineStatus.is_running && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono tabular-nums bg-success-muted text-success border border-success/25">
              <span className="w-1.5 h-1.5 rounded-full bg-success" />
              <span>Running :{engineStatus.port}</span>
            </span>
          )}
        </div>
      </div>

      {/* Panel Navigation Tabs */}
      <div className="px-6 pt-3 border-b border-border flex items-center gap-2 bg-card shrink-0">
        <button
          type="button"
          onClick={() => setPanelTab("catalog")}
          className={`px-3 py-2 text-xs font-medium rounded-t-lg border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
            panelTab === "catalog"
              ? "border-primary text-primary bg-primary/5"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <Box className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span className="tabular-nums">Open-weight models ({MODEL_TIERS.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setPanelTab("installed")}
          className={`px-3 py-2 text-xs font-medium rounded-t-lg border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
            panelTab === "installed"
              ? "border-primary text-primary bg-primary/5"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <HardDrive className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span className="tabular-nums">Installed storage ({installedModels.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setPanelTab("cloud")}
          className={`px-3 py-2 text-xs font-medium rounded-t-lg border-b-2 transition-colors cursor-pointer flex items-center gap-1.5 ${
            panelTab === "cloud"
              ? "border-primary text-primary bg-primary/5"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <Zap className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>Cloud API backup</span>
        </button>
      </div>

      {/* Error Banner */}
      {errorMessage && (
        <div className="px-6 py-2.5 bg-destructive-muted border-b border-destructive/25 text-destructive text-xs flex items-center gap-2 shrink-0">
          <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Tab 1: Catalog of Open-Weight Models */}
      {panelTab === "catalog" && (
        <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-3">
          {MODEL_TIERS.map((tier) => {
            const isInstalled = installedModels.some(
              (m) => m.filename === tier.filename
            );
            const isActive =
              engineStatus.is_running && engineStatus.active_model === tier.filename;
            const isDownloading = downloadingId === tier.id;

            return (
              <div
                key={tier.id}
                className={`p-4 rounded-xl border transition-colors ${
                  isActive
                    ? "border-success/40 bg-success-muted/40"
                    : "border-border bg-card hover:bg-surface-muted/50"
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        {tier.tierName}
                      </h3>
                      <span
                        className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${tier.accentColor}`}
                      >
                        {tier.badge}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-md bg-surface-muted text-muted-foreground border border-border">
                        {tier.targetHardware}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                        {(tier.downloadSizeMb / 1024).toFixed(1)} GB
                      </span>
                      {isActive && (
                        <span className="text-[11px] px-2 py-0.5 rounded-md bg-success-muted text-success border border-success/25 font-medium flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-success" />
                          Active model
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {tier.description}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-muted-foreground">
                      <span className="font-mono bg-surface-muted px-2 py-0.5 rounded-md border border-border">
                        {tier.filename}
                      </span>
                      <span>·</span>
                      <span className="font-medium text-foreground">
                        {tier.highlight}
                      </span>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="shrink-0 flex items-center gap-2 self-start sm:self-center">
                    {isActive ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleStopEngine}
                        className="text-xs text-destructive border-destructive/25 hover:bg-destructive-muted"
                      >
                        <Square className="w-3.5 h-3.5 mr-1 fill-current" strokeWidth={1.5} />
                        Stop engine
                      </Button>
                    ) : isInstalled ? (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={isStarting}
                        onClick={() => handleStartEngine(tier.filename)}
                        className="text-xs"
                      >
                        {isStarting ? (
                          <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" strokeWidth={1.5} />
                        ) : (
                          <Play className="w-3.5 h-3.5 mr-1 fill-current" strokeWidth={1.5} />
                        )}
                        Start engine
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isDownloading}
                        onClick={() => handleStartDownload(tier)}
                        className="text-xs"
                      >
                        {isDownloading ? (
                          <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" strokeWidth={1.5} />
                        ) : (
                          <Download className="w-3.5 h-3.5 mr-1" strokeWidth={1.5} />
                        )}
                        {isDownloading ? "Downloading..." : "Download GGUF"}
                      </Button>
                    )}
                  </div>
                </div>

                {/* Live Download Progress */}
                {isDownloading && downloadProgress && (
                  <div className="mt-3 pt-3 border-t border-border-subtle space-y-2">
                    <div className="flex justify-between text-[11px] font-mono tabular-nums text-muted-foreground">
                      <span>
                        {(downloadProgress.downloaded_bytes / (1024 * 1024)).toFixed(1)}{" "}
                        MB / {(downloadProgress.total_bytes / (1024 * 1024)).toFixed(1)}{" "}
                        MB
                      </span>
                      <span className="font-semibold text-primary">
                        {downloadProgress.percentage.toFixed(1)}%
                      </span>
                    </div>
                    <Progress
                      value={downloadProgress.percentage}
                      max={100}
                      className="h-1.5"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Tab 2: Installed Models Storage */}
      {panelTab === "installed" && (
        <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-3">
          <div className="p-3 rounded-xl bg-surface-muted border border-border flex items-center justify-between text-xs text-foreground">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-success" strokeWidth={1.5} />
              <span className="tabular-nums">
                {installedModels.length} local model
                {installedModels.length === 1 ? "" : "s"} ready for offline inference
              </span>
            </div>
            <span className="font-mono tabular-nums text-[11px] text-muted-foreground">
              Total:{" "}
              {(installedModels.reduce((acc, m) => acc + m.size_mb, 0) / 1024).toFixed(
                2
              )}{" "}
              GB
            </span>
          </div>

          {installedModels.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted-foreground border border-dashed rounded-xl border-border">
              No local models downloaded yet. Choose a model from the catalog tab
            </div>
          ) : (
            installedModels.map((model) => {
              const isActive =
                engineStatus.is_running && engineStatus.active_model === model.filename;
              return (
                <div
                  key={model.filename}
                  className={`p-4 rounded-xl border transition-colors ${
                    isActive
                      ? "border-success/40 bg-success-muted/40"
                      : "border-border bg-card"
                  }`}
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-medium text-foreground font-mono truncate">
                          {model.filename}
                        </h3>
                        <Badge
                          variant="outline"
                          size="sm"
                          className="font-mono tabular-nums"
                        >
                          {model.size_mb} MB
                        </Badge>
                        {isActive && (
                          <Badge
                            variant="success"
                            size="sm"
                            className="font-mono tabular-nums"
                          >
                            Active · Port 11435
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground truncate font-mono">
                        {model.full_path}
                      </p>
                    </div>

                    <div className="shrink-0 flex items-center gap-2">
                      {isActive ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={handleStopEngine}
                          className="text-xs text-destructive border-destructive/25 hover:bg-destructive-muted"
                        >
                          <Square className="w-3.5 h-3.5 mr-1 fill-current" strokeWidth={1.5} />
                          Stop engine
                        </Button>
                      ) : (
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={isStarting}
                          onClick={() => handleStartEngine(model.filename)}
                          className="text-xs"
                        >
                          {isStarting ? (
                            <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" strokeWidth={1.5} />
                          ) : (
                            <Play className="w-3.5 h-3.5 mr-1 fill-current" strokeWidth={1.5} />
                          )}
                          Start engine
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Tab 3: Cloud API Backup */}
      {panelTab === "cloud" && (
        <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-4">
          <div className="p-4 rounded-xl border border-border bg-surface-muted/50 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-card border border-border text-muted-foreground">
                  <Zap className="w-4 h-4" strokeWidth={1.5} />
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-foreground">
                    Groq Cloud API backup
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    Runs remotely without local RAM usage for low-power machines or batch
                    extraction.
                  </p>
                </div>
              </div>
              <Badge variant="outline" size="sm">
                Cloud backup
              </Badge>
            </div>

            <div className="pt-2">
              <label className="text-[11px] font-medium text-foreground block mb-1.5">
                Groq API key (free tier supported)
              </label>
              <div className="flex gap-2">
                <input
                  type="password"
                  placeholder="gsk_..."
                  value={groqKey}
                  onChange={(e) => setGroqKey(e.target.value)}
                  className="flex-1 px-3 py-2 text-xs rounded-lg border border-input bg-card text-foreground font-mono focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleSaveGroqKey}
                  className="text-xs px-4"
                >
                  {saveKeySuccess ? "Saved" : "Save key"}
                </Button>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-card border border-border text-[11px] text-muted-foreground space-y-1">
              <div className="flex items-center gap-1.5 text-foreground font-medium">
                <ShieldCheck className="w-3.5 h-3.5 text-success" strokeWidth={1.5} />
                <span>Privacy note</span>
              </div>
              <p>
                Keys are stored locally in application storage. Requests sent to Groq
                leave your device.
              </p>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
};
