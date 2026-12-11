import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Activity,
  Bell,
  BookOpen,
  Bot,
  ClipboardCheck,
  Compass,
  FileSearch,
  FileText,
  Globe,
  LayoutDashboard,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { isTauriEnvironment } from "../../lib/tauri-bridge";
import * as publishGuideApi from "../../lib/desktop-api/publishGuide";
import type {
  ComplianceCheckItem,
  ComplianceReport,
  GuidanceMessage,
  GuidanceSession,
  GuidelineChunkSearchHit,
  GuidelineVersion,
  ManuscriptAnalysis,
  PublicationSearchFilters,
  PublishGuidePreferences,
  PublishNotification,
  VenueAnnualStatsResponse,
  VenueDetails,
  VenueMonitor,
  VenueRecommendation,
  VenueRecord,
} from "../../lib/desktop-api/publishGuide";
import {
  PUBLISH_GUIDE_NAVIGATE_EVENT,
  publishGuideStore,
  type PublishGuideTab,
} from "./publishGuideStore";
import { PublishGuideLeftRail } from "./components/PublishGuideLeftRail";
import { PublishGuideAiPanel } from "./components/PublishGuideAiPanel";
import { OverviewDashboardScreen } from "./screens/OverviewDashboardScreen";
import { PaperAnalysisScreen } from "./screens/PaperAnalysisScreen";
import { JournalExplorerScreen } from "./screens/JournalExplorerScreen";
import { DirectoryGuideScreen } from "./screens/DirectoryGuideScreen";
import { PublicationDetailsScreen } from "./screens/PublicationDetailsScreen";
import { GuidelineMonitorScreen } from "./screens/GuidelineMonitorScreen";
import { ReadinessCheckerScreen } from "./screens/ReadinessCheckerScreen";
import { NotificationsAlertsScreen } from "./screens/NotificationsAlertsScreen";

const WORKSPACE_TABS: Array<{
  id: PublishGuideTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "analysis", label: "Paper Analysis", icon: FileSearch },
  { id: "explorer", label: "Explorer", icon: Compass },
  { id: "directory", label: "Directory & Sites", icon: Globe },
  { id: "details", label: "Details", icon: BookOpen },
  { id: "monitor", label: "Live Monitor", icon: Activity },
  { id: "readiness", label: "Readiness", icon: ClipboardCheck },
  { id: "notifications", label: "Alerts", icon: Bell },
];

