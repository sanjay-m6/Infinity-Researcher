import React from "react";
import { useAppUpdater } from "./useAppUpdater";
import { getAppPlatform, openExternalUrl, type AppPlatformInfo } from "../../lib/desktop-api";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import {
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Download,
  RefreshCw,
  BellRing,
  ChevronDown,
  ChevronUp,
} from "lucide-react";

export interface UpdateSettingsCardProps {
  currentVersion?: string;
}

export const UpdateSettingsCard: React.FC<UpdateSettingsCardProps> = ({
  currentVersion = "0.2.2",
}) => {
  const {
    status,
    updateInfo,
    progress,
    errorMessage,
    errorPhase,
    lastChecked,
    autoCheckEnabled,
    isTauri,
    checkForUpdates,
    downloadAndInstall,
    restartToApply,
    dismissUpdate,
    setAutoCheckEnabled,
  } = useAppUpdater(currentVersion);

  const [showNotes, setShowNotes] = React.useState(true);
  const [platform, setPlatform] = React.useState<AppPlatformInfo | null>(null);

  React.useEffect(() => {
    let active = true;
    void getAppPlatform()
      .then((info) => {
        if (active) setPlatform(info);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const formatBytes = (bytes: number): string => {
    if (bytes <= 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  return (
    <section
      aria-label="Application Updates"
      className="p-5 rounded-2xl bg-card border border-border shadow-sm space-y-5"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border-subtle pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-foreground">
              Application Updates & Releases
            </h3>
            <Badge variant="primary" size="sm">
              v{currentVersion}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Signed automatic delivery powered by Minisign Ed25519 cryptography.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={status === "checking" || status === "downloading"}
            onClick={() => void checkForUpdates(true)}
            aria-label="Check for new updates now"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 mr-1.5 ${
                status === "checking" ? "animate-spin text-primary" : ""
              }`}
            />
            <span>{status === "checking" ? "Checking..." : "Check for Updates"}</span>
          </Button>
        </div>
      </div>

      {/* Main Status Display */}
      {status === "checking" && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-primary/10 border border-primary/25 text-primary">
          <RefreshCw className="w-5 h-5 text-primary animate-spin shrink-0" />
          <div className="text-xs space-y-0.5">
            <p className="font-semibold">Querying release distribution network...</p>
            <p className="text-primary/80">
              Verifying release manifest signature against embedded public keys.
            </p>
          </div>
        </div>
      )}

      {status === "up-to-date" && (
        <div className="flex items-center gap-3 p-4 rounded-xl bg-success-muted border border-success/25 text-success">
          <CheckCircle2 className="w-5 h-5 text-success shrink-0" />
          <div className="text-xs space-y-0.5">
            <p className="font-semibold">You are running the latest version.</p>
            <p className="text-success/80">
              Infinity Researcher v{currentVersion} is completely up to date.
            </p>
          </div>
        </div>
      )}

      {status === "error" && (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4 rounded-xl bg-destructive-muted border border-destructive/25 text-destructive">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
            <div className="text-xs space-y-1">
              <p className="font-semibold">
                {errorPhase === "download" ? "Update download failed" : "Update check failed"}
              </p>
              <p className="text-destructive font-mono text-[11px]">
                {errorMessage || "Unable to contact release repository."}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void (errorPhase === "download" && updateInfo
                  ? downloadAndInstall()
                  : checkForUpdates(true))
              }
              className="shrink-0 text-destructive border-destructive/25"
            >
              <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
              {errorPhase === "download" ? "Retry Download" : "Retry Check"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                void openExternalUrl(
                  "https://github.com/sanjay-m6/Infinity-Researcher/releases"
                )
              }
              className="text-xs text-destructive hover:bg-destructive-muted"
            >
              GitHub Releases
            </Button>
          </div>
        </div>
      )}

      {status === "available" && updateInfo && (
        <div className="p-4 rounded-xl bg-surface-muted border border-primary/25 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Download className="w-4 h-4 text-primary shrink-0" strokeWidth={1.5} />
              <span className="text-sm font-semibold text-foreground tabular-nums">
                New update available: v{updateInfo.version}
              </span>
              {updateInfo.date && (
                <span className="text-xs text-muted-foreground">
                  Released {updateInfo.date.split("T")[0]}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                onClick={() => void downloadAndInstall()}
              >
                <Download className="w-3.5 h-3.5 mr-1.5" />
                {updateInfo.isExternalDownload ? "Download Installer" : "Download & Install"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={dismissUpdate}
                className="text-muted-foreground hover:text-foreground"
              >
                Remind Me Later
              </Button>
            </div>
          </div>

          {updateInfo.body && (
            <div className="rounded-lg bg-surface-muted border border-border p-3 space-y-2">
              <button
                type="button"
                onClick={() => setShowNotes(!showNotes)}
                className="flex items-center justify-between w-full text-xs font-semibold text-foreground hover:text-primary transition-colors cursor-pointer"
              >
                <span>What's New in v{updateInfo.version}</span>
                {showNotes ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>

              {showNotes && (
                <div className="text-xs text-foreground whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto pt-1 border-t border-border-subtle">
                  {updateInfo.body}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {status === "downloading" && progress && (
        <div className="p-4 rounded-xl bg-primary/10 border border-primary/25 space-y-3">
          <div className="flex items-center justify-between text-xs font-semibold text-primary">
            <span className="flex items-center gap-2">
              <Download className="w-4 h-4 text-primary" strokeWidth={1.5} />
              Downloading signed package ({progress.percentage}%)
            </span>
            <span className="font-mono text-[11px] text-primary tabular-nums">
              {formatBytes(progress.downloaded)} / {formatBytes(progress.total)}
            </span>
          </div>

          {/* Progress Bar */}
          <div className="w-full h-2 rounded-full bg-primary/15 overflow-hidden">
            <div
              className="h-full bg-primary transition-transform duration-200 origin-left"
              style={{ transform: `scaleX(${Math.max(0.05, progress.percentage / 100)})` }}
            />
          </div>

          <p className="text-[11px] text-muted-foreground">
            Verifying cryptographic signature in background. Please do not close the app.
          </p>
        </div>
      )}

      {status === "downloaded" && (
        <div className="p-4 rounded-xl bg-success-muted border border-success/25 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-success shrink-0 mt-0.5" />
              <div className="text-xs space-y-1">
                <p className="font-semibold text-success">
                  {updateInfo?.downloadedPath && updateInfo.isNativeSigned === false
                    ? updateInfo.installerLaunched
                      ? "Installer Downloaded & Launched"
                      : "Installer Downloaded & Verified"
                    : "Update Ready to Install"}
                </p>
                <p className="text-success">
                  {updateInfo?.downloadedPath && updateInfo.isNativeSigned === false
                    ? `Package staged at ${updateInfo.downloadedPath}${updateInfo.sha256Verified ? " (SHA-256 verified)" : ""}. Follow the installer prompt to complete upgrading.`
                    : "The update has been downloaded, verified, and staged. Restart now to finalize installation."}
                </p>
              </div>
            </div>

            {(!updateInfo?.downloadedPath || updateInfo.isNativeSigned !== false) && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => void restartToApply()}
                className="bg-success hover:bg-success shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                Restart to Finish Update
              </Button>
            )}
          </div>

          <p className="text-[11px] text-muted-foreground border-t border-success/25 pt-2">
            Safe Upgrade Guarantee: Your research database, notes, tags, and local papers
            will remain 100% intact.
          </p>
        </div>
      )}

      {/* Settings Options Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs border-t border-border-subtle">
        {/* Auto check toggle */}
        <div className="flex items-center justify-between p-3 rounded-xl bg-background/80 border border-border">
          <div className="flex items-center gap-2">
            <BellRing className="w-4 h-4 text-muted-foreground" />
            <span className="font-medium text-foreground">
              Automatic Update Checking
            </span>
          </div>
          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              className="sr-only peer"
              checked={autoCheckEnabled}
              onChange={(e) => setAutoCheckEnabled(e.target.checked)}
              aria-label="Toggle automatic update checks"
            />
          <div className="w-9 h-5 bg-accent peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-card after:border-border after:border after:rounded-full after:h-4 after:w-4 after:transition-transform peer-checked:bg-primary"></div>
          </label>
        </div>

      </div>

      {/* Footer Info */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground pt-1">
        <span>
          Last checked: {lastChecked ? lastChecked : "Never during this session"}
        </span>
        <span>
          Platform:{" "}
          {isTauri && platform
            ? `${platform.os.toUpperCase()} (${platform.arch}) · ${platform.target_triple || platform.family || platform.arch || "x86_64"}`
            : isTauri
              ? "Native Desktop"
              : "Web Preview"}
        </span>
      </div>
    </section>
  );
};
