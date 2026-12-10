/**
 * Infinity Researcher — In-App Updater Service Hook
 * Integrates Tauri v2 @tauri-apps/plugin-updater & @tauri-apps/plugin-process with a
 * SHA-256 verified Rust GitHub Release fallback so 404 asset mismatches or unsigned drafts recover cleanly.
 */

import { useState, useEffect, useCallback, useRef } from "react";
import { check, Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import {
  getErrorMessage,
  checkAppUpdateFallback,
  downloadAndLaunchUpdateInstaller,
  openExternalUrl,
  type FallbackReleaseAssetInfo,
  type UpdateDownloadProgressPayload,
} from "../../lib/desktop-api";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "up-to-date"
  | "downloading"
  | "downloaded"
  | "error";

export type UpdateErrorPhase = "check" | "download" | null;

export interface UpdateProgress {
  downloaded: number;
  total: number;
  percentage: number;
}

export interface UpdateDetails {
  version: string;
  body?: string;
  date?: string;
  downloadUrl?: string;
  installerName?: string;
  sha256sumsUrl?: string | null;
  isExternalDownload?: boolean;
  isNativeSigned?: boolean;
  downloadedPath?: string;
  sha256Verified?: boolean;
  installerLaunched?: boolean;
}

export interface UseAppUpdaterReturn {
  status: UpdateStatus;
  updateInfo: UpdateDetails | null;
  progress: UpdateProgress | null;
  errorMessage: string | null;
  errorPhase: UpdateErrorPhase;
  lastChecked: string | null;
  autoCheckEnabled: boolean;
  isTauri: boolean;
  checkForUpdates: (force?: boolean) => Promise<void>;
  downloadAndInstall: () => Promise<void>;
  restartToApply: () => Promise<void>;
  dismissUpdate: () => void;
  setAutoCheckEnabled: (enabled: boolean) => void;
}

const STORAGE_LAST_CHECKED = "infinity_updater_last_checked";
const STORAGE_DISMISSED_VER = "infinity_updater_dismissed_version";
const STORAGE_AUTO_CHECK = "infinity_updater_auto_check";

function isNewerVersion(remoteVer: string, currentVer: string): boolean {
  const parseParts = (v: string) =>
    v
      .replace(/^v/, "")
      .split("-")[0]
      .split(".")
      .map((n) => parseInt(n, 10) || 0);
  const r = parseParts(remoteVer);
  const c = parseParts(currentVer);
  for (let i = 0; i < Math.max(r.length, c.length); i++) {
    const rVal = r[i] || 0;
    const cVal = c[i] || 0;
    if (rVal > cVal) return true;
    if (rVal < cVal) return false;
  }
  return false;
}

function wasVersionRecentlyDismissed(version: string, force: boolean): boolean {
  if (force || typeof window === "undefined") return false;
  const raw = localStorage.getItem(STORAGE_DISMISSED_VER);
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as { version?: string; timestamp?: number };
    if (parsed.version === version && typeof parsed.timestamp === "number") {
      const ONE_DAY = 24 * 60 * 60 * 1000;
      return Date.now() - parsed.timestamp < ONE_DAY;
    }
  } catch {
    // ignore malformed storage
  }
  return false;
}