export const PublishGuideView: React.FC = () => {
  const { papers, showToast, setActiveSection } = useApp();

  // Persistent store snapshot
  const [storeState, setStoreState] = useState(() => publishGuideStore.getState());
  useEffect(() => {
    return publishGuideStore.subscribe(() => {
      setStoreState({ ...publishGuideStore.getState() });
    });
  }, []);

  // Listen to explicit deep-link custom events
  useEffect(() => {
    const onNavigate = () => {
      setStoreState({ ...publishGuideStore.getState() });
    };
    window.addEventListener(PUBLISH_GUIDE_NAVIGATE_EVENT, onNavigate);
    return () => window.removeEventListener(PUBLISH_GUIDE_NAVIGATE_EVENT, onNavigate);
  }, []);

  // Responsive column switcher (< lg)
  const [mobilePane, setMobilePane] = useState<"left" | "center" | "right">("center");

  // Splitter dragging state
  const [isDraggingLeft, setIsDraggingLeft] = useState(false);
  const [isDraggingRight, setIsDraggingRight] = useState(false);

  // Domain state
  const [analyses, setAnalyses] = useState<ManuscriptAnalysis[]>([]);
  const [venues, setVenues] = useState<VenueRecord[]>([]);
  const [recommendations, setRecommendations] = useState<VenueRecommendation[]>([]);
  const [explorerMode, setExplorerMode] = useState<"venues" | "recommendations">(
    "venues"
  );
  const [venueDetails, setVenueDetails] = useState<VenueDetails | null>(null);
  const [annualStats, setAnnualStats] = useState<VenueAnnualStatsResponse | null>(
    null
  );
  const [isLoadingAnnualStats, setIsLoadingAnnualStats] = useState(false);
  const [annualStatsError, setAnnualStatsError] = useState<string | null>(null);
  const [guidelineVersions, setGuidelineVersions] = useState<GuidelineVersion[]>([]);
  const [guidelineSearchHits, setGuidelineSearchHits] = useState<
    GuidelineChunkSearchHit[]
  >([]);
  const [monitors, setMonitors] = useState<VenueMonitor[]>([]);
  const [notifications, setNotifications] = useState<PublishNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [complianceReports, setComplianceReports] = useState<ComplianceReport[]>([]);
  const [guidanceSessions, setGuidanceSessions] = useState<GuidanceSession[]>([]);
  const [activeGuidanceSessionId, setActiveGuidanceSessionId] = useState<
    string | null
  >(null);
  const [guidanceMessages, setGuidanceMessages] = useState<GuidanceMessage[]>([]);
  const [preferences, setPreferences] = useState<PublishGuidePreferences>({
    has_sherpa_api_key: false,
    has_scopus_api_key: false,
    default_poll_hours: 24,
    email_alerts_enabled: false,
  });

  // Loading / UI state
  const [useAiEnrichment, setUseAiEnrichment] = useState(true);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isLoadingVenues, setIsLoadingVenues] = useState(false);
  const [isBatchLookingUp, setIsBatchLookingUp] = useState(false);
  const [isImportingScopus, setIsImportingScopus] = useState(false);
  const [batchProgress, setBatchProgress] =
    useState<publishGuideApi.PublishGuideBatchProgressPayload | null>(null);
  const [verifyingVenueId, setVerifyingVenueId] = useState<string | null>(null);
  const [pollingVenueId, setPollingVenueId] = useState<string | null>(null);
  const [isSearchingGuidelines, setIsSearchingGuidelines] = useState(false);
  const [isCheckingReadiness, setIsCheckingReadiness] = useState(false);
  const [isAskingAi, setIsAskingAi] = useState(false);
  const [isSavingPreferences, setIsSavingPreferences] = useState(false);

  const quickUploadFallbackRef = useRef<HTMLInputElement | null>(null);

  const errorToast = useCallback(
    (err: unknown, fallback = "Operation failed.") => {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === "object" && err !== null && "message" in err
            ? String((err as { message: unknown }).message)
            : typeof err === "string"
              ? err
              : fallback;
      showToast(msg, "error");
    },
    [showToast]
  );

  // Initial hydrate
  const refreshAll = useCallback(async () => {
    try {
      const [
        loadedAnalyses,
        loadedVenues,
        loadedMonitors,
        loadedNotifs,
        loadedUnread,
        loadedReports,
        loadedSessions,
        loadedPrefs,
      ] = await Promise.all([
        publishGuideApi.publishGuideListAnalyses(50),
        publishGuideApi.publishGuideSearchVenues(publishGuideStore.getState().filters),
        publishGuideApi.publishGuideListMonitors(),
        publishGuideApi.publishGuideListNotifications(false, 100),
        publishGuideApi.publishGuideUnreadCount(),
        publishGuideApi.publishGuideListComplianceReports(null, null, 25),
        publishGuideApi.publishGuideListGuidanceSessions(null, null, 25),
        publishGuideApi.publishGuideGetPreferences(),
      ]);

      setAnalyses(loadedAnalyses);
      setVenues(loadedVenues);
      setMonitors(loadedMonitors);
      setNotifications(loadedNotifs);
      setUnreadCount(loadedUnread);
      publishGuideApi.notifyPublishGuideUnreadUpdated(loadedUnread);
      setComplianceReports(loadedReports);
      setGuidanceSessions(loadedSessions);
      setPreferences(loadedPrefs);

      const cur = publishGuideStore.getState();
      if (!cur.selectedAnalysisId && loadedAnalyses.length > 0) {
        publishGuideStore.setState({ selectedAnalysisId: loadedAnalyses[0].id });
      }
      if (!cur.selectedVenueId && loadedVenues.length > 0) {
        publishGuideStore.setState({ selectedVenueId: loadedVenues[0].id });
      }
    } catch (err) {
      errorToast(err, "Failed to load Publish Guide workspace.");
    }
  }, [errorToast]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Subscribe to real-time Tauri backend guideline notifications
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let active = true;
    void publishGuideApi
      .subscribePublishGuideEvents({
        onNotification: (notif) => {
          if (!active) return;
          setNotifications((prev) => [
            notif,
            ...prev.filter((item) => item.id !== notif.id),
          ]);
          setUnreadCount((prev) => {
            const next = notif.is_read ? prev : prev + 1;
            publishGuideApi.notifyPublishGuideUnreadUpdated(next);
            return next;
          });
        },
        onGuidelineChanged: () => {
          if (!active) return;
          void refreshAll();
        },
        onBatchProgress: (payload) => {
          if (!active) return;
          setBatchProgress(payload);
        },
      })
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [refreshAll]);

  // Load selected venue details & guideline versions whenever selectedVenueId changes
  useEffect(() => {
    const venueId = storeState.selectedVenueId;
    setAnnualStats(null);
    setAnnualStatsError(null);
    if (!venueId) {
      setVenueDetails(null);
      setGuidelineVersions([]);
      return;
    }
    let mounted = true;
    Promise.all([
      publishGuideApi.publishGuideGetVenueDetails(venueId),
      publishGuideApi.publishGuideListGuidelineVersions(venueId),
    ])
      .then(([details, versions]) => {
        if (!mounted) return;
        setVenueDetails(details);
        setGuidelineVersions(versions);
      })
      .catch(() => {
        // Ignore transient detail fetch failures
      });
    return () => {
      mounted = false;
    };
  }, [storeState.selectedVenueId]);

  // Load guidance messages when active session changes
  useEffect(() => {
    if (!activeGuidanceSessionId) {
      setGuidanceMessages([]);
      return;
    }
    let mounted = true;
    publishGuideApi
      .publishGuideListGuidanceMessages(activeGuidanceSessionId)
      .then((msgs) => {
        if (mounted) setGuidanceMessages(msgs);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [activeGuidanceSessionId]);

  const activeAnalysis = useMemo(
    () =>
      analyses.find((a) => a.id === storeState.selectedAnalysisId) ??
      analyses[0] ??
      null,
    [analyses, storeState.selectedAnalysisId]
  );

  const activeVenue = useMemo(
    () =>
      venueDetails?.venue ??
      venues.find((v) => v.id === storeState.selectedVenueId) ??
      venues[0] ??
      null,
    [venueDetails, venues, storeState.selectedVenueId]
  );

  const activeGuideline = useMemo(
    () =>
      guidelineVersions.find((v) => v.id === storeState.selectedGuidelineVersionId) ??
      venueDetails?.current_guideline ??
      guidelineVersions.find((v) => v.is_current) ??
      guidelineVersions[0] ??
      null,
    [guidelineVersions, storeState.selectedGuidelineVersionId, venueDetails]
  );

  // Drag splitters matching DiscoverView
  const handleLeftResizeStart = useCallback(
    (e: React.PointerEvent | React.MouseEvent) => {
      e.preventDefault();
      setIsDraggingLeft(true);
      const startX = e.clientX;
      const startWidth = storeState.leftPaneWidth;

      const onMove = (ev: PointerEvent | MouseEvent) => {
        const nextWidth = Math.min(
          Math.max(startWidth + (ev.clientX - startX), 240),
          460
        );
        publishGuideStore.setState({ leftPaneWidth: nextWidth });
      };

      const onUp = () => {
        setIsDraggingLeft(false);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [storeState.leftPaneWidth]
  );

  const handleRightResizeStart = useCallback(
    (e: React.PointerEvent | React.MouseEvent) => {
      e.preventDefault();
      setIsDraggingRight(true);
      const startX = e.clientX;
      const startWidth = storeState.rightPaneWidth;

      const onMove = (ev: PointerEvent | MouseEvent) => {
        const nextWidth = Math.min(
          Math.max(startWidth + (startX - ev.clientX), 280),
          580
        );
        publishGuideStore.setState({ rightPaneWidth: nextWidth });
      };

      const onUp = () => {
        setIsDraggingRight(false);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [storeState.rightPaneWidth]
  );

  // Actions
  const handleAnalyzeFilePath = async (filePath: string, forceOcr = false) => {
    setIsAnalyzing(true);
    try {
      const result = await publishGuideApi.publishGuideAnalyzeManuscript({
        file_path: filePath,
        use_ai_enrichment: useAiEnrichment,
        ...(forceOcr ? { force_ocr: true } : {}),
      });
      setAnalyses((prev) => [
        result,
        ...prev.filter((item) => item.id !== result.id),
      ]);
      publishGuideStore.setState({
        selectedAnalysisId: result.id,
        activeTab: "analysis",
      });
      setMobilePane("center");
      showToast(
        result.requires_ocr
          ? "Manuscript parsed (OCR warning: scanned PDF detected)."
          : `Analyzed "${result.title || result.file_name}"`,
        result.requires_ocr ? "warning" : "success"
      );
    } catch (err) {
      errorToast(err, "Failed to analyze manuscript file.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAnalyzeLibraryPaper = async (paperId: string, forceOcr = false) => {
    setIsAnalyzing(true);
    try {
      const result = await publishGuideApi.publishGuideAnalyzeManuscript({
        paper_id: paperId,
        use_ai_enrichment: useAiEnrichment,
        ...(forceOcr ? { force_ocr: true } : {}),
      });
      setAnalyses((prev) => [
        result,
        ...prev.filter((item) => item.id !== result.id),
      ]);
      publishGuideStore.setState({
        selectedAnalysisId: result.id,
        activeTab: "analysis",
      });
      setMobilePane("center");
      showToast(`Analyzed library paper "${result.title || result.file_name}"`, "success");
    } catch (err) {
      errorToast(err, "Failed to analyze library paper.");
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleReanalyzeWithOcr = async (analysisId: string) => {
    const target = analyses.find((a) => a.id === analysisId);
    if (!target) return;
    if (target.paper_id) {
      await handleAnalyzeLibraryPaper(target.paper_id, true);
    } else if (target.file_path) {
      await handleAnalyzeFilePath(target.file_path, true);
    } else {
      showToast(
        "Re-upload the scanned file from your disk to run Hybrid OCR.",
        "warning"
      );
    }
  };

  const handleQuickUploadFromCenter = async () => {
    if (isTauriEnvironment()) {
      try {
        const picked = await open({
          multiple: false,
          filters: [
            { name: "Manuscripts", extensions: ["pdf", "docx", "txt", "md"] },
          ],
        });
        if (typeof picked === "string" && picked.trim()) {
          await handleAnalyzeFilePath(picked);
        }
      } catch (err) {
        errorToast(err, "Could not open file picker.");
      }
      return;
    }
    quickUploadFallbackRef.current?.click();
  };

  const handleDeleteAnalysis = async (analysisId: string) => {
    try {
      const ok = await publishGuideApi.publishGuideDeleteAnalysis(analysisId);
      if (ok) {
        setAnalyses((prev) => prev.filter((a) => a.id !== analysisId));
        if (storeState.selectedAnalysisId === analysisId) {
          publishGuideStore.setState({ selectedAnalysisId: null });
        }
        showToast("Deleted manuscript analysis.", "info");
      }
    } catch (err) {
      errorToast(err, "Failed to delete analysis.");
    }
  };

  const handleSeedBundledVenues = async () => {
    setIsLoadingVenues(true);
    try {
      const seeded = await publishGuideApi.publishGuideSeedBundledVenues();
      setVenues(seeded);
      if (seeded.length > 0 && !storeState.selectedVenueId) {
        publishGuideStore.setState({ selectedVenueId: seeded[0].id });
      }
      showToast(
        seeded.length > 0
          ? `Loaded ${seeded.length} bundled publication venues.`
          : "No bundled venues available in offline preview.",
        "info"
      );
    } catch (err) {
      errorToast(err, "Failed to seed bundled venues.");
    } finally {
      setIsLoadingVenues(false);
    }
  };

  const handleSeedDirectoryVenues = async () => {
    setIsLoadingVenues(true);
    try {
      const seeded = await publishGuideApi.publishGuideSeedDirectoryVenues();
      setVenues(seeded);
      setExplorerMode("venues");
      publishGuideStore.setState({
        activeTab: "explorer",
        ...(seeded.length > 0 && !storeState.selectedVenueId
          ? { selectedVenueId: seeded[0].id }
          : {}),
      });
      showToast(
        seeded.length > 0
          ? `Loaded ${seeded.length} national, CS/AI, and bundled directory venues.`
          : "Directory seeding requires desktop runtime (no synthetic venues shown offline).",
        seeded.length > 0 ? "success" : "info"
      );
    } catch (err) {
      errorToast(err, "Failed to seed directory venues.");
    } finally {
      setIsLoadingVenues(false);
    }
  };

  const handleSearchLocalVenues = useCallback(
    async (overrideFilters = storeState.filters, overrideQuery = storeState.searchQuery) => {
      setIsLoadingVenues(true);
      try {
        const results = await publishGuideApi.publishGuideSearchVenues({
          ...overrideFilters,
          query: overrideQuery.trim() || null,
        });
        setVenues(results);
        setExplorerMode("venues");
      } catch (err) {
        errorToast(err, "Failed to search venues.");
      } finally {
        setIsLoadingVenues(false);
      }
    },
    [storeState.filters, storeState.searchQuery, errorToast]
  );

  const handleApplyExplorerPreset = (
    query: string,
    filtersPatch: Partial<PublicationSearchFilters>
  ) => {
    const nextFilters: PublicationSearchFilters = {
      query: query.trim() || null,
      venue_type: null,
      publication_route: null,
      free_to_publish_only: false,
      free_to_read_only: false,
      open_access_only: false,
      verified_only: false,
      scopus_verified_only: false,
      followed_only: false,
      has_bundled_template: false,
      max_apc_usd: null,
      country_code: null,
      ...filtersPatch,
    };
    publishGuideStore.setState({
      searchQuery: query,
      filters: nextFilters,
    });
    setExplorerMode("venues");
    void handleSearchLocalVenues(nextFilters, query);
  };

  const handleDiscoverLiveVenues = async (overrideQuery?: string) => {
    const effectiveQuery = (overrideQuery ?? storeState.searchQuery).trim();
    const effectiveFilters = {
      ...storeState.filters,
      query: effectiveQuery || null,
    };
    if (overrideQuery !== undefined) {
      publishGuideStore.setState({
        searchQuery: overrideQuery,
        activeTab: "explorer",
      });
      setMobilePane("center");
    }
    setIsLoadingVenues(true);
    try {
      const results = await publishGuideApi.publishGuideDiscoverVenues(
        effectiveQuery || null,
        effectiveFilters,
        true
      );
      setVenues(results);
      setExplorerMode("venues");
      publishGuideStore.setState({ activeTab: "explorer" });
      showToast(`Discovered ${results.length} venues from registries.`, "success");
    } catch (err) {
      errorToast(err, "Live venue discovery failed.");
    } finally {
      setIsLoadingVenues(false);
    }
  };

  const handleLoadAnnualStats = useCallback(
    async (venueId: string, startYear?: number | null) => {
      setIsLoadingAnnualStats(true);
      setAnnualStatsError(null);
      try {
        const response = await publishGuideApi.publishGuideGetVenueAnnualStats({
          venueId,
          startYear: startYear ?? null,
        });
        setAnnualStats(response);
        return response;
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Failed to load annual publication statistics.";
        setAnnualStatsError(msg);
        errorToast(err, msg);
        return undefined;
      } finally {
        setIsLoadingAnnualStats(false);
      }
    },
    [errorToast]
  );

  const handleRecommendVenues = async (analysisId?: string) => {
    const targetId = analysisId || activeAnalysis?.id;
    if (!targetId) {
      showToast("Analyze or select a manuscript first to rank venues.", "info");
      return;
    }
    setIsLoadingVenues(true);
    try {
      const recs = await publishGuideApi.publishGuideRecommendVenues(
        targetId,
        storeState.filters,
        false
      );
      setRecommendations(recs);
      setExplorerMode("recommendations");
      publishGuideStore.setState({ activeTab: "explorer" });
      setMobilePane("center");
      if (recs.length > 0 && !storeState.selectedVenueId) {
        publishGuideStore.setState({ selectedVenueId: recs[0].venue.id });
      }
    } catch (err) {
      errorToast(err, "Failed to recommend venues.");
    } finally {
      setIsLoadingVenues(false);
    }
  };

  const syncExplorerVenuesAfterImport = useCallback(
    async (importedVenues: VenueRecord[]) => {
      let refreshed: VenueRecord[] = [];
      try {
        refreshed = await publishGuideApi.publishGuideSearchVenues(
          publishGuideStore.getState().filters
        );
      } catch {
        refreshed = [];
      }

      setVenues((prev) => {
        const byId = new Map(prev.map((v) => [v.id, v]));
        for (const venue of refreshed) {
          byId.set(venue.id, venue);
        }
        for (const venue of importedVenues) {
          byId.set(venue.id, venue);
        }
        return Array.from(byId.values());
      });

      setExplorerMode("venues");
      const cur = publishGuideStore.getState();
      publishGuideStore.setState({
        activeTab: "explorer",
        ...(importedVenues.length > 0 && !cur.selectedVenueId
          ? { selectedVenueId: importedVenues[0].id }
          : {}),
      });
    },
    []
  );

  const handleBatchLookupVenues = async (
    params: publishGuideApi.BatchLookupVenuesParams
  ): Promise<publishGuideApi.BatchLookupResult | null> => {
    setIsBatchLookingUp(true);
    setBatchProgress(null);
    try {
      const result = await publishGuideApi.publishGuideBatchLookupVenues(params);
      await syncExplorerVenuesAfterImport(result.venues);
      showToast(
        result.errors.length > 0
          ? `Batch lookup imported ${result.imported_count} venues (${result.scopus_matched_count} Scopus matched, ${result.errors.length} unresolved).`
          : `Batch lookup imported ${result.imported_count} venues (${result.scopus_matched_count} Scopus matched).`,
        result.errors.length > 0 ? "warning" : "success"
      );
      return result;
    } catch (err) {
      errorToast(err, "Batch ISSN/title lookup failed.");
      return null;
    } finally {
      setIsBatchLookingUp(false);
    }
  };

  const handleImportScopusList = async (
    params: publishGuideApi.ImportScopusListParams
  ): Promise<publishGuideApi.ScopusTitleListImportSummary | null> => {
    setIsImportingScopus(true);
    try {
      const summary = await publishGuideApi.publishGuideImportScopusList(params);
      await syncExplorerVenuesAfterImport(summary.imported_venues);
      showToast(
        `Imported ${summary.imported_count} venues from "${summary.file_name}" (${summary.matched_active_count} Scopus active, ${summary.discontinued_count} discontinued).`,
        "success"
      );
      return summary;
    } catch (err) {
      errorToast(err, "Official Scopus Source List import failed.");
      return null;
    } finally {
      setIsImportingScopus(false);
    }
  };

  const handleVerifyVenue = async (venueId: string) => {
    setVerifyingVenueId(venueId);
    try {
      const updated = await publishGuideApi.publishGuideVerifyVenue(venueId);
      setVenues((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
      setRecommendations((prev) =>
        prev.map((r) => (r.venue.id === updated.id ? { ...r, venue: updated } : r))
      );
      if (venueDetails?.venue.id === updated.id) {
        setVenueDetails({ ...venueDetails, venue: updated });
      }
      showToast(
        `Verified "${updated.name}": ${updated.verification_status}`,
        "success"
      );
    } catch (err) {
      errorToast(err, "Venue verification failed.");
    } finally {
      setVerifyingVenueId(null);
    }
  };

  const handleToggleFollow = async (venue: VenueRecord) => {
    try {
      if (venue.is_followed) {
        await publishGuideApi.publishGuideUnfollowVenue(venue.id);
        setVenues((prev) =>
          prev.map((v) => (v.id === venue.id ? { ...v, is_followed: false } : v))
        );
        setMonitors((prev) => prev.filter((m) => m.venue_id !== venue.id));
        if (venueDetails?.venue.id === venue.id) {
          setVenueDetails({
            ...venueDetails,
            venue: { ...venueDetails.venue, is_followed: false },
            monitor: null,
          });
        }
        showToast(`Unfollowed "${venue.name}".`, "info");
      } else {
        const monitor = await publishGuideApi.publishGuideFollowVenue({
          venue_id: venue.id,
          poll_interval_hours: preferences.default_poll_hours,
        });
        setVenues((prev) =>
          prev.map((v) => (v.id === venue.id ? { ...v, is_followed: true } : v))
        );
        setMonitors((prev) => [
          monitor,
          ...prev.filter((m) => m.venue_id !== venue.id),
        ]);
        if (venueDetails?.venue.id === venue.id) {
          setVenueDetails({
            ...venueDetails,
            venue: { ...venueDetails.venue, is_followed: true },
            monitor,
          });
        }
        showToast(`Following & monitoring "${venue.name}".`, "success");
      }
    } catch (err) {
      errorToast(err, "Failed to update venue monitor.");
    }
  };

  const handlePollVenueGuidelines = async (venueId: string, forceFetch = true) => {
    setPollingVenueId(venueId);
    try {
      const version = await publishGuideApi.publishGuidePollVenueGuidelines(
        venueId,
        forceFetch
      );
      const [versions, refreshedMonitors, refreshedNotifs, refreshedUnread] =
        await Promise.all([
          publishGuideApi.publishGuideListGuidelineVersions(venueId),
          publishGuideApi.publishGuideListMonitors(),
          publishGuideApi.publishGuideListNotifications(false, 100),
          publishGuideApi.publishGuideUnreadCount(),
        ]);
      setGuidelineVersions(versions);
      setMonitors(refreshedMonitors);
      setNotifications(refreshedNotifs);
      setUnreadCount(refreshedUnread);
      publishGuideApi.notifyPublishGuideUnreadUpdated(refreshedUnread);
      publishGuideStore.setState({
        selectedVenueId: venueId,
        selectedGuidelineVersionId: version.id,
      });
      showToast(
        `Guideline snapshot v${version.version_number} refreshed.`,
        "success"
      );
    } catch (err) {
      errorToast(err, "Guideline poll failed.");
    } finally {
      setPollingVenueId(null);
    }
  };

  const handleSearchGuidelines = async (
    query: string,
    venueId?: string | null
  ) => {
    setIsSearchingGuidelines(true);
    try {
      const hits = await publishGuideApi.publishGuideSearchGuidelines(
        query,
        venueId ?? null,
        20
      );
      setGuidelineSearchHits(hits);
    } catch (err) {
      errorToast(err, "Guideline search failed.");
    } finally {
      setIsSearchingGuidelines(false);
    }
  };

  const handleSavePreferences = async (
    prefs: publishGuideApi.SavePublishGuidePreferencesInput
  ) => {
    setIsSavingPreferences(true);
    try {
      const saved = await publishGuideApi.publishGuideSavePreferences(prefs);
      setPreferences(saved);
      showToast("Monitor preferences saved.", "success");
    } catch (err) {
      errorToast(err, "Failed to save monitor preferences.");
    } finally {
      setIsSavingPreferences(false);
    }
  };

  const handleCheckReadiness = async (
    analysisId: string,
    venueId: string,
    includeAiSummary = true
  ) => {
    setIsCheckingReadiness(true);
    try {
      const report = await publishGuideApi.publishGuideCheckReadiness(
        analysisId,
        venueId,
        includeAiSummary
      );
      setComplianceReports((prev) => [
        report,
        ...prev.filter((r) => r.id !== report.id),
      ]);
      publishGuideStore.setState({
        selectedAnalysisId: analysisId,
        selectedVenueId: venueId,
        activeTab: "readiness",
      });
      setMobilePane("center");
      showToast(
        `Readiness audit complete: ${Math.round(report.score)}% (${report.overall_status}).`,
        "success"
      );
    } catch (err) {
      errorToast(err, "Readiness check failed.");
    } finally {
      setIsCheckingReadiness(false);
    }
  };

  const handleMarkNotificationRead = async (id: string, isRead: boolean) => {
    try {
      const ok = await publishGuideApi.publishGuideMarkNotificationRead(id, isRead);
      if (ok) {
        setNotifications((prev) => {
          const nextList = prev.map((n) =>
            n.id === id ? { ...n, is_read: isRead } : n
          );
          const nextUnread = nextList.filter((n) => !n.is_read).length;
          setUnreadCount(nextUnread);
          publishGuideApi.notifyPublishGuideUnreadUpdated(nextUnread);
          return nextList;
        });
      }
    } catch (err) {
      errorToast(err, "Failed to update notification status.");
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      await publishGuideApi.publishGuideMarkAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
      setUnreadCount(0);
      publishGuideApi.notifyPublishGuideUnreadUpdated(0);
      showToast("Marked all guideline alerts as read.", "info");
    } catch (err) {
      errorToast(err, "Failed to mark alerts read.");
    }
  };

  const handleAskPrompt = async (prompt: string) => {
    setIsAskingAi(true);
    const optimisticUserMsg: GuidanceMessage = {
      id: `local_u_${Date.now()}`,
      session_id: activeGuidanceSessionId || "pending",
      role: "user",
      content: prompt,
      citations: [],
      guideline_version_ids: [],
      provider_id: null,
      model_name: null,
      is_verified: true,
      created_at: new Date().toISOString(),
    };
    setGuidanceMessages((prev) => [...prev, optimisticUserMsg]);

    try {
      const reply = await publishGuideApi.publishGuideAskGuidance({
        session_id: activeGuidanceSessionId,
        prompt,
        analysis_id: activeAnalysis?.id ?? null,
        venue_id: activeVenue?.id ?? null,
      });
      setActiveGuidanceSessionId(reply.session_id);
      const [persistedMsgs, refreshedSessions] = await Promise.all([
        publishGuideApi.publishGuideListGuidanceMessages(reply.session_id),
        publishGuideApi.publishGuideListGuidanceSessions(null, null, 25),
      ]);
      setGuidanceMessages(
        persistedMsgs.length > 0 ? persistedMsgs : [optimisticUserMsg, reply]
      );
      setGuidanceSessions(refreshedSessions);
    } catch (err) {
      setGuidanceMessages((prev) =>
        prev.filter((m) => m.id !== optimisticUserMsg.id)
      );
      errorToast(err, "Publish Guide AI request failed.");
    } finally {
      setIsAskingAi(false);
    }
  };

  const handleDeleteGuidanceSession = async (sessionId: string) => {
    try {
      const ok = await publishGuideApi.publishGuideDeleteGuidanceSession(sessionId);
      if (ok) {
        setGuidanceSessions((prev) => prev.filter((s) => s.id !== sessionId));
        if (activeGuidanceSessionId === sessionId) {
          setActiveGuidanceSessionId(null);
          setGuidanceMessages([]);
        }
      }
    } catch (err) {
      errorToast(err, "Failed to delete guidance session.");
    }
  };

  const handleOpenInPaperSynthesis = (templateId: string, venue: VenueRecord) => {
    try {
      window.sessionStorage.setItem("infinity_paper_orchestra_template_id", templateId);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(
      new CustomEvent("infinity:paper-orchestra-template", {
        detail: { templateId, venueId: venue.id, venueName: venue.name },
      })
    );
    setActiveSection("paper_orchestra");
    showToast(`Opened Paper Synthesis with template "${templateId}".`, "success");
  };

  const handleAskAiToFixCheck = (check: ComplianceCheckItem) => {
    const prompt = `How do I resolve readiness ${check.status} on "${check.label}"? Expected: ${check.expected || "N/A"}. Actual: ${check.actual || "N/A"}.`;
    publishGuideStore.setState({
      aiPromptDraft: prompt,
      isRightPaneCollapsed: false,
    });
    setMobilePane("right");
  };

  const openVenueDetails = (venueId: string) => {
    publishGuideStore.setState({
      selectedVenueId: venueId,
      activeTab: "details",
    });
    setMobilePane("center");
  };

  const openVenueReadiness = (venueId: string) => {
    publishGuideStore.setState({
      selectedVenueId: venueId,
      activeTab: "readiness",
    });
    setMobilePane("center");
    if (activeAnalysis) {
      void handleCheckReadiness(activeAnalysis.id, venueId, true);
    }
  };

  return (
    <div
      data-testid="publish-guide-workspace"
      className="flex-1 h-full w-full flex flex-col min-h-0 overflow-hidden bg-slate-50 dark:bg-[#0F172A] text-slate-900 dark:text-slate-100"
    >
      <input
        ref={quickUploadFallbackRef}
        type="file"
        accept=".pdf,.docx,.txt,.md"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          const fileWithPath = file as File & { path?: string };
          void handleAnalyzeFilePath(fileWithPath.path || file.name);
        }}
      />

      {/* Responsive Mobile/Tablet Column Switcher (< lg) */}
      <div className="lg:hidden flex items-center gap-1 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101827] shrink-0">
        {(
          [
            { id: "left", label: "Manuscripts & Filters" },
            { id: "center", label: "Workspace" },
            { id: "right", label: "AI Assistant" },
          ] as const
        ).map((col) => (
          <button
            key={col.id}
            type="button"
            onClick={() => setMobilePane(col.id)}
            className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              mobilePane === col.id
                ? "bg-[#2563EB] text-white"
                : "text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800"
            }`}
          >
            {col.label}
          </button>
        ))}
      </div>

      {/* 3-Column Resizable Workspace */}
      <div className="flex-1 flex min-h-0 w-full overflow-hidden">
        {/* LEFT COLUMN */}
        {storeState.isLeftPaneCollapsed ? (
          <div className="hidden lg:flex w-9 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101827] flex-col items-center py-3 select-none">
            <button
              type="button"
              onClick={() => publishGuideStore.setState({ isLeftPaneCollapsed: false })}
              title="Expand manuscripts & filters panel"
              aria-label="Expand manuscripts & filters panel"
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <FileText className="w-4 h-4" />
            </button>
            <div className="mt-8 [writing-mode:vertical-rl] rotate-180 text-[10px] font-bold text-slate-400 tracking-wider uppercase">
              Manuscripts
            </div>
          </div>
        ) : (
          <div
            className={`${
              mobilePane === "left" ? "flex w-full lg:w-auto" : "hidden lg:flex"
            } h-full min-h-0 shrink-0`}
          >
            <PublishGuideLeftRail
              width={storeState.leftPaneWidth}
              analyses={analyses}
              selectedAnalysisId={activeAnalysis?.id ?? null}
              venues={venues}
              monitors={monitors}
              libraryPapers={papers}
              filters={storeState.filters}
              useAiEnrichment={useAiEnrichment}
              isAnalyzing={isAnalyzing}
              onToggleAiEnrichment={setUseAiEnrichment}
              onSelectAnalysis={(id) => {
                publishGuideStore.setState({
                  selectedAnalysisId: id,
                  activeTab: "analysis",
                });
                setMobilePane("center");
              }}
              onDeleteAnalysis={(id) => void handleDeleteAnalysis(id)}
              onAnalyzeFilePath={(path) => void handleAnalyzeFilePath(path)}
              onAnalyzeLibraryPaper={(paperId) =>
                void handleAnalyzeLibraryPaper(paperId)
              }
              onUpdateFilters={(patch) => {
                publishGuideStore.updateFilters(patch);
                void handleSearchLocalVenues(
                  { ...storeState.filters, ...patch },
                  storeState.searchQuery
                );
              }}
              onResetFilters={() => {
                publishGuideStore.resetFilters();
                void handleSearchLocalVenues(
                  publishGuideStore.getState().filters,
                  ""
                );
              }}
              onOpenVenueDetails={openVenueDetails}
              onCollapse={() =>
                publishGuideStore.setState({ isLeftPaneCollapsed: true })
              }
              onErrorToast={(msg) => showToast(msg, "error")}
            />
          </div>
        )}

        {/* Left Splitter */}
        {!storeState.isLeftPaneCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            tabIndex={0}
            title="Drag to resize left panel (Double-click to reset)"
            onPointerDown={handleLeftResizeStart}
            onMouseDown={handleLeftResizeStart}
            onDoubleClick={() => publishGuideStore.setState({ leftPaneWidth: 296 })}
            className={`hidden lg:flex relative group w-2 -ml-1 cursor-col-resize z-20 items-center justify-center select-none transition-colors shrink-0 ${
              isDraggingLeft ? "bg-blue-600/30" : "hover:bg-blue-500/20"
            }`}
          >
            <div
              className={`w-0.5 h-8 rounded-full transition-colors ${
                isDraggingLeft
                  ? "bg-blue-600 dark:bg-cyan-400"
                  : "bg-slate-300 dark:bg-slate-700 group-hover:bg-blue-500"
              }`}
            />
          </div>
        )}

        {/* CENTER COLUMN: 7-Screen Workspace */}
        <section
          aria-label="Publish Guide Workspace"
          className={`${
            mobilePane === "center" ? "flex" : "hidden lg:flex"
          } flex-1 min-w-0 h-full flex-col min-h-0 overflow-hidden bg-slate-50 dark:bg-[#101827]`}
        >
          {/* 7-Screen Workspace Switcher */}
          <div
            role="tablist"
            aria-label="Publish Guide sub-screens"
            className="h-11 px-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] flex items-center gap-1 overflow-x-auto shrink-0"
          >
            {WORKSPACE_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = storeState.activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => publishGuideStore.setState({ activeTab: tab.id })}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    isActive
                      ? "bg-[#2563EB] text-white shadow-2xs"
                      : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.label}</span>
                  {tab.id === "notifications" && unreadCount > 0 && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                        isActive
                          ? "bg-white/20 text-white"
                          : "bg-cyan-500/20 text-cyan-700 dark:text-cyan-300"
                      }`}
                    >
                      {unreadCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Active Screen Body */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5">
            {storeState.activeTab === "overview" && (
              <OverviewDashboardScreen
                analyses={analyses}
                selectedAnalysis={activeAnalysis}
                venues={venues}
                recommendations={recommendations}
                notifications={notifications}
                unreadCount={unreadCount}
                complianceReports={complianceReports}
                guidanceSessions={guidanceSessions}
                isLoading={isLoadingVenues}
                onNavigateTab={(tab, venueId) => {
                  publishGuideStore.setState({
                    activeTab: tab,
                    ...(venueId ? { selectedVenueId: venueId } : {}),
                  });
                }}
                onSelectAnalysis={(analysisId) =>
                  publishGuideStore.setState({ selectedAnalysisId: analysisId })
                }
                onSeedBundledVenues={() => void handleSeedBundledVenues()}
                onTriggerUpload={() => void handleQuickUploadFromCenter()}
                onFindSuitablePublications={() => void handleRecommendVenues()}
              />
            )}

            {storeState.activeTab === "analysis" && (
              <PaperAnalysisScreen
                analysis={activeAnalysis}
                isRecommending={isLoadingVenues}
                isRunningOcr={isAnalyzing}
                hasSelectedVenue={Boolean(activeVenue)}
                onFindSuitablePublications={(id) => void handleRecommendVenues(id)}
                onCheckReadiness={() => {
                  if (activeAnalysis && activeVenue) {
                    void handleCheckReadiness(activeAnalysis.id, activeVenue.id, true);
                  }
                }}
                onTriggerUpload={() => void handleQuickUploadFromCenter()}
                onRunOcr={(id) => void handleReanalyzeWithOcr(id)}
              />
            )}

            {storeState.activeTab === "explorer" && (
              <JournalExplorerScreen
                searchQuery={storeState.searchQuery}
                filters={storeState.filters}
                venues={venues}
                recommendations={recommendations}
                viewMode={explorerMode}
                selectedAnalysisId={activeAnalysis?.id ?? null}
                isLoading={isLoadingVenues}
                verifyingVenueId={verifyingVenueId}
                isBatchLookingUp={isBatchLookingUp}
                isImportingScopus={isImportingScopus}
                batchProgress={batchProgress}
                onChangeSearchQuery={(q) =>
                  publishGuideStore.setState({ searchQuery: q })
                }
                onSearchLocal={() => void handleSearchLocalVenues()}
                onDiscoverLive={() => void handleDiscoverLiveVenues()}
                onRecommendForPaper={() => void handleRecommendVenues()}
                onSeedBundled={() => void handleSeedBundledVenues()}
                onSeedDirectory={() => void handleSeedDirectoryVenues()}
                onApplyPreset={handleApplyExplorerPreset}
                onSwitchViewMode={setExplorerMode}
                onVerifyVenue={(id) => void handleVerifyVenue(id)}
                onToggleFollow={(v) => void handleToggleFollow(v)}
                onViewDetails={openVenueDetails}
                onCheckReadiness={openVenueReadiness}
                onBatchLookup={handleBatchLookupVenues}
                onImportScopusList={handleImportScopusList}
                onErrorToast={(msg) => showToast(msg, "error")}
              />
            )}

            {storeState.activeTab === "directory" && (
              <DirectoryGuideScreen
                onExploreQuery={(query) => void handleDiscoverLiveVenues(query)}
                onSeedDirectoryVenues={() => void handleSeedDirectoryVenues()}
                isSeedingDirectory={isLoadingVenues}
                onErrorToast={(msg) => showToast(msg, "error")}
              />
            )}

            {storeState.activeTab === "details" && (
              <PublicationDetailsScreen
                venueDetails={
                  venueDetails ??
                  (activeVenue
                    ? {
                        venue: activeVenue,
                        current_guideline: activeGuideline,
                        monitor:
                          monitors.find((m) => m.venue_id === activeVenue.id) ?? null,
                      }
                    : null)
                }
                guidelineVersions={guidelineVersions}
                isPolling={pollingVenueId === activeVenue?.id}
                isVerifying={verifyingVenueId === activeVenue?.id}
                annualStats={annualStats}
                isLoadingAnnualStats={isLoadingAnnualStats}
                annualStatsError={annualStatsError}
                onLoadAnnualStats={handleLoadAnnualStats}
                onVerifyVenue={(id) => void handleVerifyVenue(id)}
                onToggleFollow={(v) => void handleToggleFollow(v)}
                onPollGuidelines={(id) => void handlePollVenueGuidelines(id, true)}
                onCheckReadiness={openVenueReadiness}
                onOpenInPaperSynthesis={handleOpenInPaperSynthesis}
                onGoToExplorer={() =>
                  publishGuideStore.setState({ activeTab: "explorer" })
                }
                onErrorToast={(msg) => showToast(msg, "error")}
              />
            )}

            {storeState.activeTab === "monitor" && (
              <GuidelineMonitorScreen
                venues={venues}
                monitors={monitors}
                selectedVenueId={activeVenue?.id ?? null}
                guidelineVersions={guidelineVersions}
                selectedVersionId={storeState.selectedGuidelineVersionId}
                preferences={preferences}
                searchHits={guidelineSearchHits}
                isPollingVenueId={pollingVenueId}
                isSearchingGuidelines={isSearchingGuidelines}
                isSavingPreferences={isSavingPreferences}
                onSelectVenue={(id) =>
                  publishGuideStore.setState({ selectedVenueId: id })
                }
                onSelectVersion={(versionId) =>
                  publishGuideStore.setState({ selectedGuidelineVersionId: versionId })
                }
                onPollVenue={(id, force) => void handlePollVenueGuidelines(id, force)}
                onUnfollowVenue={(id) => {
                  const v = venues.find((item) => item.id === id);
                  if (v) void handleToggleFollow({ ...v, is_followed: true });
                }}
                onSearchGuidelines={(q, vid) => void handleSearchGuidelines(q, vid)}
                onSavePreferences={handleSavePreferences}
                onErrorToast={(msg) => showToast(msg, "error")}
              />
            )}

            {storeState.activeTab === "readiness" && (
              <ReadinessCheckerScreen
                analyses={analyses}
                venues={venues}
                selectedAnalysisId={activeAnalysis?.id ?? null}
                selectedVenueId={activeVenue?.id ?? null}
                reports={complianceReports}
                isChecking={isCheckingReadiness}
                onSelectAnalysis={(id) =>
                  publishGuideStore.setState({ selectedAnalysisId: id })
                }
                onSelectVenue={(id) =>
                  publishGuideStore.setState({ selectedVenueId: id })
                }
                onRunCheck={(aid, vid, ai) =>
                  void handleCheckReadiness(aid, vid, ai)
                }
                onAskAiToFix={handleAskAiToFixCheck}
                onErrorToast={(msg) => showToast(msg, "error")}
              />
            )}

            {storeState.activeTab === "notifications" && (
              <NotificationsAlertsScreen
                notifications={notifications}
                unreadCount={unreadCount}
                onMarkRead={(id, read) => void handleMarkNotificationRead(id, read)}
                onMarkAllRead={() => void handleMarkAllNotificationsRead()}
                onInspectVenueDiff={(venueId, versionId) => {
                  publishGuideStore.setState({
                    selectedVenueId: venueId,
                    selectedGuidelineVersionId: versionId ?? null,
                    activeTab: "monitor",
                  });
                }}
                onErrorToast={(msg) => showToast(msg, "error")}
              />
            )}
          </div>
        </section>

        {/* Right Splitter */}
        {!storeState.isRightPaneCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            tabIndex={0}
            title="Drag to resize AI assistant panel (Double-click to reset)"
            onPointerDown={handleRightResizeStart}
            onMouseDown={handleRightResizeStart}
            onDoubleClick={() => publishGuideStore.setState({ rightPaneWidth: 360 })}
            className={`hidden lg:flex relative group w-2 -mr-1 cursor-col-resize z-20 items-center justify-center select-none transition-colors shrink-0 ${
              isDraggingRight ? "bg-blue-600/30" : "hover:bg-blue-500/20"
            }`}
          >
            <div
              className={`w-0.5 h-8 rounded-full transition-colors ${
                isDraggingRight
                  ? "bg-blue-600 dark:bg-cyan-400"
                  : "bg-slate-300 dark:bg-slate-700 group-hover:bg-blue-500"
              }`}
            />
          </div>
        )}

        {/* RIGHT COLUMN */}
        {storeState.isRightPaneCollapsed ? (
          <div className="hidden lg:flex w-9 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101827] flex-col items-center py-3 select-none">
            <button
              type="button"
              onClick={() =>
                publishGuideStore.setState({ isRightPaneCollapsed: false })
              }
              title="Expand Publish Guide AI assistant"
              aria-label="Expand Publish Guide AI assistant"
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Bot className="w-4 h-4" />
            </button>
            <div className="mt-8 [writing-mode:vertical-rl] text-[10px] font-bold text-slate-400 tracking-wider uppercase">
              Publish Guide AI
            </div>
          </div>
        ) : (
          <div
            className={`${
              mobilePane === "right" ? "flex w-full lg:w-auto" : "hidden lg:flex"
            } h-full min-h-0 shrink-0`}
          >
            <PublishGuideAiPanel
              width={storeState.rightPaneWidth}
              activeAnalysis={activeAnalysis}
              activeVenue={activeVenue}
              activeGuideline={activeGuideline}
              sessions={guidanceSessions}
              activeSessionId={activeGuidanceSessionId}
              messages={guidanceMessages}
              draftPrompt={storeState.aiPromptDraft}
              isAsking={isAskingAi}
              onClearDraftPrompt={() =>
                publishGuideStore.setState({ aiPromptDraft: null })
              }
              onSelectSession={(sid) => setActiveGuidanceSessionId(sid)}
              onNewSession={() => {
                setActiveGuidanceSessionId(null);
                setGuidanceMessages([]);
              }}
              onDeleteSession={(sid) => void handleDeleteGuidanceSession(sid)}
              onAskPrompt={handleAskPrompt}
              onCollapse={() =>
                publishGuideStore.setState({ isRightPaneCollapsed: true })
              }
              onErrorToast={(msg) => showToast(msg, "error")}
            />
          </div>
        )}
      </div>
    </div>
  );
};
