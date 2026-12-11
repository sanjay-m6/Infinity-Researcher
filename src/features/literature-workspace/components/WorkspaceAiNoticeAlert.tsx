import React, { useContext } from "react";
import { AppContext } from "../../../context/AppContext";
import { navigateToAiSettings } from "../../../lib/desktop-api";
import {
  useProjectWorkspace,
  type WorkspaceNotice,
} from "../ProjectWorkspaceContext";

interface WorkspaceAiNoticeAlertProps {
  notice?: WorkspaceNotice | null;
  compact?: boolean;
  onDismiss?: () => void;
}

/**
 * Shared inline notice and AI recovery bar rendered across Literature Workspace panels.
 * Surfaces 1-click explicit privacy consent + auto-retry controls and deep-links straight
 * to AI Hub's Privacy & Storage or Providers tab rather than unrelated tool hubs.
 */
export const WorkspaceAiNoticeAlert: React.FC<WorkspaceAiNoticeAlertProps> = ({
  notice: noticeProp,
  compact = false,
  onDismiss: onDismissProp,
}) => {
  const {
    workspaceNotice,
    clearWorkspaceNotice,
    enablePrivacyFlagAndRetry,
    isRetryingPrivacyAction,
    hasRetryableAiAction,
  } = useProjectWorkspace();
  const appCtx = useContext(AppContext);

  const activeNotice = noticeProp !== undefined ? noticeProp : workspaceNotice;
  const handleDismiss = onDismissProp || clearWorkspaceNotice;

  if (!activeNotice) return null;

  const isError = activeNotice.type === "error";
  const text = activeNotice.text;
  const needsCloudSharing = /cloud paper.*sharing/i.test(text);
  const needsDisableLocalOnly = /local-only mode/i.test(text);
  const needsAllowPaid = /never use paid/i.test(text);
  const isAiConfigError =
    isError &&
    /(local ai engine|port 11435|cloud paper|local-only|never use paid|api key|provider|model)/i.test(
      text
    );

  return (
    <div
      role={isError ? "alert" : undefined}
      className={`${
        compact ? "px-2.5 py-2 text-[11px]" : "p-3 text-xs"
      } rounded-lg flex flex-col gap-2 border ${
        isError
          ? "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300"
          : activeNotice.type === "success"
            ? "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300"
            : "bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="leading-snug">{text}</span>
        <button
          type="button"
          onClick={handleDismiss}
          className={`${
            compact ? "text-[10px]" : "text-[11px]"
          } underline shrink-0 opacity-75 hover:opacity-100 cursor-pointer`}
        >
          Dismiss
        </button>
      </div>

      {isAiConfigError && (
        <div className="flex flex-wrap items-center gap-2">
          {needsCloudSharing && (
            <button
              type="button"
              disabled={isRetryingPrivacyAction}
              onClick={() =>
                void enablePrivacyFlagAndRetry("cloud_paper_sharing_enabled", true)
              }
              className={`${
                compact ? "px-2 py-1 text-[10px]" : "px-2.5 py-1 text-[11px]"
              } rounded-md font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-2xs transition-colors cursor-pointer disabled:opacity-60`}
            >
              {isRetryingPrivacyAction
                ? "Enabling & Retrying..."
                : hasRetryableAiAction
                  ? "Enable Cloud Sharing & Retry"
                  : "Enable Cloud Paper Sharing"}
            </button>
          )}

          {needsDisableLocalOnly && (
            <button
              type="button"
              disabled={isRetryingPrivacyAction}
              onClick={() =>
                void enablePrivacyFlagAndRetry("local_only_mode", false)
              }
              className={`${
                compact ? "px-2 py-1 text-[10px]" : "px-2.5 py-1 text-[11px]"
              } rounded-md font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-2xs transition-colors cursor-pointer disabled:opacity-60`}
            >
              {isRetryingPrivacyAction
                ? "Updating & Retrying..."
                : "Allow Cloud Access & Retry"}
            </button>
          )}

          {needsAllowPaid && (
            <button
              type="button"
              disabled={isRetryingPrivacyAction}
              onClick={() =>
                void enablePrivacyFlagAndRetry("never_use_paid_apis", false)
              }
              className={`${
                compact ? "px-2 py-1 text-[10px]" : "px-2.5 py-1 text-[11px]"
              } rounded-md font-semibold bg-rose-600 hover:bg-rose-700 text-white shadow-2xs transition-colors cursor-pointer disabled:opacity-60`}
            >
              {isRetryingPrivacyAction
                ? "Updating & Retrying..."
                : "Allow Paid APIs & Retry"}
            </button>
          )}

          {appCtx?.setActiveSection && (
            <button
              type="button"
              onClick={() => navigateToAiSettings(appCtx.setActiveSection, text)}
              className={`${
                compact ? "text-[10px]" : "text-[11px]"
              } font-semibold underline hover:opacity-80 cursor-pointer`}
            >
              Open AI Privacy &amp; Engine Settings →
            </button>
          )}
        </div>
      )}
    </div>
  );
};
