import React, { useState, useEffect, useCallback } from "react";
import { useApp } from "../../context/AppContext";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { Modal } from "../../components/ui/Modal";
import { DiagnosticView } from "../../components/DiagnosticView";
import { ThemeSettingsControl } from "../../components/theme/ThemeSettingsControl";
import {
  getProviderConfigStatus,
  setProviderApiKey,
  getSystemBehaviorSettings,
  setCloseBehavior,
  setAutostartEnabled,
  setStartMinimizedToTray,
  hideWindowToTray,
  ocrClearCache,
  ocrCacheMetrics,
  ocrListJobs,
  ocrRunLibraryBatch,
  getAiSettings,
  updateAiSettings,
  navigateToAiSettings,
  getErrorMessage,
  ProviderConfigStatus,
  type AiSettings,
  type SystemBehaviorSettings,
  type WindowCloseBehavior,
  type OcrCacheMetrics,
  type OcrJobSummary,
  type OcrEngineMode,
} from "../../lib/desktop-api";
import {
  Database,
  Activity,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Key,
  ShieldCheck,
  Trash2,
  Bug,
  HelpCircle,
  Compass,
  Lock,
  User,
  Palette,
  Columns2,
  Search,
  RefreshCw,
  Info,
  ChevronRight,
  Sliders,
  Check,
  MonitorDown,
  Power,
  ScanText,
} from "lucide-react";
import applicationIcon from "../../assets/application.png";
import { UpdateSettingsCard } from "../updater/UpdateSettingsCard";
import { cn } from "../../lib/utils";

export type SettingsCategory =
  | "all"
  | "appearance"
  | "security"
  | "ai_privacy"
  | "database"
  | "apikeys"
  | "ocr"
  | "system"
  | "updates"
  | "about";

interface SettingsCategoryItem {
  id: SettingsCategory;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const SETTINGS_CATEGORIES: SettingsCategoryItem[] = [
  {
    id: "all",
    label: "All Settings",
    description: "Side-by-side 2-column view",
    icon: Columns2,
  },
  {
    id: "appearance",
    label: "Appearance & Theme",
    description: "Visual workspace styling",
    icon: Palette,
  },
  {
    id: "security",
    label: "Account & Security",
    description: "Profile, lock timeout & auth",
    icon: Lock,
  },
  {
    id: "ai_privacy",
    label: "AI Privacy & Cloud Guards",
    description: "Cloud sharing, local-only & cost limits",
    icon: ShieldCheck,
  },
  {
    id: "database",
    label: "Database & Storage",
    description: "SQLite 3, WAL mode & storage",
    icon: Database,
  },
  {
    id: "apikeys",
    label: "Academic API Keys",
    description: "OpenAlex, S2, CORE & Proxy",
    icon: Key,
  },
  {
    id: "ocr",
    label: "PDF OCR & Extraction",
    description: "Offline WinRT, Tesseract & Vision AI",
    icon: ScanText,
  },
  {
    id: "system",
    label: "Rust Core & Health",
    description: "Backend health & diagnostics",
    icon: Activity,
  },
  {
    id: "updates",
    label: "Automatic Updates",
    description: "Version checks & updater",
    icon: RefreshCw,
  },
  {
    id: "about",
    label: "About & Creator",
    description: "Infinity Researcher & Sanjay",
    icon: Info,
  },
];

export const SettingsView: React.FC = () => {
  const {
    backendHealth,
    isTauri,
    isHealthLoading,
    refreshHealth,
    showToast,
    databaseInfo,
    isDbLoading,
    refreshDatabase,
    seedSampleData,
    clearAllData,
    setIsAboutModalOpen,
    openFeedbackCenter,
    setIsOnboardingOpen,
    user,
    userPreferences,
    updateUserPreferences,
    lockApplication,
    ocrSettings,
    ocrCapabilities,
    saveGlobalOcrSettings,
    refreshOcrState,
    setActiveSection,
  } = useApp();

  const [activeCategory, setActiveCategory] = useState<SettingsCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [lockTimeout, setLockTimeout] = useState<number>(
    userPreferences?.auto_lock_timeout_minutes ?? 10
  );
  const [rememberMePref, setRememberMePref] = useState<boolean>(
    userPreferences?.remember_me ?? false
  );

  useEffect(() => {
    if (userPreferences) {
      setLockTimeout(userPreferences.auto_lock_timeout_minutes);
      setRememberMePref(userPreferences.remember_me);
    }
  }, [userPreferences]);

  const handleSaveSecuritySettings = async () => {
    try {
      await updateUserPreferences({
        auto_lock_timeout_minutes: lockTimeout,
        remember_me: rememberMePref,
      });
      showToast("Security preferences saved successfully.", "success");
    } catch {
      // Toast handles error in AppContext
    }
  };

  const [isDiagnosticModalOpen, setIsDiagnosticModalOpen] = useState(false);
  const [providerStatuses, setProviderStatuses] = useState<ProviderConfigStatus[]>([]);
  const [s2KeyInput, setS2KeyInput] = useState("");
  const [openAlexKeyInput, setOpenAlexKeyInput] = useState("");
  const [coreKeyInput, setCoreKeyInput] = useState("");
  const [unpaywallEmailInput, setUnpaywallEmailInput] = useState("");
  const [institutionalProxyInput, setInstitutionalProxyInput] = useState("");
  const [savingProviderId, setSavingProviderId] = useState<string | null>(null);
  const [systemBehavior, setSystemBehavior] = useState<SystemBehaviorSettings>({
    close_behavior: "ask",
    autostart_enabled: false,
    autostart_supported: true,
    start_minimized_to_tray: false,
    tray_available: false,
  });
  const [isSavingSystemBehavior, setIsSavingSystemBehavior] = useState(false);
  const [ocrMetrics, setOcrMetrics] = useState<OcrCacheMetrics>({
    cached_pages: 0,
    cached_files: 0,
  });
  const [ocrJobs, setOcrJobs] = useState<OcrJobSummary[]>([]);
  const [isSavingOcr, setIsSavingOcr] = useState(false);
  const [isRunningBatchOcr, setIsRunningBatchOcr] = useState(false);
  const [aiSettings, setAiSettings] = useState<AiSettings | null>(null);
  const [isSavingAiPrivacy, setIsSavingAiPrivacy] = useState(false);

  const loadAiPrivacySettings = useCallback(async () => {
    try {
      const s = await getAiSettings();
      setAiSettings(s);
    } catch {
      // Non-blocking fallback
    }
  }, []);

  const loadOcrTelemetry = useCallback(async () => {
    try {
      const [metrics, recentJobs] = await Promise.all([
        ocrCacheMetrics(),
        ocrListJobs(8),
      ]);
      setOcrMetrics(metrics);
      setOcrJobs(recentJobs);
    } catch {
      // Non-blocking in browser preview mode
    }
  }, []);

  const loadSystemBehavior = useCallback(async () => {
    try {
      const settings = await getSystemBehaviorSettings();
      setSystemBehavior(settings);
    } catch {
      // Safe defaults in preview mode
    }
  }, []);

  useEffect(() => {
    void loadSystemBehavior();
    void loadOcrTelemetry();
    void loadAiPrivacySettings();

    const onAiSettingsUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<AiSettings>).detail;
      if (detail) {
        setAiSettings(detail);
      } else {
        void loadAiPrivacySettings();
      }
    };
    window.addEventListener("ai-settings:updated", onAiSettingsUpdated);

    if (!isTauri) {
      return () => {
        window.removeEventListener("ai-settings:updated", onAiSettingsUpdated);
      };
    }

    let mounted = true;
    let unlistenChanged: (() => void) | undefined;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen("app:system-settings-changed", () => {
          if (mounted) void loadSystemBehavior();
        })
      )
      .then((fn) => {
        if (mounted) unlistenChanged = fn;
        else fn();
      })
      .catch(() => {});

