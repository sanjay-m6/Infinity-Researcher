import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useApp } from "../../context/AppContext";
import {
  Loader2,
  Wand2,
  PenTool,
  RefreshCw,
  Undo2,
  Redo2,
  Download,
  Check,
  History,
  Shield,
  FileDown,
  Trash2,
  FileCode2,
  ChevronDown,
} from "lucide-react";
import {
  WritingToolType,
  AnyWritingModeId,
  ToolModeOption,
  WritingProviderConfig,
  RevisionSnapshot,
  ValidationIssue,
} from "./types";
import {
  HUMANIZER_MODES,
  ACADEMIC_WRITING_MODES,
  PARAPHRASING_MODES,
  AiEngineNotConfiguredError,
  executeRewritingTask,
  computeTextStatistics,
  type TargetVenueGuidelineContext,
} from "./writingEngine";
import { validatePreservationAndSemantics } from "./tokenPreservationGuard";
import { SideBySideDiffViewer } from "./components/SideBySideDiffViewer";
import { TokenGuardBanner } from "./components/TokenGuardBanner";
import { RevisionHistoryDrawer } from "./components/RevisionHistoryDrawer";
import { PrivacyConfirmationModal } from "./components/PrivacyConfirmationModal";
import { AttributionNoticeBanner } from "./components/AttributionNoticeBanner";
import { getErrorMessage } from "../../lib/tauri-bridge";
import { TexCompilerPane } from "./components/TexCompilerPane";
import { AiConfigurationRequiredAlert } from "../ai-tools/components/AiConfigurationRequiredAlert";
import { AiToolsModelSelector } from "../ai-tools/components/AiToolsModelSelector";
import { ManuscriptUploadExtractPanel } from "../ai-tools/components/ManuscriptUploadExtractPanel";
import { resolveManuscriptScopeText } from "../ai-tools/manuscriptPackageUtils";
import {
  isAiProviderConfiguredAndReady,
  useAiToolReadiness,
} from "../ai-tools/useAiToolReadiness";
import { getModelsForProviderRole } from "../paper-orchestra/modelCatalog";
import {
  publishGuideGetVenueDetails,
  publishGuideSearchVenues,
  type VenueRecord,
} from "../../lib/desktop-api/publishGuide";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { Button } from "../../components/ui/Button";
import { saveWritingRevisionDb, listWritingRevisionsDb } from "../../lib/desktop-api";

interface AcademicWritingWorkspaceViewProps {
  toolId: WritingToolType;
}

export const AcademicWritingWorkspaceView: React.FC<
  AcademicWritingWorkspaceViewProps