export function useAppUpdater(currentVersion = "0.2.0"): UseAppUpdaterReturn {
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [updateInfo, setUpdateInfo] = useState<UpdateDetails | null>(null);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorPhase, setErrorPhase] = useState<UpdateErrorPhase>(null);
  const [lastChecked, setLastChecked] = useState<string | null>(() => {
    return typeof window !== "undefined"
      ? localStorage.getItem(STORAGE_LAST_CHECKED)
      : null;
  });

  const [autoCheckEnabled, setAutoCheckState] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    const saved = localStorage.getItem(STORAGE_AUTO_CHECK);
    return saved === null ? true : saved === "true";
  });

  const updateRef = useRef<Update | null>(null);
  const fallbackRef = useRef<FallbackReleaseAssetInfo | null>(null);
  const isCheckingRef = useRef<boolean>(false);
  const statusRef = useRef<UpdateStatus>(status);
  statusRef.current = status;
  const hasAutoCheckedRef = useRef<boolean>(false);

  const isTauri =
    typeof window !== "undefined" &&
    Boolean(
      (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    );

  const setAutoCheckEnabled = (enabled: boolean) => {
    setAutoCheckState(enabled);
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_AUTO_CHECK, String(enabled));
    }
  };

  const dismissUpdate = () => {
    if (updateInfo?.version && typeof window !== "undefined") {
      const payload = JSON.stringify({
        version: updateInfo.version,
        timestamp: Date.now(),
      });
      localStorage.setItem(STORAGE_DISMISSED_VER, payload);
    }
    setStatus("idle");
    setUpdateInfo(null);
    setErrorMessage(null);
    setErrorPhase(null);
  };

  const checkForUpdates = useCallback(
    async (force = false) => {
      if (isCheckingRef.current || statusRef.current === "downloading") return;

      isCheckingRef.current = true;
      setStatus("checking");
      setErrorMessage(null);
      setErrorPhase(null);

      const nowStr = new Date().toLocaleString();
      setLastChecked(nowStr);
      if (typeof window !== "undefined") {
        localStorage.setItem(STORAGE_LAST_CHECKED, nowStr);
      }

      try {
        if (!isTauri) {
          setStatus("up-to-date");
          return;
        }

        // Run native updater check and canonical GitHub Releases metadata lookup together
        // so even if a published release has missing Minisign signatures or spaced asset URLs,
        // downloadAndInstall can transparently fall back to the verified live release asset.
        const [nativeResult, fallbackResult] = await Promise.allSettled([
          check({
            headers: {
              "User-Agent": "Infinity-Researcher-Desktop",
              Accept: "application/json",
            },
            timeout: 15000,
          }),
          checkAppUpdateFallback(),
        ]);

        const nativeUpdate =
          nativeResult.status === "fulfilled" ? nativeResult.value : null;
        const fallbackInfo =
          fallbackResult.status === "fulfilled" ? fallbackResult.value : null;

        fallbackRef.current = fallbackInfo;

        if (nativeUpdate && nativeUpdate.available) {
          if (wasVersionRecentlyDismissed(nativeUpdate.version, force)) {
            setStatus("idle");
            return;
          }

          updateRef.current = nativeUpdate;
          setUpdateInfo({
            version: nativeUpdate.version,
            body: nativeUpdate.body || fallbackInfo?.notes || undefined,
            date: nativeUpdate.date || fallbackInfo?.published_at || undefined,
            downloadUrl: fallbackInfo?.installer_url,
            installerName: fallbackInfo?.installer_name,
            sha256sumsUrl: fallbackInfo?.sha256sums_url,
            isNativeSigned: fallbackInfo ? fallbackInfo.has_minisign_signature : true,
          });
          setStatus("available");
          return;
        }

        if (fallbackInfo && isNewerVersion(fallbackInfo.version, currentVersion)) {
          if (wasVersionRecentlyDismissed(fallbackInfo.version, force)) {
            setStatus("idle");
            return;
          }

          updateRef.current = null;
          setUpdateInfo({
            version: fallbackInfo.version,
            body: fallbackInfo.notes ?? undefined,
            date: fallbackInfo.published_at ?? undefined,
            downloadUrl: fallbackInfo.installer_url,
            installerName: fallbackInfo.installer_name,
            sha256sumsUrl: fallbackInfo.sha256sums_url,
            isNativeSigned: false,
            isExternalDownload: !fallbackInfo.installer_name,
          });
          setStatus("available");
          return;
        }

        // Both native check and fallback resolved cleanly with no newer release
        if (
          (nativeUpdate && !nativeUpdate.available) ||
          fallbackResult.status === "fulfilled"
        ) {
          updateRef.current = null;
          setUpdateInfo(null);
          setStatus("up-to-date");
          return;
        }

        const reason =
          fallbackResult.status === "rejected"
            ? getErrorMessage(fallbackResult.reason, "")
            : nativeResult.status === "rejected"
              ? getErrorMessage(nativeResult.reason, "")
              : "";
        setErrorPhase("check");
        setErrorMessage(
          reason ||
            "Could not reach the release server. Verify internet access or open GitHub Releases."
        );
        setStatus("error");
      } catch (err: unknown) {
        setErrorPhase("check");
        setErrorMessage(
          getErrorMessage(err, "Unable to contact release repository.")
        );
        setStatus("error");
      } finally {
        isCheckingRef.current = false;
      }
    },
    [isTauri, currentVersion]
  );

  const downloadAndInstall = useCallback(async () => {
    const canTryNative =
      Boolean(updateRef.current) && updateInfo?.isNativeSigned !== false;
    const fallbackUrl =
      updateInfo?.downloadUrl || fallbackRef.current?.installer_url;
    const fallbackName =
      updateInfo?.installerName || fallbackRef.current?.installer_name || "";
    const sumsUrl =
      updateInfo?.sha256sumsUrl ?? fallbackRef.current?.sha256sums_url ?? null;

    if (!canTryNative && !fallbackUrl) {
      setErrorPhase("download");
      setErrorMessage("No verified update package is available for this platform.");
      setStatus("error");
      return;
    }

    setStatus("downloading");
    setErrorMessage(null);
    setErrorPhase(null);
    setProgress({ downloaded: 0, total: 0, percentage: 0 });

    // 1. Try native Minisign automatic update + relaunch when signature is present
    if (canTryNative && updateRef.current) {
      try {
        let totalBytes = 0;
        let downloadedBytes = 0;

        await updateRef.current.downloadAndInstall((event) => {
          if (event.event === "Started") {
            totalBytes = event.data.contentLength || 0;
            setProgress({ downloaded: 0, total: totalBytes, percentage: 0 });
          } else if (event.event === "Progress") {
            downloadedBytes += event.data.chunkLength;
            const percentage =
              totalBytes > 0
                ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
                : 0;
            setProgress({
              downloaded: downloadedBytes,
              total: totalBytes,
              percentage,
            });
          } else if (event.event === "Finished") {
            setProgress({
              downloaded: totalBytes,
              total: totalBytes,
              percentage: 100,
            });
          }
        });

        setStatus("downloaded");
        return;
      } catch (nativeErr) {
        console.warn(
          "Native signed updater failed; attempting Rust release asset fallback:",
          nativeErr
        );
        if (!fallbackUrl) {
          setErrorPhase("download");
          setErrorMessage(
            getErrorMessage(nativeErr, "Failed to download signed update package.")
          );
          setStatus("error");
          return;
        }
      }
    }

    // 2. Fallback: stream canonical GitHub Release installer in Rust + verify SHA-256 + launch
    if (fallbackUrl && fallbackName) {
      let unlisten: (() => void) | undefined;
      try {
        if (isTauri) {
          const { listen } = await import("@tauri-apps/api/event");
          unlisten = await listen<UpdateDownloadProgressPayload>(
            "app-updater:progress",
            (event) => {
              setProgress({
                downloaded: event.payload.downloaded,
                total: event.payload.total,
                percentage: event.payload.percentage,
              });
            }
          );
        }

        const result = await downloadAndLaunchUpdateInstaller(
          fallbackUrl,
          fallbackName,
          sumsUrl
        );
        setUpdateInfo((prev) =>
          prev
            ? {
                ...prev,
                isNativeSigned: false,
                downloadedPath: result.file_path,
                sha256Verified: result.sha256_verified,
                installerLaunched: result.launched,
              }
            : prev
        );
        setStatus("downloaded");
        return;
      } catch (err: unknown) {
        setErrorPhase("download");
        setErrorMessage(
          getErrorMessage(err, "Failed to download official release installer.")
        );
        setStatus("error");
        return;
      } finally {
        unlisten?.();
      }
    }

    // 3. Last resort: open canonical release page externally via Tauri opener
    if (fallbackUrl) {
      await openExternalUrl(fallbackUrl);
      setStatus("available");
    }
  }, [isTauri, updateInfo]);

  const restartToApply = useCallback(async () => {
    if (updateInfo?.downloadedPath && !updateInfo.isNativeSigned) {
      // Fallback installer was saved cleanly and launched externally
      return;
    }
    try {
      await relaunch();
    } catch (err: unknown) {
      const msg = getErrorMessage(
        err,
        "Unable to automatically restart. Please restart the app manually."
      );
      setErrorPhase("download");
      setErrorMessage(msg);
      setStatus("error");
    }
  }, [updateInfo]);

  // Run auto-check once on mount if enabled
  useEffect(() => {
    if (autoCheckEnabled && !hasAutoCheckedRef.current) {
      hasAutoCheckedRef.current = true;
      const timer = setTimeout(() => {
        void checkForUpdates(false);
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [autoCheckEnabled, checkForUpdates]);

  return {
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
  };
}