    return () => {
      mounted = false;
      unlistenChanged?.();
      window.removeEventListener("ai-settings:updated", onAiSettingsUpdated);
    };
  }, [isTauri, loadSystemBehavior, loadOcrTelemetry, loadAiPrivacySettings]);

  const handleAiPrivacyToggle = async (
    key: "local_only_mode" | "never_use_paid_apis" | "cloud_paper_sharing_enabled",
    checked: boolean
  ) => {
    const base: AiSettings = aiSettings || {
      local_only_mode: false,
      never_use_paid_apis: true,
      cloud_paper_sharing_enabled: false,
      active_rag_scope: "paper",
      default_audience_level: "researcher",
      recommendations_diversity_weight: 0.35,
    };
    const next = { ...base, [key]: checked };
    setAiSettings(next);
    setIsSavingAiPrivacy(true);
    try {
      await updateAiSettings(next);
      showToast("AI privacy settings updated.", "success");
    } catch (err) {
      setAiSettings(base);
      showToast(
        `Failed to update AI privacy setting: ${getErrorMessage(err)}`,
        "error"
      );
    } finally {
      setIsSavingAiPrivacy(false);
    }
  };

  const handleCloseBehaviorChange = async (behavior: WindowCloseBehavior) => {
    setIsSavingSystemBehavior(true);
    try {
      const saved = await setCloseBehavior(behavior);
      setSystemBehavior((prev) => ({ ...prev, close_behavior: saved }));
      showToast("Close alert behavior updated.", "success");
    } catch {
      showToast("Failed to save close behavior setting.", "error");
    } finally {
      setIsSavingSystemBehavior(false);
    }
  };

  const handleOcrPatch = async (patch: Partial<typeof ocrSettings>) => {
    setIsSavingOcr(true);
    try {
      await saveGlobalOcrSettings({
        ...ocrSettings,
        ...patch,
      });
      await refreshOcrState();
      await loadOcrTelemetry();
      showToast("Global PDF OCR settings saved.", "success");
    } catch {
      showToast("Failed to update OCR settings.", "error");
    } finally {
      setIsSavingOcr(false);
    }
  };

  const handleBatchLibraryOcr = async () => {
    setIsRunningBatchOcr(true);
    try {
      const summary = await ocrRunLibraryBatch(undefined, ocrSettings.engine_mode);
      await loadOcrTelemetry();
      showToast(
        `Batch OCR complete: ${summary.succeeded} processed (${summary.total_pages_ocrd} pages).`,
        summary.failed > 0 ? "warning" : "success"
      );
    } catch (err) {
      showToast(
        `Batch OCR failed: ${getErrorMessage(err)}`,
        "error"
      );
    } finally {
      setIsRunningBatchOcr(false);
    }
  };

  const handleClearOcrCache = async () => {
    try {
      const cleared = await ocrClearCache();
      await loadOcrTelemetry();
      showToast(`Cleared ${cleared} cached OCR page records.`, "info");
    } catch {
      showToast("Failed to clear OCR cache.", "error");
    }
  };

  const handleAutostartToggle = async (enabled: boolean) => {
    setIsSavingSystemBehavior(true);
    try {
      const actual = await setAutostartEnabled(enabled);
      setSystemBehavior((prev) => ({ ...prev, autostart_enabled: actual }));
      showToast(
        actual
          ? "Infinity Researcher will launch automatically on startup."
          : "Launch at system startup disabled.",
        "success"
      );
    } catch {
      showToast("Unable to update system startup registration.", "error");
    } finally {
      setIsSavingSystemBehavior(false);
    }
  };

  const handleStartMinimizedToggle = async (enabled: boolean) => {
    setIsSavingSystemBehavior(true);
    try {
      const saved = await setStartMinimizedToTray(enabled);
      setSystemBehavior((prev) => ({ ...prev, start_minimized_to_tray: saved }));
      showToast("Startup tray preference updated.", "success");
    } catch {
      showToast("Failed to save startup tray preference.", "error");
    } finally {
      setIsSavingSystemBehavior(false);
    }
  };

  const loadProviderConfig = useCallback(async () => {
    if (!isTauri) return;
    try {
      const statuses = await getProviderConfigStatus();
      setProviderStatuses(statuses);
    } catch {
      // Ignored in preview
    }
  }, [isTauri]);

  useEffect(() => {
    void loadProviderConfig();
  }, [loadProviderConfig]);

  const handleSaveApiKey = async (
    providerId: string,
    value: string,
    allowEmpty = false
  ) => {
    const trimmed = value.trim();
    if (!allowEmpty && !trimmed) {
      showToast("Please enter a configuration value.", "warning");
      return;
    }

    setSavingProviderId(providerId);
    try {
      await setProviderApiKey(providerId, trimmed);
      showToast(
        trimmed
          ? `Saved setting for ${providerId.replace("_", " ")}.`
          : `Cleared setting for ${providerId.replace("_", " ")}.`,
        "success"
      );
      if (providerId === "semantic_scholar") setS2KeyInput("");
      if (providerId === "openalex") setOpenAlexKeyInput("");
      if (providerId === "core") setCoreKeyInput("");
      if (providerId === "unpaywall") setUnpaywallEmailInput("");
      if (providerId === "institutional_proxy") setInstitutionalProxyInput("");
      await loadProviderConfig();
    } catch (err: unknown) {
      const msg =
        err && typeof err === "object" && "message" in err
          ? String((err as { message: unknown }).message)
          : "Failed to save configuration.";
      showToast(msg, "error");
    } finally {
      setSavingProviderId(null);
    }
  };

  // Filter sections based on search query
  const matchesSearch = useCallback(
    (title: string, keywords: string[]) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        title.toLowerCase().includes(q) ||
        keywords.some((k) => k.toLowerCase().includes(q))
      );
    },
    [searchQuery]
  );

  const isSectionVisible = useCallback(
    (category: SettingsCategory, title: string, keywords: string[]) => {
      if (!matchesSearch(title, keywords)) return false;
      if (activeCategory === "all") return true;
      return activeCategory === category;
    },
    [activeCategory, matchesSearch]
  );

  return (
    <div className="space-y-6 w-full max-w-7xl mx-auto animate-in fade-in duration-200">
      {/* Page Header with Action Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-1">
        <PageHeader
          title="Settings & Diagnostics"
          description="Configure desktop application appearance, local storage directory, and inspect Rust backend health."
        />

        {/* View Switcher Pill */}
        <div className="flex items-center gap-1.5 self-start sm:self-auto p-1 bg-slate-100 dark:bg-white/[0.04] border border-slate-200 dark:border-white/[0.08] rounded-lg text-xs">
          <button
            type="button"
            onClick={() => setActiveCategory("all")}
            className={cn(
              "flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer",
              activeCategory === "all"
                ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs font-semibold"
                : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
            )}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>Side-by-Side</span>
          </button>
          <button
            type="button"
            onClick={() =>
              setActiveCategory(activeCategory === "all" ? "appearance" : activeCategory)
            }
            className={cn(
              "flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer",
              activeCategory !== "all"
                ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs font-semibold"
                : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
            )}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Categorized</span>
          </button>
        </div>
      </div>

      {/* Main Side-by-Side Panel Workspace */}
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Left Navigation & Category Sidebar Panel */}
        <aside className="w-full lg:w-64 xl:w-72 shrink-0 space-y-4 lg:sticky lg:top-4">
          {/* Quick Settings Search Input */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              type="text"
              placeholder="Search settings & options..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden focus:ring-1 focus:ring-indigo-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                ✕
              </button>
            )}
          </div>

          {/* Navigation Category Items */}
          <nav
            aria-label="Settings categories"
            className="p-1.5 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/90 shadow-2xs space-y-0.5"
          >
            <div className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Settings Panels
            </div>
            {SETTINGS_CATEGORIES.map((item) => {
              const Icon = item.icon;
              const isSelected = activeCategory === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveCategory(item.id);
                    setSearchQuery("");
                  }}
                  className={cn(
                    "w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer select-none",
                    isSelected
                      ? "bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold border-l-2 border-indigo-600 dark:border-indigo-400"
                      : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-slate-200"
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={cn(
                        "w-4 h-4 shrink-0",
                        isSelected
                          ? "text-indigo-600 dark:text-indigo-400"
                          : "text-slate-400 dark:text-slate-500"
                      )}
                    />
                    <div className="min-w-0">
                      <span className="block truncate">{item.label}</span>
                    </div>
                  </div>
                  {isSelected && (
                    <ChevronRight className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Live System Status Summary Card */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-white/[0.02] space-y-2.5 text-xs">
            <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 dark:text-slate-500 block">
              Core Runtime Status
            </span>

            {/* SQLite Health */}
            <div className="flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5 text-[11px]">
                <Database className="w-3 h-3 text-indigo-500" />
                SQLite Engine
              </span>
              <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />v
                {databaseInfo?.schema_version || 14} (WAL)
              </span>
            </div>

            {/* Rust Core */}
            <div className="flex items-center justify-between">
              <span className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5 text-[11px]">
                <Activity className="w-3 h-3 text-violet-500" />
                Tauri / Rust Bridge
              </span>
              <span className="font-mono text-[10px] text-slate-700 dark:text-slate-300 font-medium">
                {isTauri ? `v${backendHealth?.app_version || "0.2.0"}` : "Preview"}
              </span>
            </div>

            {/* Storage Boundary */}
            <div className="flex items-center justify-between pt-1 border-t border-slate-200/80 dark:border-white/5">
              <span className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5 text-[11px]">
                <ShieldCheck className="w-3 h-3 text-emerald-500" />
                Storage Privacy
              </span>
              <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                100% Local-First
              </span>
            </div>
          </div>
        </aside>

        {/* Right Main Panel: Settings Content */}
        <main className="flex-1 min-w-0 w-full space-y-6">
          {/* Active Category Header when in single category mode */}
          {activeCategory !== "all" && (
            <div className="flex items-center justify-between p-3.5 rounded-xl border border-indigo-100 dark:border-indigo-950/40 bg-indigo-50/40 dark:bg-indigo-950/20 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate-500 dark:text-slate-400">
                  Showing Category:
                </span>
                <strong className="text-indigo-700 dark:text-indigo-300 font-semibold capitalize">
                  {SETTINGS_CATEGORIES.find((c) => c.id === activeCategory)?.label}
                </strong>
              </div>
              <button
                type="button"
                onClick={() => setActiveCategory("all")}
                className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium cursor-pointer"
              >
                View All Side-by-Side →
              </button>
            </div>
          )}

          {/* Side-by-Side 2-Column Grid or Focused Container */}
          <div
            className={cn(
              activeCategory === "all"
                ? "grid grid-cols-1 xl:grid-cols-2 gap-6 items-start"
                : "space-y-6 max-w-4xl"
            )}
          >
            {/* COLUMN 1: Workspace Appearance, Security, and Database */}
            <div className="space-y-6">
              {/* Section 1: Appearance & Visual Theme */}
              {isSectionVisible("appearance", "Appearance & Visual Theme", [
                "theme",
                "light",
                "dark",
                "system",
                "colors",
                "styling",
              ]) && (
                <section className="p-6 rounded-xl border border-border bg-card shadow-2xs">
                  <ThemeSettingsControl
                    onThemeChanged={(newTheme) => {
                      showToast(
                        newTheme === "system"
                          ? "Synced theme with OS preference."
                          : `Switched to ${newTheme.charAt(0).toUpperCase() + newTheme.slice(1)} theme.`,
                        "info"
                      );
                    }}
                  />
                </section>
              )}

              {/* Section 2: Local Account & Security Configuration */}
              {isSectionVisible("security", "Local Account & Application Lock", [
                "account",
                "security",
                "lock",
                "timeout",
                "password",
                "remember me",
              ]) && (
                <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs space-y-4">
                  <div>
                    <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-2">
                      <Lock className="w-4 h-4 text-amber-500" />
                      Local Account & Application Lock
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Configure inactivity timeout, secure OS Remember Me, and screen
                      locking behavior.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                        <User className="w-4 h-4 text-indigo-500" />
                        <span>Active Account Profile</span>
                      </div>
                      <div className="space-y-1">
                        <p className="text-xs font-mono font-medium text-slate-900 dark:text-white">
                          User ID:{" "}
                          <span className="text-indigo-600 dark:text-indigo-400">
                            {user?.username || "admin"}
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          Email: {user?.email || "Offline User"}
                        </p>
                        <p className="text-[10px] text-slate-400">
                          Created:{" "}
                          {user?.created_at
                            ? new Date(user.created_at).toLocaleDateString()
                            : "Local"}
                        </p>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 flex flex-col justify-between">
                      <div>
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                          Lock Application Now
                        </span>
                        <p className="text-[11px] text-slate-500">
                          Manually lock the workspace right now (Shortcut:{" "}
                          <kbd className="font-mono text-[10px] bg-slate-200 dark:bg-white/10 px-1 py-0.5 rounded">
                            Ctrl+L
                          </kbd>
                          ).
                        </p>
                      </div>
                      <div className="pt-3">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void lockApplication()}
                          className="text-xs text-amber-600 dark:text-amber-400 border-amber-300 dark:border-amber-500/30 hover:bg-amber-500/10 cursor-pointer"
                        >
                          <Lock className="w-3.5 h-3.5 mr-1" />
                          Lock Workspace
                        </Button>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800/80 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 block">
                          Auto-Lock Inactivity Timeout
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Automatically lock screen and protect sensitive data after
                          inactivity.
                        </span>
                      </div>
                      <select
                        value={lockTimeout}
                        onChange={(e) => setLockTimeout(Number(e.target.value))}
                        className="px-3 py-1.5 text-xs rounded-lg bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white focus:outline-hidden focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                      >
                        <option value={5}>5 minutes</option>
                        <option value={10}>10 minutes (Default)</option>
                        <option value={15}>15 minutes</option>
                        <option value={30}>30 minutes</option>
                        <option value={60}>1 hour</option>
                        <option value={0}>Disabled (Never lock)</option>
                      </select>
                    </div>

                    <div className="flex items-center justify-between">
                      <div>
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 block">
                          Remember Me (OS Credential Store)
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Securely persist session in Windows Credential Locker without
                          plaintext tokens.
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={rememberMePref}
                        onChange={(e) => setRememberMePref(e.target.checked)}
                        className="w-4 h-4 rounded-sm border-slate-300 dark:border-white/20 text-indigo-600 focus:ring-indigo-500 dark:bg-white/5 cursor-pointer"
                      />
                    </div>

                    <div className="pt-2 flex justify-end">
                      <Button
                        size="sm"
                        onClick={handleSaveSecuritySettings}
                        className="text-xs cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5 mr-1" />
                        Save Security Preferences
                      </Button>
                    </div>
                  </div>
                </section>
              )}

              {/* Section 2b: AI Privacy & Context Sharing Guards */}
              {isSectionVisible("ai_privacy", "AI Privacy & Context Sharing Guards", [
                "ai",
                "privacy",
                "cloud",
                "sharing",
                "context",
                "local",
                "paid",
                "ollama",
                "gemini",
              ]) && (
                <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        AI Privacy &amp; Context Sharing Guards
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Controls enforced by the Rust backend before paper passages or cropped
                        figures leave your device.
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigateToAiSettings(setActiveSection, "providers")}
                      className="text-xs shrink-0 cursor-pointer"
                    >
                      Open AI Hub →
                    </Button>
                  </div>

                  <div className="space-y-2.5 text-xs">
                    <label className="flex items-start justify-between gap-4 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 cursor-pointer">
                      <div>
                        <span className="font-semibold text-slate-800 dark:text-slate-100 block">
                          Cloud Paper Context Sharing
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Allow sending extracted paper excerpts and figure crops to permitted
                          cloud AI models (required for cloud figure explanations and drafting).
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        aria-label="Settings Cloud Paper Context Sharing"
                        disabled={isSavingAiPrivacy}
                        checked={aiSettings?.cloud_paper_sharing_enabled ?? false}
                        onChange={(e) =>
                          void handleAiPrivacyToggle(
                            "cloud_paper_sharing_enabled",
                            e.target.checked
                          )
                        }
                        className="w-4 h-4 mt-0.5 text-indigo-600 rounded cursor-pointer"
                      />
                    </label>

                    <label className="flex items-start justify-between gap-4 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 cursor-pointer">
                      <div>
                        <span className="font-semibold text-slate-800 dark:text-slate-100 block">
                          Local-Only AI Mode
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Block all outbound cloud AI requests and restrict generation to
                          In-App Local, Ollama, LM Studio, or llama.cpp runtimes.
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        aria-label="Settings Local-Only AI Mode"
                        disabled={isSavingAiPrivacy}
                        checked={aiSettings?.local_only_mode ?? false}
                        onChange={(e) =>
                          void handleAiPrivacyToggle("local_only_mode", e.target.checked)
                        }
                        className="w-4 h-4 mt-0.5 text-indigo-600 rounded cursor-pointer"
                      />
                    </label>

                    <label className="flex items-start justify-between gap-4 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 cursor-pointer">
                      <div>
                        <span className="font-semibold text-slate-800 dark:text-slate-100 block">
                          Never Use Paid APIs
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Block providers classified as paid so only local or free-tier endpoints
                          can execute.
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        aria-label="Settings Never Use Paid APIs"
                        disabled={isSavingAiPrivacy}
                        checked={aiSettings?.never_use_paid_apis ?? true}
                        onChange={(e) =>
                          void handleAiPrivacyToggle("never_use_paid_apis", e.target.checked)
                        }
                        className="w-4 h-4 mt-0.5 text-indigo-600 rounded cursor-pointer"
                      />
                    </label>
                  </div>
                </section>
              )}

              {/* Section 3: SQLite Database & Storage Management */}
              {isSectionVisible("database", "Local-First SQLite Database & Storage", [
                "database",
                "sqlite",
                "storage",
                "path",
                "wal",
                "fts5",
                "seed",
                "clear",
                "export",
              ]) && (
                <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs space-y-4">
                  <div>
                    <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-2">
                      <Database className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      Local-First SQLite Database & Storage
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Your entire scholarly research library, collections, notes, and tags
                      are stored in a local SQLite 3 database with WAL mode and FTS5
                      search.
                    </p>
                  </div>

                  <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                          Database File Path:
                        </span>
                        <Badge
                          variant="outline"
                          size="sm"
                          className="font-mono text-[10px]"
                        >
                          {databaseInfo
                            ? `SQLite 3 · v${databaseInfo.schema_version}`
                            : isTauri
                              ? "Connected"
                              : "Local Storage"}
                        </Badge>
                      </div>
                      <p className="text-xs font-mono bg-white dark:bg-slate-900 px-3 py-2 rounded-md border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 truncate select-all">
                        {databaseInfo?.path ||
                          (backendHealth?.default_storage_dir
                            ? `${backendHealth?.default_storage_dir}\\research-paper-scraper.sqlite3`
                            : "Local OS AppData Directory")}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                      <div className="p-2.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">
                          Journal Mode
                        </span>
                        <span className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400 uppercase">
                          {databaseInfo?.journal_mode || "WAL"}
                        </span>
                      </div>
                      <div className="p-2.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">
                          Foreign Keys
                        </span>
                        <span className="text-xs font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                          {databaseInfo?.foreign_keys ? "ENABLED (ON)" : "ACTIVE"}
                        </span>
                      </div>
                      <div className="p-2.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">
                          Full-Text Search
                        </span>
                        <span className="text-xs font-mono font-semibold text-violet-600 dark:text-violet-400">
                          FTS5 (Unicode)
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800/80">
                      <span className="text-[11px] text-slate-500">
                        Zero cloud telemetry. Complete local privacy.
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            void refreshDatabase();
                            showToast("Database diagnostics refreshed.", "info");
                          }}
                          isLoading={isDbLoading}
                          className="text-xs cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5 mr-1" />
                          Refresh DB
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            void clearAllData();
                          }}
                          isLoading={isDbLoading}
                          className="text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border-rose-200 dark:border-rose-900 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 mr-1" />
                          Clear Data
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            void seedSampleData();
                          }}
                          isLoading={isDbLoading}
                          className="text-xs cursor-pointer"
                        >
                          <Database className="w-3.5 h-3.5 mr-1" />
                          Seed Sample Data
                        </Button>
                      </div>
                    </div>
                  </div>
                </section>
              )}
            </div>

            {/* COLUMN 2: API Keys, Rust Core Health, Updates, and About */}
            <div className="space-y-6">
              {/* Section 4: Academic Provider API Keys */}
              {isSectionVisible("apikeys", "Academic Provider API Keys (Optional)", [
                "api",
                "keys",
                "openalex",
                "semantic scholar",
                "core",
                "unpaywall",
                "institutional",
                "proxy",
                "ezproxy",
                "rate limit",
                "quota",
              ]) && (
                <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs space-y-4">
                  <div>
                    <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-2">
                      <Key className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      Academic Provider API Keys (Optional)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      OpenAlex, Crossref, Semantic Scholar, arXiv, and Europe PMC work
                      without accounts. Providing optional keys unlocks increased rate
                      limits.
                    </p>
                  </div>

                  <div className="space-y-3.5">
                    {/* Semantic Scholar Key */}
                    <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            Semantic Scholar Academic Graph
                          </span>
                          {providerStatuses.find(
                            (p) => p.provider_id === "semantic_scholar"
                          )?.is_configured ? (
                            <Badge variant="success" size="sm">
                              <ShieldCheck className="w-3 h-3 mr-1" />
                              Key Configured (10 req/s)
                            </Badge>
                          ) : (
                            <Badge variant="default" size="sm">
                              Public Pool (1 req/s)
                            </Badge>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400">
                          Header: x-api-key
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        Provides citation graphs and open access PDF detection.
                        Unauthenticated access is paced at 1 req/s; an API key unlocks 10
                        req/s.
                      </p>

                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="password"
                          placeholder={
                            providerStatuses.find(
                              (p) => p.provider_id === "semantic_scholar"
                            )?.is_configured
                              ? "•••••••••••••••••••••••• (configured)"
                              : "Enter Semantic Scholar API Key..."
                          }
                          value={s2KeyInput}
                          onChange={(e) => setS2KeyInput(e.target.value)}
                          className="w-full text-xs px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-slate-800 dark:text-slate-200"
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            void handleSaveApiKey("semantic_scholar", s2KeyInput)
                          }
                          disabled={
                            savingProviderId === "semantic_scholar" || !s2KeyInput.trim()
                          }
                          className="shrink-0 text-xs cursor-pointer"
                        >
                          {savingProviderId === "semantic_scholar" ? "Saving..." : "Save Key"}
                        </Button>
                      </div>
                    </div>

                    {/* OpenAlex Key */}
                    <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            OpenAlex Global Scholarly Graph
                          </span>
                          {providerStatuses.find((p) => p.provider_id === "openalex")
                            ?.is_configured ? (
                            <Badge variant="success" size="sm">
                              <ShieldCheck className="w-3 h-3 mr-1" />
                              Key Configured (50 req/s)
                            </Badge>
                          ) : (
                            <Badge variant="default" size="sm">
                              Polite Pool (10 req/s)
                            </Badge>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400">
                          Header: api_key
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        Provides 250M+ records. Default polite pool provides 10 req/s; an
                        OpenAlex key unlocks 50 req/s.
                      </p>

                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="password"
                          placeholder={
                            providerStatuses.find((p) => p.provider_id === "openalex")
                              ?.is_configured
                              ? "•••••••••••••••••••••••• (configured)"
                              : "Enter OpenAlex API Key..."
                          }
                          value={openAlexKeyInput}
                          onChange={(e) => setOpenAlexKeyInput(e.target.value)}
                          className="w-full text-xs px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-slate-800 dark:text-slate-200"
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            void handleSaveApiKey("openalex", openAlexKeyInput)
                          }
                          disabled={
                            savingProviderId === "openalex" || !openAlexKeyInput.trim()
                          }
                          className="shrink-0 text-xs cursor-pointer"
                        >
                          {savingProviderId === "openalex" ? "Saving..." : "Save Key"}
                        </Button>
                      </div>
                    </div>

                    {/* CORE Institutional Repository Key */}
                    <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            CORE Institutional Repositories API
                          </span>
                          {providerStatuses.find((p) => p.provider_id === "core")
                            ?.is_configured ? (
                            <Badge variant="success" size="sm">
                              <ShieldCheck className="w-3 h-3 mr-1" />
                              Key Configured
                            </Badge>
                          ) : (
                            <Badge variant="default" size="sm">
                              Optional
                            </Badge>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400">
                          Bearer Token
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        Unlocks Green Open Access repository matching across university
                        repositories during OA mirror recovery.
                      </p>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="password"
                          aria-label="CORE API Key"
                          placeholder={
                            providerStatuses.find((p) => p.provider_id === "core")
                              ?.is_configured
                              ? "•••••••••••••••••••••••• (configured)"
                              : "Enter CORE API v3 Key..."
                          }
                          value={coreKeyInput}
                          onChange={(e) => setCoreKeyInput(e.target.value)}
                          className="min-w-0 flex-1 text-xs px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-slate-800 dark:text-slate-200"
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleSaveApiKey("core", coreKeyInput)}
                          disabled={savingProviderId === "core" || !coreKeyInput.trim()}
                          className="shrink-0 text-xs cursor-pointer"
                        >
                          {savingProviderId === "core" ? "Saving..." : "Save Key"}
                        </Button>
                      </div>
                    </div>

                    {/* Unpaywall Polite Contact Email */}
                    <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            Unpaywall API Contact Email
                          </span>
                          {providerStatuses.find((p) => p.provider_id === "unpaywall")
                            ?.is_configured ? (
                            <Badge variant="success" size="sm">
                              <ShieldCheck className="w-3 h-3 mr-1" />
                              Configured
                            </Badge>
                          ) : (
                            <Badge variant="default" size="sm">
                              Default Contact
                            </Badge>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400">
                          Query: email=
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        Optional contact email passed to Unpaywall v2 for higher reliability
                        when resolving DOI OA mirrors.
                      </p>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="email"
                          inputMode="email"
                          autoComplete="email"
                          aria-label="Unpaywall Contact Email"
                          placeholder="researcher@university.edu"
                          value={unpaywallEmailInput}
                          onChange={(e) => setUnpaywallEmailInput(e.target.value)}
                          className="min-w-0 flex-1 text-xs px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-slate-800 dark:text-slate-200"
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            void handleSaveApiKey("unpaywall", unpaywallEmailInput)
                          }
                          disabled={
                            savingProviderId === "unpaywall" ||
                            !unpaywallEmailInput.trim()
                          }
                          className="shrink-0 text-xs cursor-pointer"
                        >
                          {savingProviderId === "unpaywall" ? "Saving..." : "Save Email"}
                        </Button>
                      </div>
                    </div>

                    {/* Institutional Library Proxy / OpenURL Prefix */}
                    <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            Institutional Proxy / OpenURL Prefix
                          </span>
                          {providerStatuses.find(
                            (p) => p.provider_id === "institutional_proxy"
                          )?.is_configured ? (
                            <Badge variant="success" size="sm">
                              <ShieldCheck className="w-3 h-3 mr-1" />
                              Proxy Ready
                            </Badge>
                          ) : (
                            <Badge variant="default" size="sm">
                              Not Configured
                            </Badge>
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400">
                          HTTPS Browser Launch
                        </span>
                      </div>

                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        Optional university EZproxy / OpenURL login prefix (must use{" "}
                        <code>https://</code>). Enables one-click authenticated access for
                        Publisher Access Required papers in your default browser.
                      </p>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <input
                          type="url"
                          aria-label="Institutional Proxy URL Prefix"
                          placeholder="https://ezproxy.example.edu/login?url="
                          value={institutionalProxyInput}
                          onChange={(e) => setInstitutionalProxyInput(e.target.value)}
                          className="min-w-0 flex-1 text-xs px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-slate-800 dark:text-slate-200"
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            void handleSaveApiKey(
                              "institutional_proxy",
                              institutionalProxyInput
                            )
                          }
                          disabled={
                            savingProviderId === "institutional_proxy" ||
                            !institutionalProxyInput.trim()
                          }
                          className="shrink-0 text-xs cursor-pointer"
                        >
                          {savingProviderId === "institutional_proxy"
                            ? "Saving..."
                            : "Save Proxy"}
                        </Button>
                        {providerStatuses.find(
                          (p) => p.provider_id === "institutional_proxy"
                        )?.is_configured && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              void handleSaveApiKey("institutional_proxy", "", true)
                            }
                            disabled={savingProviderId === "institutional_proxy"}
                            className="shrink-0 text-xs text-slate-500 cursor-pointer"
                          >
                            Clear
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* Fully Open Providers notice */}
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 text-xs text-slate-600 dark:text-slate-400 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                      <span>
                        <strong>arXiv, Crossref, and Europe PMC</strong> are fully open
                        with automated polite pacing.
                      </span>
                    </div>
                  </div>
                </section>
              )}

              {/* Section 4B: Global PDF OCR & Data Retrieval */}
              {isSectionVisible("ocr", "Global PDF OCR & Extraction", [
                "ocr",
                "scan",
                "scanned",
                "tesseract",
                "winrt",
                "vision",
                "dpi",
                "language",
                "extract",
                "pdf",
              ]) && (
                <section
                  aria-label="Global PDF OCR and Data Extraction"
                  className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 shadow-xs transition-all"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                    <div className="flex items-start gap-3">
                      <div className="p-2.5 rounded-lg bg-cyan-50 dark:bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border border-cyan-100 dark:border-cyan-500/20">
                        <ScanText className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                          Global PDF OCR & Extraction
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Hybrid offline OS OCR + multimodal AI Vision for scanned manuscripts & citations
                        </p>
                      </div>
                    </div>
                    <Badge
                      variant={ocrSettings.enabled ? "success" : "default"}
                      size="sm"
                    >
                      {ocrSettings.enabled ? "OCR Enabled" : "OCR Disabled"}
                    </Badge>
                  </div>

                  {/* Capability Chips */}
                  <div className="flex flex-wrap gap-2 mb-4">
                    <Badge
                      variant={ocrCapabilities?.winrt_ocr_available ? "success" : "default"}
                      size="sm"
                    >
                      Windows WinRT: {ocrCapabilities?.winrt_ocr_available ? "Ready" : "Off"}
                    </Badge>
                    <Badge
                      variant={ocrCapabilities?.macos_vision_available ? "success" : "default"}
                      size="sm"
                    >
                      macOS Vision: {ocrCapabilities?.macos_vision_available ? "Ready" : "Off"}
                    </Badge>
                    <Badge
                      variant={ocrCapabilities?.tesseract_available ? "success" : "default"}
                      size="sm"
                    >
                      Tesseract CLI: {ocrCapabilities?.tesseract_available ? "Ready" : "Not Found"}
                    </Badge>
                    <Badge variant="info" size="sm">
                      Canvas Bridge: Ready
                    </Badge>
                    <Badge
                      variant={ocrCapabilities?.vision_ai_ready ? "success" : "default"}
                      size="sm"
                    >
                      Vision AI: {ocrCapabilities?.vision_ai_ready ? (ocrCapabilities.vision_ai_provider || "Ready") : "No API Key"}
                    </Badge>
                  </div>

                  <div className="space-y-4">
                    {/* Global Enable & Auto-Scan Toggles */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 cursor-pointer">
                        <div>
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Enable Global PDF OCR
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Allow OCR across Reader, RAG, Literature & Import
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={ocrSettings.enabled}
                          disabled={isSavingOcr}
                          onChange={(e) =>
                            void handleOcrPatch({ enabled: e.target.checked })
                          }
                          className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                      </label>

                      <label className="flex items-center justify-between p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 cursor-pointer">
                        <div>
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Auto-OCR Scanned PDFs
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            Automatically trigger OCR when sparse text is detected
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={ocrSettings.auto_on_scanned}
                          disabled={isSavingOcr || !ocrSettings.enabled}
                          onChange={(e) =>
                            void handleOcrPatch({ auto_on_scanned: e.target.checked })
                          }
                          className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                      </label>
                    </div>

                    {/* Engine Mode, Language, DPI & Page Cap */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label
                          htmlFor="ocr-engine-mode"
                          className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Engine Strategy
                        </label>
                        <select
                          id="ocr-engine-mode"
                          value={ocrSettings.engine_mode}
                          disabled={isSavingOcr}
                          onChange={(e) =>
                            void handleOcrPatch({
                              engine_mode: e.target.value as OcrEngineMode,
                            })
                          }
                          className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        >
                          <option value="hybrid_auto">Hybrid Auto (Local + Vision fallback)</option>
                          <option value="offline_only">Offline Local Only (Private)</option>
                          <option value="vision_ai">AI Vision High-Accuracy</option>
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="ocr-language"
                          className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1"
                        >
                          OCR Language
                        </label>
                        <select
                          id="ocr-language"
                          value={ocrSettings.language}
                          disabled={isSavingOcr}
                          onChange={(e) =>
                            void handleOcrPatch({ language: e.target.value })
                          }
                          className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        >
                          {Array.from(
                            new Set([
                              "en-US",
                              "en-GB",
                              "de-DE",
                              "fr-FR",
                              "es-ES",
                              "zh-CN",
                              "ja-JP",
                              ...(ocrCapabilities?.winrt_languages ?? []),
                              ocrSettings.language,
                            ])
                          ).map((lang) => (
                            <option key={lang} value={lang}>
                              {lang}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="ocr-render-dpi"
                          className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Raster DPI
                        </label>
                        <select
                          id="ocr-render-dpi"
                          value={ocrSettings.render_dpi}
                          disabled={isSavingOcr}
                          onChange={(e) =>
                            void handleOcrPatch({
                              render_dpi: Number(e.target.value) || 200,
                            })
                          }
                          className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        >
                          <option value={150}>150 DPI (Fast)</option>
                          <option value={200}>200 DPI (Balanced)</option>
                          <option value={300}>300 DPI (High Detail)</option>
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="ocr-max-pages"
                          className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Max Pages / Run
                        </label>
                        <input
                          id="ocr-max-pages"
                          type="number"
                          min={1}
                          max={200}
                          value={ocrSettings.max_pages}
                          disabled={isSavingOcr}
                          onChange={(e) =>
                            void handleOcrPatch({
                              max_pages: Math.max(1, Math.min(200, Number(e.target.value) || 30)),
                            })
                          }
                          className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    {/* Cache Telemetry & Batch Actions */}
                    <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                      <div className="text-xs text-slate-600 dark:text-slate-400">
                        <strong className="text-slate-900 dark:text-slate-100">
                          {ocrMetrics.cached_pages}
                        </strong>{" "}
                        cached OCR pages across{" "}
                        <strong className="text-slate-900 dark:text-slate-100">
                          {ocrMetrics.cached_files}
                        </strong>{" "}
                        PDFs
                        {ocrJobs.length > 0 && (
                          <span className="ml-2 text-slate-500">
                            · Last job: {ocrJobs[0].file_name} ({ocrJobs[0].status})
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void handleBatchLibraryOcr()}
                          disabled={isRunningBatchOcr || !ocrSettings.enabled}
                        >
                          <ScanText className="w-3.5 h-3.5 mr-1.5" />
                          {isRunningBatchOcr ? "Scanning Library..." : "Scan Library Scanned PDFs"}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleClearOcrCache()}
                          disabled={ocrMetrics.cached_pages === 0}
                        >
                          <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                          Clear Cache
                        </Button>
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {/* Section 5: Tauri 2 & Rust Core Health */}
              {isSectionVisible("system", "Tauri 2 & Rust Core Health", [
                "rust",
                "backend",
                "health",
                "diagnostics",
                "tauri",
                "memory",
                "os",
              ]) && (
                <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-2">
                        <Activity className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                        Tauri 2 & Rust Core Health
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Live status from the native Rust command bridge.
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={refreshHealth}
                        isLoading={isHealthLoading}
                        className="text-xs cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5 mr-1" />
                        Re-probe
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setIsDiagnosticModalOpen(true)}
                        className="text-xs cursor-pointer"
                      >
                        Deep Diagnostics
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
                      <span className="text-[10px] text-slate-400 block font-medium uppercase">
                        Rust Backend Status
                      </span>
                      <div className="flex items-center gap-1.5 mt-1">
                        {isTauri && backendHealth?.status === "ok" ? (
                          <>
                            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                              Active & Responding
                            </span>
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="w-4 h-4 text-amber-500" />
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                              {isTauri ? "Unavailable" : "Browser Preview"}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
                      <span className="text-[10px] text-slate-400 block font-medium uppercase">
                        App Version
                      </span>
                      <span className="text-xs font-semibold font-mono text-slate-800 dark:text-slate-200 mt-1 block">
                        v{backendHealth?.app_version || "0.2.0"}
                      </span>
                    </div>

                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
                      <span className="text-[10px] text-slate-400 block font-medium uppercase">
                        Operating System
                      </span>
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 mt-1 block truncate">
                        {backendHealth?.platform || "Windows 64-bit"}
                      </span>
                    </div>
                  </div>
                </section>
              )}

              {/* Section 5B: System Tray, Close Alert & Startup */}
              {isSectionVisible("system", "System Tray, Close Alert & Auto-Start", [
                "tray",
                "close",
                "alert",
                "confirm",
                "startup",
                "autostart",
                "boot",
                "minimize",
                "quit",
              ]) && (
                <section
                  aria-label="System Tray and Startup Settings"
                  className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs space-y-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-2">
                        <MonitorDown className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                        System Tray, Close Alert & Auto-Start
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Control close confirmation prompts, background tray hiding, and OS login startup.
                      </p>
                    </div>

                    {isTauri && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void hideWindowToTray()}
                        className="text-xs shrink-0 cursor-pointer"
                      >
                        <MonitorDown className="w-3.5 h-3.5 mr-1.5" />
                        Hide to Tray
                      </Button>
                    )}
                  </div>

                  <div className="space-y-3 pt-1">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800">
                      <div>
                        <label
                          htmlFor="close-behavior-select"
                          className="text-xs font-semibold text-slate-800 dark:text-slate-200 block"
                        >
                          When Closing Window
                        </label>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Choose whether closing prompts an alert, hides to tray, or exits immediately.
                        </span>
                      </div>
                      <select
                        id="close-behavior-select"
                        value={systemBehavior.close_behavior}
                        disabled={isSavingSystemBehavior}
                        onChange={(e) =>
                          void handleCloseBehaviorChange(
                            e.target.value as WindowCloseBehavior
                          )
                        }
                        className="px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-hidden focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                      >
                        <option value="ask">Ask before closing (Close Alert)</option>
                        <option value="minimize_to_tray">Minimize to system tray</option>
                        <option value="exit">Quit application immediately</option>
                      </select>
                    </div>

                    <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800">
                      <div className="flex items-start gap-2.5">
                        <Power className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                        <div>
                          <label
                            htmlFor="autostart-toggle"
                            className="text-xs font-semibold text-slate-800 dark:text-slate-200 block cursor-pointer"
                          >
                            Launch at System Startup (Auto-Start)
                          </label>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            Automatically start Infinity Researcher when you sign in to your computer.
                          </span>
                        </div>
                      </div>
                      <input
                        id="autostart-toggle"
                        type="checkbox"
                        disabled={!systemBehavior.autostart_supported || isSavingSystemBehavior}
                        checked={systemBehavior.autostart_enabled}
                        onChange={(e) => void handleAutostartToggle(e.target.checked)}
                        className="w-4 h-4 rounded-sm border-slate-300 dark:border-white/20 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800">
                      <div className="flex items-start gap-2.5">
                        <MonitorDown className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
                        <div>
                          <label
                            htmlFor="start-minimized-toggle"
                            className="text-xs font-semibold text-slate-800 dark:text-slate-200 block cursor-pointer"
                          >
                            Start Minimized in System Tray
                          </label>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            When launched automatically at login, start discreetly inside the system tray.
                          </span>
                        </div>
                      </div>
                      <input
                        id="start-minimized-toggle"
                        type="checkbox"
                        disabled={isSavingSystemBehavior}
                        checked={systemBehavior.start_minimized_to_tray}
                        onChange={(e) => void handleStartMinimizedToggle(e.target.checked)}
                        className="w-4 h-4 rounded-sm border-slate-300 dark:border-white/20 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                      />
                    </div>
                  </div>
                </section>
              )}

              {/* Section 6: In-App Automatic Updates */}
              {isSectionVisible("updates", "In-App Automatic Updates", [
                "updates",
                "updater",
                "releases",
                "version",
                "download",
              ]) && (
                <UpdateSettingsCard
                  currentVersion={backendHealth?.app_version || "0.2.0"}
                />
              )}

              {/* Section 7: About & Creator Information */}
              {isSectionVisible("about", "About Infinity Researcher", [
                "about",
                "author",
                "creator",
                "sanjay",
                "license",
                "copyright",
                "setup",
                "bug",
              ]) && (
                <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                      <div className="w-12 h-12 shrink-0 flex items-center justify-center">
                        <img
                          src={applicationIcon}
                          alt="Infinity Researcher"
                          className="w-full h-full object-contain"
                        />
                      </div>
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <h2 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                            Infinity Researcher
                          </h2>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800 font-mono">
                            v{backendHealth?.app_version || "0.2.0"}
                          </span>
                        </div>
                        <p className="text-xs text-indigo-600 dark:text-indigo-400 font-medium">
                          Discover. Understand. Research.
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          An AI-powered academic workspace created by Sanjay.
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap sm:flex-col items-stretch gap-2 shrink-0">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openFeedbackCenter("bug")}
                        className="text-xs cursor-pointer"
                      >
                        <Bug className="w-3.5 h-3.5 mr-1.5 text-rose-500" />
                        <span>Bug / Feedback</span>
                      </Button>

                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setIsOnboardingOpen(true)}
                        className="text-xs cursor-pointer"
                      >
                        <Compass className="w-3.5 h-3.5 mr-1.5 text-indigo-500" />
                        <span>Setup Wizard</span>
                      </Button>

                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setIsAboutModalOpen(true)}
                        className="text-xs cursor-pointer"
                      >
                        <HelpCircle className="w-3.5 h-3.5 mr-1.5 text-slate-500" />
                        <span>About Info</span>
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 text-xs">
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                      <span className="text-[10px] uppercase font-semibold text-slate-400 dark:text-slate-500 block">
                        Author & Creator
                      </span>
                      <p className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                        Sanjay
                      </p>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                      <span className="text-[10px] uppercase font-semibold text-slate-400 dark:text-slate-500 block">
                        Publisher
                      </span>
                      <p className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                        Infinity Web Tech
                      </p>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800">
                      <span className="text-[10px] uppercase font-semibold text-slate-400 dark:text-slate-500 block">
                        Copyright
                      </span>
                      <p className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                        © 2026 Sanjay
                      </p>
                    </div>
                  </div>
                </section>
              )}
            </div>
          </div>
        </main>
      </div>

      {/* Deep Diagnostic Modal */}
      <Modal
        isOpen={isDiagnosticModalOpen}
        onClose={() => setIsDiagnosticModalOpen(false)}
        title="Tauri Core Diagnostics"
        maxWidth="lg"
      >
        <div className="py-2">
          <DiagnosticView />
        </div>
      </Modal>
    </div>
  );
};

export default SettingsView;