> = ({ toolId }) => {
  const {
    papers,
    showToast,
    uploadedManuscript,
    selectedManuscriptScope,
    activeProjectContext,
  } = useApp();
  const readiness = useAiToolReadiness();

  // Mode List based on toolId
  const modeOptions: ToolModeOption[] = useMemo(() => {
    switch (toolId) {
      case "ai_humanizer":
        return HUMANIZER_MODES;
      case "academic_writing_assistant":
        return ACADEMIC_WRITING_MODES;
      case "paraphrasing_tool":
        return PARAPHRASING_MODES;
    }
  }, [toolId]);

  // Selected Mode
  const [selectedModeId, setSelectedModeId] = useState<AnyWritingModeId>(
    modeOptions[0].id
  );

  // Selected Provider & Model from AI Hub Configurator
  const [selectedProviderId, setSelectedProviderId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem("ai_tools_provider_config_v1");
      if (saved) {
        const parsed = JSON.parse(saved) as { providerId?: string };
        if (parsed.providerId) return parsed.providerId;
      }
    } catch {
      // Ignore parse failures
    }
    return "in_app_local";
  });
  const [selectedModelId, setSelectedModelId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem("ai_tools_provider_config_v1");
      if (saved) {
        const parsed = JSON.parse(saved) as { modelId?: string };
        if (parsed.modelId) return parsed.modelId;
      }
    } catch {
      // Ignore parse failures
    }
    return "qwen2.5-7b-instruct-q4_k_m.gguf";
  });

  // Publish Guide Target Venue Rules
  const [venues, setVenues] = useState<VenueRecord[]>([]);
  const [selectedVenueId, setSelectedVenueId] = useState<string>("");
  const [targetVenueContext, setTargetVenueContext] =
    useState<TargetVenueGuidelineContext | null>(null);

  useEffect(() => {
    publishGuideSearchVenues({ limit: 30 })
      .then((list) => setVenues(list || []))
      .catch(() => setVenues([]));
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        "ai_tools_provider_config_v1",
        JSON.stringify({
          providerId: selectedProviderId,
          modelId: selectedModelId,
        })
      );
    } catch {
      // Ignore quota errors
    }
  }, [selectedProviderId, selectedModelId]);

  // Auto-select a ready provider when readiness finishes loading if the current one isn't ready
  useEffect(() => {
    if (readiness.isLoading || readiness.readyProviders.length === 0) return;
    const current = readiness.providers.find((p) => p.id === selectedProviderId);
    const currentReady = current
      ? isAiProviderConfiguredAndReady(
        current,
        readiness.engineStatus,
        readiness.installedModels
      )
      : false;
    if (!currentReady) {
      const preferred = readiness.readyProviders[0];
      const nextModel =
        getModelsForProviderRole(preferred, "writer")[0] || preferred.default_model;
      setSelectedProviderId(preferred.id);
      setSelectedModelId(nextModel);
    }
  }, [
    readiness.engineStatus,
    readiness.installedModels,
    readiness.isLoading,
    readiness.providers,
    readiness.readyProviders,
    selectedProviderId,
  ]);

  const activeProvider = useMemo(
    () =>
      readiness.providers.find((p) => p.id === selectedProviderId) ||
      readiness.providers[0],
    [readiness.providers, selectedProviderId]
  );

  const [pendingRemoteProvider, setPendingRemoteProvider] =
    useState<WritingProviderConfig | null>(null);
  const [approvedCloudProviderIds, setApprovedCloudProviderIds] = useState<
    Record<string, boolean>
  >({});
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState(false);
  const [showTexCompiler, setShowTexCompiler] = useState(false);

  // Working Text State
  const [originalText, setOriginalText] = useState<string>("");
  const [revisedText, setRevisedText] = useState<string>("");

  // History Stack for Undo/Redo
  const [historyStack, setHistoryStack] = useState<{ orig: string; rev: string }[]>([
    { orig: "", rev: "" },
  ]);
  const [historyPointer, setHistoryPointer] = useState<number>(0);

  // Revision Snapshots — scoped by activeProjectContext when inside a project
  const activeProjectId = activeProjectContext?.projectId ?? null;
  const [snapshots, setSnapshots] = useState<RevisionSnapshot[]>([]);
  const [isHistoryDrawerOpen, setIsHistoryDrawerOpen] = useState(false);
  const sessionId = useMemo(
    () => (activeProjectId ? `proj_${activeProjectId}_${toolId}` : `session_${toolId}`),
    [activeProjectId, toolId]
  );
  const manualHistoryTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load prior revisions from SQLite
  useEffect(() => {
    listWritingRevisionsDb(sessionId)
      .then((revs) => {
        if (revs && revs.length > 0) {
          const loaded: RevisionSnapshot[] = revs.map((r) => ({
            id: r.id,
            timestamp: new Date(r.created_at).getTime(),
            modeId: r.action_type as AnyWritingModeId,
            modeName: r.action_type.replace(/_/g, " "),
            toolType: toolId,
            originalText: r.original_text,
            revisedText: r.revised_text,
            wordCountDiff: 0,
            charCountDiff: 0,
            validationSummary: {
              passed: r.preserved_numbers_ok && r.preserved_citations_ok,
              criticalCount: 0,
              warningCount: 0,
              score: 100,
            },
            providerName: "Persisted History",
          }));
          setSnapshots(loaded);
        }
      })
      .catch((err) => console.warn("Failed to list writing revisions:", err));
  }, [sessionId, toolId]);

  // Processing state
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStage, setProcessingStage] = useState<string>("");

  // Confirmation Dialogs
  const [isReplaceConfirmOpen, setIsReplaceConfirmOpen] = useState(false);
  const [hasCopied, setHasCopied] = useState(false);

  // Reset or preload from shared uploaded manuscript when toolId changes
  useEffect(() => {
    const preloaded = uploadedManuscript
      ? resolveManuscriptScopeText(
        uploadedManuscript,
        toolId === "paraphrasing_tool"
          ? "abstract"
          : selectedManuscriptScope || "body"
      )
      : "";
    setOriginalText(preloaded);
    setRevisedText("");
    setSelectedModeId(modeOptions[0].id);
    setHistoryStack([{ orig: preloaded, rev: "" }]);
    setHistoryPointer(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toolId, modeOptions]);

  // Push state to undo/redo stack
  const pushHistory = useCallback(
    (orig: string, rev: string) => {
      setHistoryStack((prev) => {
        const upToCurrent = prev.slice(0, historyPointer + 1);
        return [...upToCurrent, { orig, rev }];
      });
      setHistoryPointer((prev) => prev + 1);
    },
    [historyPointer]
  );

  // Handle Undo
  const handleUndo = () => {
    if (historyPointer > 0) {
      const nextPtr = historyPointer - 1;
      setHistoryPointer(nextPtr);
      setOriginalText(historyStack[nextPtr].orig);
      setRevisedText(historyStack[nextPtr].rev);
    }
  };

  // Handle Redo
  const handleRedo = () => {
    if (historyPointer < historyStack.length - 1) {
      const nextPtr = historyPointer + 1;
      setHistoryPointer(nextPtr);
      setOriginalText(historyStack[nextPtr].orig);
      setRevisedText(historyStack[nextPtr].rev);
    }
  };

  // Safe Undo / Redo keyboard shortcuts (Ctrl/Cmd+Z, Ctrl/Cmd+Y, Ctrl/Cmd+Shift+Z)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (!target || target.tagName !== "TEXTAREA") return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        if (historyPointer > 0) {
          e.preventDefault();
          const nextPtr = historyPointer - 1;
          setHistoryPointer(nextPtr);
          setOriginalText(historyStack[nextPtr].orig);
          setRevisedText(historyStack[nextPtr].rev);
        }
      } else if (k === "y" || (k === "z" && e.shiftKey)) {
        if (historyPointer < historyStack.length - 1) {
          e.preventDefault();
          const nextPtr = historyPointer + 1;
          setHistoryPointer(nextPtr);
          setOriginalText(historyStack[nextPtr].orig);
          setRevisedText(historyStack[nextPtr].rev);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [historyPointer, historyStack]);

  // Handle Original text edits (debounced undo history snapshot)
  const handleOriginalChange = (val: string) => {
    setOriginalText(val);
    if (manualHistoryTimerRef.current) clearTimeout(manualHistoryTimerRef.current);
    manualHistoryTimerRef.current = setTimeout(() => {
      pushHistory(val, revisedText);
    }, 450);
  };

  // Handle Revised text edits (debounced undo history snapshot)
  const handleRevisedChange = (val: string) => {
    setRevisedText(val);
    if (manualHistoryTimerRef.current) clearTimeout(manualHistoryTimerRef.current);
    manualHistoryTimerRef.current = setTimeout(() => {
      pushHistory(originalText, val);
    }, 450);
  };

  // Run Semantic & Token Preservation Guard
  const validationResult = useMemo(() => {
    if (!originalText.trim() || !revisedText.trim()) return null;
    return validatePreservationAndSemantics(originalText, revisedText);
  }, [originalText, revisedText]);

  // Handle Provider Change with Privacy Check
  const handleModelSelectionChange = (
    nextProviderId: string,
    nextModelId: string
  ) => {
    const prov = readiness.providers.find((p) => p.id === nextProviderId);
    if (prov && !prov.is_local && !approvedCloudProviderIds[prov.id]) {
      setPendingRemoteProvider({
        id: prov.id,
        name: prov.display_name,
        description: `Cloud endpoint (${prov.endpoint_url})`,
        isLocal: false,
        requiresDataWarning: true,
        model: nextModelId,
      });
      setSelectedModelId(nextModelId);
      setIsPrivacyModalOpen(true);
      return;
    }
    setSelectedProviderId(nextProviderId);
    setSelectedModelId(nextModelId);
  };

  const handleVenueChange = async (venueId: string) => {
    setSelectedVenueId(venueId);
    if (!venueId) {
      setTargetVenueContext(null);
      return;
    }
    const venueObj = venues.find((v) => v.id === venueId);
    try {
      const details = await publishGuideGetVenueDetails(venueId);
      const rules = details?.current_guideline?.parsed_rules;
      const ruleBits: string[] = [];
      if (rules?.abstract_word_limit) {
        ruleBits.push(`Abstract <= ${rules.abstract_word_limit} words`);
      }
      if (rules?.word_limit) {
        ruleBits.push(`Manuscript <= ${rules.word_limit} words`);
      }
      if (rules?.ai_policy_summary) {
        ruleBits.push(`AI Policy: ${rules.ai_policy_summary}`);
      }
      if (rules?.formatting_notes && rules.formatting_notes.length > 0) {
        ruleBits.push(rules.formatting_notes.slice(0, 3).join("; "));
      }
      setTargetVenueContext({
        venueTitle: details?.venue.name || venueObj?.name || venueId,
        citationStyle: rules?.citation_style ?? null,
        guidelineSummary: ruleBits.length > 0 ? ruleBits.join(" | ") : null,
      });
    } catch {
      setTargetVenueContext(
        venueObj ? { venueTitle: venueObj.name } : null
      );
    }
  };

  // Execute Rewriter
  const handleRunRewriter = async () => {
    if (!readiness.hasAnyAiEngine) {
      showToast(
        "No API key configured and no Local LLM installed or running. Configure an API key or install/start a Local LLM first.",
        "error"
      );
      return;
    }

    if (!originalText.trim()) {
      showToast("Please enter or load draft text before rewriting.", "warning");
      return;
    }

    const currentReady = activeProvider
      ? isAiProviderConfiguredAndReady(
        activeProvider,
        readiness.engineStatus,
        readiness.installedModels
      )
      : false;

    const effectiveProvider = currentReady
      ? activeProvider
      : readiness.readyProviders[0] || activeProvider;

    const isEffectiveReady = effectiveProvider
      ? isAiProviderConfiguredAndReady(
        effectiveProvider,
        readiness.engineStatus,
        readiness.installedModels
      )
      : false;

    const effectiveModelId =
      effectiveProvider?.id === selectedProviderId && selectedModelId
        ? selectedModelId
        : getModelsForProviderRole(effectiveProvider, "writer")[0] ||
        effectiveProvider?.default_model ||
        "";

    setIsProcessing(true);
    setProcessingStage("Initializing Workspace Engine...");

    try {
      const output = await executeRewritingTask({
        text: originalText,
        toolType: toolId,
        modeId: selectedModeId,
        providerId: effectiveProvider?.id || selectedProviderId,
        providerName: effectiveProvider?.display_name || selectedProviderId,
        modelId: effectiveModelId,
        isLocal: effectiveProvider?.is_local ?? true,
        isEngineReady: isEffectiveReady,
        targetVenue: targetVenueContext,
        onProgress: (stage) => setProcessingStage(stage),
      });

      setRevisedText(output);
      pushHistory(originalText, output);

      // Validate and create revision snapshot
      const val = validatePreservationAndSemantics(originalText, output);
      const modeObj = modeOptions.find((m) => m.id === selectedModeId) || modeOptions[0];
      const origStats = computeTextStatistics(originalText);
      const revStats = computeTextStatistics(output);

      const snapshot: RevisionSnapshot = {
        id: `snap_${Date.now()}`,
        timestamp: Date.now(),
        modeId: selectedModeId,
        modeName: modeObj.label,
        toolType: toolId,
        originalText,
        revisedText: output,
        wordCountDiff: revStats.wordCount - origStats.wordCount,
        charCountDiff: revStats.charCount - origStats.charCount,
        validationSummary: {
          passed: val.passed,
          criticalCount: val.criticalIssuesCount,
          warningCount: val.warningIssuesCount,
          score: val.score,
        },
        providerName: activeProvider?.display_name || selectedProviderId,
      };

      setSnapshots((prev) => [snapshot, ...prev]);
      showToast(`Revision generated using "${modeObj.label}"`, "success");

      // Persist revision to SQLite
      saveWritingRevisionDb({
        id: snapshot.id,
        session_id: sessionId,
        revision_number: snapshots.length + 1,
        action_type: modeObj.id,
        original_text: originalText,
        revised_text: output,
        diff_summary: `Delta words: ${snapshot.wordCountDiff}, score: ${val.score}`,
        preserved_numbers_ok: !val.issues.some((i) => i.token?.type === "number"),
        preserved_citations_ok: !val.issues.some((i) => i.token?.type === "citation"),
        preserved_equations_ok: !val.issues.some((i) => i.token?.type === "equation"),
        preserved_dois_ok: !val.issues.some((i) => i.token?.type === "doi"),
        is_accepted: false,
        created_at: new Date(snapshot.timestamp).toISOString(),
      }).catch((e) => console.warn("Failed to persist revision to SQLite:", e));
    } catch (err: unknown) {
      if (err instanceof AiEngineNotConfiguredError) {
        showToast(err.message, "error");
      } else {
        const msg = getErrorMessage(err, "Rewriting error.");
        showToast(`Rewriting error: ${msg}`, "error");
      }
    } finally {
      setIsProcessing(false);
      setProcessingStage("");
    }
  };

  // Copy revised to clipboard
  const handleCopyRevised = () => {
    if (!revisedText) return;
    navigator.clipboard.writeText(revisedText);
    setHasCopied(true);
    showToast("Revised text copied to clipboard", "success");
    setTimeout(() => setHasCopied(false), 2000);
  };

  // Replace Original with Revised (Guarded by ConfirmDialog)
  const handleConfirmReplace = () => {
    if (!revisedText) return;
    const newOrig = revisedText;
    setOriginalText(newOrig);
    setRevisedText("");
    pushHistory(newOrig, "");
    showToast("Original text updated with accepted revision.", "info");

    saveWritingRevisionDb({
      id: `accept_${Date.now()}`,
      session_id: sessionId,
      revision_number: snapshots.length + 1,
      action_type: "accept_revision",
      original_text: originalText,
      revised_text: newOrig,
      diff_summary: "Accepted revision into draft",
      preserved_numbers_ok: true,
      preserved_citations_ok: true,
      preserved_equations_ok: true,
      preserved_dois_ok: true,
      is_accepted: true,
      created_at: new Date().toISOString(),
    }).catch((e) => console.warn("Failed to persist revision acceptance:", e));
  };

  // Discard Revised
  const handleDiscardRevision = () => {
    setRevisedText("");
    pushHistory(originalText, "");
    showToast("Revision discarded.", "info");
  };

  // Restore previous snapshot
  const handleRestoreSnapshot = (snap: RevisionSnapshot) => {
    setOriginalText(snap.originalText);
    setRevisedText(snap.revisedText);
    pushHistory(snap.originalText, snap.revisedText);
    showToast(`Restored snapshot from ${snap.modeName}`, "info");
  };

  // Export functions
  const handleExportText = (format: "md" | "txt" | "report") => {
    let content = "";
    let mimeType = "text/plain";
    let extension: string = format;

    if (format === "txt") {
      content = revisedText || originalText;
    } else if (format === "md") {
      content = `# Academic Manuscript (${toolId})\n\n${revisedText || originalText}`;
    } else if (format === "report") {
      extension = "json";
      mimeType = "application/json";
      content = JSON.stringify(
        {
          tool: toolId,
          timestamp: new Date().toISOString(),
          mode: selectedModeId,
          provider: activeProvider?.display_name || selectedProviderId,
          model: selectedModelId,
          targetVenue: targetVenueContext?.venueTitle || null,
          validation: validationResult,
          original: originalText,
          revised: revisedText,
        },
        null,
        2
      );
    }

    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `manuscript-${toolId}-${Date.now()}.${extension}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast(`Exported document as .${extension}`, "success");
  };

  // Apply quick fix suggested by TokenGuard
  const handleApplyFix = (issue: ValidationIssue) => {
    if (issue.token && !revisedText.includes(issue.token.raw)) {
      setRevisedText((prev) => `${prev.trim()} ${issue.token!.raw}`);
      showToast(`Restored ${issue.token.type} "${issue.token.value}"`, "info");
    } else if (issue.id === "drift_correlation_causation") {
      setRevisedText((prev) =>
        prev
          .replace(/\bcauses\b/gi, "is associated with")
          .replace(/\bcaused by\b/gi, "correlated with")
          .replace(/\bcausation\b/gi, "correlation")
      );
      showToast("Replaced causative phrasing with correlational phrasing.", "info");
    } else if (issue.id === "drift_significance_inverted") {
      setRevisedText((prev) =>
        prev.replace(/\bstatistically significant\b/gi, "not statistically significant")
      );
      showToast("Restored negative qualifier to statistical significance.", "info");
    }
  };

  // Tool Header Content
  const toolHeader = useMemo(() => {
    switch (toolId) {
      case "ai_humanizer":
        return {
          title: "AI Humanizer & Scholarly Flow",
          subtitle:
            "Restructure monotonous machine cadence and repetitive sentence structures into authentic peer-reviewed scholarly syntax.",
          icon: Wand2,
          iconColor: "text-primary",
          iconBg:
            "bg-primary/10 border-primary/25",
          disclaimer:
            "Ethical Guardrail: This workspace improves natural rhythm, clarity, and scholarly syntax. It is NOT designed, guaranteed, or intended to bypass AI detectors or plagiarism detection systems.",
        };
      case "academic_writing_assistant":
        return {
          title: "Academic Writing Assistant",
          subtitle:
            "Section-by-section scholarly manuscript polishing, argument structuring, and peer-review preparation.",
          icon: PenTool,
          iconColor: "text-info",
          iconBg: "bg-info-muted border-info/25",
          disclaimer:
            "Manuscript Integrity: Users must provide source material and verify disciplinary accuracy of all generated statements.",
        };
      case "paraphrasing_tool":
        return {
          title: "Academic Paraphrasing & Restatement",
          subtitle:
            "Synthesize and rephrase literature concepts with strict preservation of citations, mathematical formulas, and scientific certainty.",
          icon: RefreshCw,
          iconColor: "text-success",
          iconBg:
            "bg-success-muted border-success/25",
          disclaimer:
            "Attribution Standard: Paraphrasing alters syntax and structure but requires formal attribution of the original author's intellectual ideas under academic integrity rules.",
        };
    }
  }, [toolId]);

  return (
    <div className="space-y-5 pb-16">
      {/* 1. Tool Master Header */}
      <div className="bg-card rounded-2xl border border-border p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div
              className={`p-3 rounded-2xl border shrink-0 ${toolHeader.iconBg} ${toolHeader.iconColor}`}
            >
              <toolHeader.icon className="w-6 h-6" />
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-semibold text-foreground tracking-tight">
                  {toolHeader.title}
                </h1>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-surface-muted text-foreground border border-border">
                  {modeOptions.length} Modes
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-warning/15 text-warning border border-warning/30">
                  Beta
                </span>
              </div>
              <p className="text-xs sm:text-sm text-foreground max-w-3xl leading-relaxed">
                {toolHeader.subtitle}
              </p>
            </div>
          </div>

          {/* Quick Header Actions */}
          <div className="flex items-center gap-2 shrink-0 self-start md:self-center">
            {/* Undo / Redo */}
            <div className="flex items-center bg-surface-muted rounded-xl p-0.5 border border-border">
              <button
                type="button"
                onClick={handleUndo}
                disabled={historyPointer === 0}
                title="Undo (Ctrl+Z)"
                className="p-1.5 rounded-lg text-foreground hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={historyPointer >= historyStack.length - 1}
                title="Redo (Ctrl+Y)"
                className="p-1.5 rounded-lg text-foreground hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>

            {/* Revision History Toggle */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsHistoryDrawerOpen(true)}
              className="text-xs h-9 gap-1.5"
            >
              <History className="w-3.5 h-3.5" />
              <span>History</span>
              {snapshots.length > 0 && (
                <span className="ml-0.5 px-1.5 py-0.5 rounded-full bg-primary/10 text-primary font-bold text-[10px]">
                  {snapshots.length}
                </span>
              )}
            </Button>

            {/* Export Dropdown */}
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleExportText("md")}
                title="Export as Markdown"
                className="text-xs h-9 gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export .md</span>
              </Button>
              <Button
                variant={showTexCompiler ? "primary" : "outline"}
                size="sm"
                onClick={() => setShowTexCompiler((prev) => !prev)}
                title="Built-in Fast TeX / LaTeX Compiler"
                className="text-xs h-9 gap-1.5"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                <span>LaTeX / PDF</span>
              </Button>
            </div>
          </div>
        </div>

        {/* Ethical Warning Banner */}
        <div className="p-3 rounded-xl bg-background border border-border flex items-start gap-2 text-xs text-foreground">
          <Shield className="w-4 h-4 shrink-0 text-primary mt-0.5" />
          <p className="leading-snug">{toolHeader.disclaimer}</p>
        </div>

        {/* Paraphrasing Specific Attribution Notice */}
        {toolId === "paraphrasing_tool" && (
          <AttributionNoticeBanner originalText={originalText} />
        )}
      </div>

      {/* Mandatory Configuration Alert when no API Key or Local LLM is ready */}
      <AiConfigurationRequiredAlert
        readiness={readiness}
        contextLabel={toolHeader.title}
      />

      {/* Pre-Flight PDF / DOC / DOCX Upload & Extracted Section Selector */}
      <ManuscriptUploadExtractPanel
        variant="compact"
        defaultScope={toolId === "paraphrasing_tool" ? "abstract" : "body"}
        readiness={readiness}
        selectedProviderId={selectedProviderId}
        selectedModelId={selectedModelId}
        onApplyText={(text) => {
          setOriginalText(text);
          setRevisedText("");
          pushHistory(text, "");
        }}
      />

      {/* 2. Controls & Mode Selection Bar */}
      {showTexCompiler ? (
        <TexCompilerPane
          initialDraftText={revisedText || originalText}
          onShowToast={showToast}
        />
      ) : (
        <>
          <div className="bg-card rounded-2xl border border-border p-4 sm:p-5 shadow-xs space-y-4">
            <div className="space-y-4 min-w-0">
              {/* Mode Selector */}
              <div className="min-w-0 space-y-2">
                <span className="text-[11px] font-bold text-muted-foreground block">
                  Rewriting Mode ({modeOptions.length} available)
                </span>
                <div className="flex flex-wrap gap-1.5 min-w-0">
                  {modeOptions.map((mode) => {
                    const isSelected = selectedModeId === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setSelectedModeId(mode.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${isSelected
                          ? "bg-primary text-primary-foreground shadow-xs"
                          : "bg-surface-muted text-foreground hover:bg-muted border border-border"
                          }`}
                      >
                        <span>{mode.label}</span>
                        {mode.badge && (
                          <span
                            className={`text-[9px] px-1.5 py-0.5 rounded-full uppercase font-bold ${isSelected
                              ? "bg-white/20 text-white"
                              : "bg-primary/10 text-primary"
                              }`}
                          >
                            {mode.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* AI Provider & Execution Controls */}
              <div
                className={`pt-4 border-t border-border-subtle grid grid-cols-1 items-end gap-3 min-w-0 ${venues.length > 0
                    ? "md:grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)_auto]"
                    : "md:grid-cols-[minmax(0,1fr)_auto]"
                  }`}
              >
                <div
                  className={
                    venues.length > 0 ? "min-w-0 md:col-span-2 lg:col-span-1" : "min-w-0"
                  }
                >
                  <AiToolsModelSelector
                    readiness={readiness}
                    providerId={selectedProviderId}
                    modelId={selectedModelId}
                    disabled={isProcessing}
                    onChange={handleModelSelectionChange}
                    label="Execution Engine"
                  />
                </div>

                {venues.length > 0 && (
                  <div className="min-w-0 space-y-1.5">
                    <span className="text-[11px] font-bold text-muted-foreground block">
                      Target Venue Rules
                    </span>
                    <div className="relative min-w-0">
                      <select
                        aria-label="Target Venue Rules"
                        value={selectedVenueId}
                        disabled={isProcessing}
                        onChange={(e) => void handleVenueChange(e.target.value)}
                        className="w-full min-w-0 h-9 appearance-none truncate text-xs font-medium pl-3 pr-8 rounded-xl bg-surface-muted text-foreground border border-border focus:outline-hidden focus:ring-2 focus:ring-primary/40 cursor-pointer disabled:opacity-50"
                      >
                        <option value="">General Academic Style</option>
                        {venues.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </select>
                      <ChevronDown
                        aria-hidden="true"
                        className="pointer-events-none w-3.5 h-3.5 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2"
                      />
                    </div>
                  </div>
                )}

                {/* Run Button */}
                <div className="shrink-0">
                  <Button
                    variant="primary"
                    size="md"
                    onClick={handleRunRewriter}
                    isLoading={isProcessing}
                    disabled={isProcessing || !originalText.trim() || !readiness.hasAnyAiEngine}
                    title={
                      !readiness.hasAnyAiEngine
                        ? "Configure an API key or install/start a Local LLM first"
                        : "Run AI Rewriter"
                    }
                    className="w-full md:w-auto bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold px-4 h-9 shadow-sm whitespace-nowrap"
                  >
                    <Wand2 className="w-4 h-4 mr-1.5" />
                    <span>Run Rewriter</span>
                  </Button>
                </div>
              </div>
            </div>

            {/* Selected Mode Description Bar */}
            <div className="pt-3 border-t border-border-subtle flex flex-wrap items-center justify-between gap-3 text-xs">
              <p className="text-muted-foreground">
                <strong>Active Strategy:</strong>{" "}
                {modeOptions.find((m) => m.id === selectedModeId)?.description}
              </p>

              <div className="flex items-center gap-2">
                {/* Load from Library dropdown */}
                {papers.length > 0 && (
                  <select
                    onChange={(e) => {
                      const p = papers.find((paper) => paper.id === e.target.value);
                      if (p) {
                        const text = `${p.title}\n\nAbstract:\n${p.abstract}`;
                        setOriginalText(text);
                        pushHistory(text, revisedText);
                        showToast(`Loaded "${p.title.slice(0, 40)}..."`, "info");
                      }
                    }}
                    defaultValue=""
                    className="text-[11px] px-2 py-1 rounded-lg bg-surface-muted text-foreground border border-border"
                  >
                    <option value="" disabled>
                      Load Paper from Library...
                    </option>
                    {papers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title.slice(0, 45)}...
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setOriginalText("");
                    setRevisedText("");
                    pushHistory("", "");
                  }}
                  className="text-[11px] font-semibold text-muted-foreground hover:text-destructive cursor-pointer"
                >
                  Clear Workspace
                </button>
              </div>
            </div>

            {/* Progress Stage Status */}
            {isProcessing && (
              <div className="p-3 rounded-xl bg-primary/10 border border-primary/25 text-xs text-primary flex items-center gap-2.5">
                <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" strokeWidth={1.5} />
                <span className="font-medium">
                  {processingStage || "Transforming manuscript..."}
                </span>
              </div>
            )}
          </div>

          {/* 3. Token Preservation Guard & Semantic Fidelity Banner */}
          {validationResult && (
            <TokenGuardBanner validation={validationResult} onApplyFix={handleApplyFix} />
          )}

          {/* 4. Side-By-Side Comparison, Diff & Granular Paragraph Inspection */}
          <SideBySideDiffViewer
            originalText={originalText}
            revisedText={revisedText}
            onOriginalChange={handleOriginalChange}
            onRevisedChange={handleRevisedChange}
            isProcessing={isProcessing}
            onCopyRevised={handleCopyRevised}
            hasCopied={hasCopied}
          />

          {/* 5. Revision Actions Bottom Bar */}
          {revisedText && (
            <div className="bg-card rounded-2xl border border-border p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">
                  Revision Ready
                </span>
                <span>·</span>
                <span>
                  Original text remains safe and unmodified until you explicitly confirm
                  replacement.
                </span>
              </div>

              <div className="flex items-center gap-2.5">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleDiscardRevision}
                  className="text-xs text-destructive border-destructive/25 hover:bg-destructive-muted"
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1" />
                  <span>Discard Revision</span>
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleExportText("report")}
                  className="text-xs"
                >
                  <FileDown className="w-3.5 h-3.5 mr-1" />
                  <span>Validation Report (.json)</span>
                </Button>

                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setIsReplaceConfirmOpen(true)}
                  className="text-xs bg-success text-success-foreground font-bold"
                >
                  <Check className="w-3.5 h-3.5 mr-1" />
                  <span>Accept & Replace Original</span>
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      {/* 6. Revision History Drawer */}
      <RevisionHistoryDrawer
        isOpen={isHistoryDrawerOpen}
        onClose={() => setIsHistoryDrawerOpen(false)}
        snapshots={snapshots}
        onRestore={handleRestoreSnapshot}
        onClear={() => {
          setSnapshots([]);
          showToast("Revision history cleared", "info");
        }}
      />

      {/* 7. Privacy Confirmation Modal for Remote Cloud Providers */}
      <PrivacyConfirmationModal
        isOpen={isPrivacyModalOpen}
        onClose={() => setIsPrivacyModalOpen(false)}
        onConfirm={() => {
          if (pendingRemoteProvider) {
            setApprovedCloudProviderIds((prev) => ({
              ...prev,
              [pendingRemoteProvider.id]: true,
            }));
            setSelectedProviderId(pendingRemoteProvider.id);
            setSelectedModelId(pendingRemoteProvider.model);
            showToast(`Connected to ${pendingRemoteProvider.name}`, "info");
          }
        }}
        provider={pendingRemoteProvider}
      />

      {/* 8. Confirmation Dialog: Replace Original Text */}
      <ConfirmDialog
        isOpen={isReplaceConfirmOpen}
        onClose={() => setIsReplaceConfirmOpen(false)}
        onConfirm={handleConfirmReplace}
        title="Confirm Overwriting Original Text"
        message="Are you sure you want to replace your original draft with the revised text? This action can be undone via the Undo button or restored from Revision History."
        confirmLabel="Replace Original"
        cancelLabel="Keep Both"
        isDestructive={false}
      />
    </div>
  );
};
