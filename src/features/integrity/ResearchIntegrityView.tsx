import React, { useState, useEffect, useRef, useCallback } from "react";
import { useApp } from "../../context/AppContext";
import {
  ShieldCheck,
  Upload,
  Download,
  History,
  Play,
  FileText,
  Info,
  ChevronDown,
  ChevronUp,
  Save,
  Globe,
} from "lucide-react";
import {
  UnifiedIntegrityReport,
  IntegrityDimension,
  IntegrityFinding,
} from "./types";
import { generateIntegrityReport } from "./integrityEngine";
import { performCitationAudit } from "../citation-checker/consistencyEngine";
import { AiConfigurationRequiredAlert } from "../ai-tools/components/AiConfigurationRequiredAlert";
import { useAiToolReadiness } from "../ai-tools/useAiToolReadiness";
import {
  saveReportToStorage,
  updateFindingReviewStatus,
  loadSavedReportsFromStorage,
} from "./reportStore";
import {
  ingestDocumentContent,
  saveIntegrityReportDb,
  bindRecordToProject,
  listScopedRecordIds,
  updateIntegrityFindingReviewDb,
  listSavedIntegrityReportsDb,
  verifyCitationsLive,
  scanManuscriptSimilarity,
  analyzeAiTextSignals,
  isTauriEnvironment,
} from "../../lib/desktop-api";
import { ManuscriptUploadExtractPanel } from "../ai-tools/components/ManuscriptUploadExtractPanel";
import { resolveManuscriptScopeText } from "../ai-tools/manuscriptPackageUtils";
import { useManuscriptUpload } from "../ai-tools/useManuscriptUpload";
import { DimensionCards } from "./components/DimensionCards";
import { FindingsTable } from "./components/FindingsTable";
import { ExportReportModal } from "./components/ExportReportModal";
import { PreviousReportsDrawer } from "./components/PreviousReportsDrawer";
import { Button } from "../../components/ui/Button";

export const ResearchIntegrityView: React.FC = () => {
  const { showToast, uploadedManuscript, selectedManuscriptScope, activeProjectContext } =
    useApp();
  const activeProjectId = activeProjectContext?.projectId ?? null;
  const readiness = useAiToolReadiness();
  const {
    openNativeDocumentDialog,
    handleFileInputOrDrop,
    isExtracting,
  } = useManuscriptUpload();

  const [rawText, setRawText] = useState<string>("");
  const [docTitle, setDocTitle] = useState<string>("");
  const [fileName, setFileName] = useState<string>("");
  const [report, setReport] = useState<UnifiedIntegrityReport | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [isRunningLiveChecks, setIsRunningLiveChecks] = useState<boolean>(false);
  const [selectedDimension, setSelectedDimension] = useState<IntegrityDimension | "all">(
    "all"
  );
  const [isEditorExpanded, setIsEditorExpanded] = useState<boolean>(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);
  const [isHistoryDrawerOpen, setIsHistoryDrawerOpen] = useState<boolean>(false);
  const [savedCount, setSavedCount] = useState<number>(0);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const refreshSavedCount = useCallback(async () => {
    try {
      if (isTauriEnvironment()) {
        const dbReports = await listSavedIntegrityReportsDb();
        if (activeProjectId) {
          const scopedIds = await listScopedRecordIds("integrity_report", activeProjectId).catch(
            () => [] as string[]
          );
          const allowed = new Set(scopedIds);
          setSavedCount(dbReports.filter((r) => allowed.has(r.id)).length);
        } else {
          setSavedCount(dbReports.length);
        }
      } else {
        const saved = loadSavedReportsFromStorage();
        setSavedCount(saved.length);
      }
    } catch {
      setSavedCount(0);
    }
  }, [activeProjectId]);

  // Initialize with saved counts on mount
  useEffect(() => {
    refreshSavedCount();
  }, [refreshSavedCount]);

  const runAudit = (
    textToAnalyze: string,
    title = docTitle,
    file = fileName,
    saveToDb = true
  ) => {
    if (!textToAnalyze.trim()) {
      showToast("Please provide manuscript text to run an integrity audit.", "warning");
      return;
    }

    setIsProcessing(true);
    setTimeout(async () => {
      try {
        const newReport = generateIntegrityReport(textToAnalyze, title, file);
        setReport(newReport);

        // Ingest and compute cryptographic document hash
        const meta = await ingestDocumentContent(file, "txt", textToAnalyze);

        if (saveToDb) {
          saveReportToStorage(newReport);

          // Save to SQLite backend database
          if (isTauriEnvironment()) {
            await saveIntegrityReportDb({
              id: newReport.id,
              document_hash: meta.document_hash,
              file_name: newReport.fileName,
              title: newReport.title,
              word_count: newReport.wordCount,
              dimensions_json: JSON.stringify(newReport.dimensions),
              ethical_disclaimer: newReport.ethicalDisclaimer,
              findings_count: newReport.findings.length,
              unreviewed_count: newReport.findings.filter((f) => !f.isReviewed).length,
              created_at: newReport.analyzedAt,
              updated_at: newReport.analyzedAt,
              findings: newReport.findings.map((f) => ({
                id: f.id,
                report_id: newReport.id,
                dimension: f.dimension,
                title: f.title,
                description: f.description,
                status: f.status,
                severity: f.severity,
                confidence: f.confidence,
                evidence: f.evidence,
                location: f.location,
                suggested_action: f.suggestedAction,
                is_reviewed: f.isReviewed,
                reviewed_at: f.reviewedAt,
                reviewer_notes: f.reviewerNotes,
                created_at: newReport.analyzedAt,
              })),
            });
            await bindRecordToProject(
              "integrity_report",
              newReport.id,
              activeProjectContext?.projectId ?? null
            );
          }

          refreshSavedCount();
          showToast("Integrity audit completed and saved to database.", "success");
        }
      } catch (err) {
        console.error("Audit error:", err);
        showToast("Error generating integrity report.", "error");
      } finally {
        setIsProcessing(false);
      }
    }, 150);
  };

  const handleManualRun = () => {
    runAudit(rawText, docTitle, fileName, true);
  };

  const handleRunLiveDeepChecks = async () => {
    if (!rawText.trim()) {
      showToast("Please provide manuscript text before running live verification.", "warning");
      return;
    }
    if (!isTauriEnvironment()) {
      showToast(
        "Live OpenAlex, Crossref, Retraction Watch, and Model AI checks require the desktop runtime.",
        "warning"
      );
      return;
    }

    setIsRunningLiveChecks(true);
    try {
      const baseReport =
        report ??
        generateIntegrityReport(
          rawText,
          docTitle || "Academic Manuscript",
          fileName || "document.txt"
        );
      const nextDimensions = { ...baseReport.dimensions };
      const keptFindings = baseReport.findings.filter(
        (f) => !f.id.startsWith("live_")
      );
      const liveFindings: IntegrityFinding[] = [];
      let liveCounter = 0;
      const addLiveFinding = (
        f: Omit<IntegrityFinding, "id" | "isReviewed">
      ) => {
        liveCounter += 1;
        liveFindings.push({
          ...f,
          id: `live_find_${liveCounter}`,
          isReviewed: false,
        });
      };

      // 1. Live Similarity Scan (Local SQLite + OpenAlex + Semantic Scholar)
      try {
        const simReport = await scanManuscriptSimilarity(rawText, true, 2);
        simReport.matches.forEach((m) => {
          addLiveFinding({
            dimension: "similarity",
            title: `${m.source_scope === "local_library" ? "Library" : m.source_scope === "openalex" ? "OpenAlex" : "Semantic Scholar"} Similarity (${Math.round(m.similarity_pct)}%)`,
            description: `${m.match_kind === "verbatim" ? "Verbatim overlap" : "Paraphrase semantic similarity"} detected against "${m.title}"${m.doi ? ` (DOI: ${m.doi})` : ""}.`,
            status: m.similarity_pct >= 25 ? "concern" : "verified",
            severity: m.similarity_pct >= 25 ? "warning" : "info",
            confidence: `${Math.round(m.similarity_pct)}% similarity`,
            evidence: m.matched_excerpt || m.manuscript_excerpt,
            location: m.url || (m.doi ? `https://doi.org/${m.doi}` : m.title),
            suggestedAction:
              m.similarity_pct >= 25
                ? "Verify proper quotation or paraphrase attribution for this matched source."
                : "Low overlap — confirm expected methodological citations are present.",
          });
        });
        nextDimensions.similarity = {
          ...nextDimensions.similarity,
          status:
            simReport.overall_max_similarity_pct >= 25 ? "attention_needed" : "pass",
          statusLabel: `Live Scan: ${Math.round(simReport.overall_max_similarity_pct)}% Max`,
          findingsCount: simReport.matches.length,
          unreviewedCount: simReport.matches.length,
          metrics: {
            ...nextDimensions.similarity.metrics,
            "Max External/Local Similarity": `${Math.round(simReport.overall_max_similarity_pct)}%`,
            "Records Checked":
              simReport.local_documents_checked + simReport.external_records_checked,
          },
          summaryText: `Scanned ${simReport.local_documents_checked} local & ${simReport.external_records_checked} external records (${simReport.corpus_sources_checked.join(", ")}).`,
        };
      } catch (err) {
        console.warn("Live similarity check failed:", err);
      }

      // 2. Live Citation & Retraction Audit (Crossref + Retraction Watch + OpenAlex)
      try {
        const parsedCitations = performCitationAudit(rawText);
        if (parsedCitations.references.length > 0) {
          const liveRefs = await verifyCitationsLive(
            parsedCitations.references.slice(0, 15).map((r) => ({
              ref_id: r.id,
              key: r.key,
              doi: r.doi,
              title: r.title,
              authors: r.authors,
              year: r.year,
            }))
          );
          let retractedCount = 0;
          let issueCount = 0;
          let verifiedCount = 0;
          liveRefs.forEach((lr) => {
            if (lr.is_retracted || lr.status === "retracted") {
              retractedCount += 1;
              issueCount += 1;
              addLiveFinding({
                dimension: "references",
                title: `Retracted Reference Cited [${lr.key}]`,
                description:
                  lr.retraction_notice ||
                  `Crossref/Retraction Watch flagged "${lr.resolved_title || lr.canonical_doi || lr.key}" as retracted.`,
                status: "concern",
                severity: "critical",
                confidence: lr.source_name,
                evidence: lr.canonical_doi || lr.resolved_title || lr.key,
                location: `Bibliography [${lr.key}]`,
                suggestedAction:
                  "Remove or replace this retracted reference before manuscript submission.",
              });
            } else if (
              lr.status === "mismatched_metadata" ||
              lr.status === "not_found_hallucination_risk"
            ) {
              issueCount += 1;
              addLiveFinding({
                dimension: "references",
                title:
                  lr.status === "mismatched_metadata"
                    ? `Reference Metadata Mismatch [${lr.key}]`
                    : `Unresolved Reference / Hallucination Risk [${lr.key}]`,
                description:
                  lr.discrepancies.join("; ") ||
                  "Citation metadata did not verify against Crossref/OpenAlex.",
                status: "concern",
                severity: "warning",
                confidence: lr.source_name,
                evidence: lr.canonical_doi || lr.resolved_title || lr.key,
                location: `Bibliography [${lr.key}]`,
                suggestedAction:
                  "Cross-check DOI, authors, title, and publication year against publisher records.",
              });
            } else if (lr.status === "verified") {
              verifiedCount += 1;
            }
          });
          nextDimensions.references = {
            ...nextDimensions.references,
            status:
              retractedCount > 0
                ? "concerns_found"
                : issueCount > 0
                  ? "attention_needed"
                  : "pass",
            statusLabel:
              retractedCount > 0
                ? `${retractedCount} Retracted Reference(s)`
                : `${verifiedCount}/${liveRefs.length} Verified Live`,
            findingsCount: issueCount,
            unreviewedCount: issueCount,
            metrics: {
              ...nextDimensions.references.metrics,
              "Live Verified": verifiedCount,
              Retracted: retractedCount,
              Discrepancies: issueCount - retractedCount,
            },
            summaryText: `Checked ${liveRefs.length} reference(s) via Crossref, Retraction Watch & OpenAlex: ${verifiedCount} verified, ${retractedCount} retracted.`,
          };
        }
      } catch (err) {
        console.warn("Live citation verification failed:", err);
      }

      // 3. Model-Backed AI Writing Signal Analysis
      if (readiness.hasAnyAiEngine) {
        try {
          const aiSignals = await analyzeAiTextSignals(rawText);
          const pct = Math.round(aiSignals.overall_signal_score * 100);
          (aiSignals.flagged_sentences || []).forEach((fs) => {
            addLiveFinding({
              dimension: "ai_signals",
              title: "Elevated Model-Flagged Machine Writing Signal",
              description: fs.reason,
              status: "concern",
              severity: "info",
              confidence: `${pct}% (${aiSignals.model_id || "Model"})`,
              evidence: fs.excerpt,
              location: "Body Text",
              suggestedAction:
                "Review sentence phrasing and confirm transparent AI-usage disclosure if assisted.",
            });
          });
          nextDimensions.ai_signals = {
            ...nextDimensions.ai_signals,
            status: pct >= 65 ? "attention_needed" : "pass",
            statusLabel: `${pct}% Model Signal (${aiSignals.classification.replace(/_/g, " ")})`,
            findingsCount: (aiSignals.flagged_sentences || []).length,
            unreviewedCount: (aiSignals.flagged_sentences || []).length,
            metrics: {
              ...nextDimensions.ai_signals.metrics,
              "Model Signal Score": `${pct}%`,
              Burstiness: aiSignals.burstiness,
            },
            summaryText:
              aiSignals.diagnostic_summary || aiSignals.uncertainty_caveat,
          };
        } catch (err) {
          console.warn("Model-backed AI signal analysis failed:", err);
        }
      } else {
        nextDimensions.ai_signals = {
          ...nextDimensions.ai_signals,
          status: "attention_needed",
          statusLabel: "AI Engine Required",
          summaryText:
            "Configure an API key or install a Local LLM to run model-backed AI writing signal checks.",
        };
      }

      const mergedReport: UnifiedIntegrityReport = {
        ...baseReport,
        dimensions: nextDimensions,
        findings: [...liveFindings, ...keptFindings],
      };
      setReport(mergedReport);
      saveReportToStorage(mergedReport);
      if (isTauriEnvironment()) {
        try {
          const meta = await ingestDocumentContent(
            fileName || "document.txt",
            "txt",
            rawText
          );
          await saveIntegrityReportDb({
            id: mergedReport.id,
            document_hash: meta.document_hash,
            file_name: mergedReport.fileName,
            title: mergedReport.title,
            word_count: mergedReport.wordCount,
            dimensions_json: JSON.stringify(mergedReport.dimensions),
            ethical_disclaimer: mergedReport.ethicalDisclaimer,
            findings_count: mergedReport.findings.length,
            unreviewed_count: mergedReport.findings.filter((f) => !f.isReviewed).length,
            created_at: mergedReport.analyzedAt,
            updated_at: new Date().toISOString(),
            findings: mergedReport.findings.map((f) => ({
              id: f.id,
              report_id: mergedReport.id,
              dimension: f.dimension,
              title: f.title,
              description: f.description,
              status: f.status,
              severity: f.severity,
              confidence: f.confidence,
              evidence: f.evidence,
              location: f.location,
              suggested_action: f.suggestedAction,
              is_reviewed: f.isReviewed,
              reviewed_at: f.reviewedAt,
              reviewer_notes: f.reviewerNotes,
              created_at: mergedReport.analyzedAt,
            })),
          });
          await bindRecordToProject("integrity_report", mergedReport.id, activeProjectId);
          void refreshSavedCount();
        } catch (err) {
          console.warn("Could not persist deep integrity report to SQLite:", err);
        }
      }
      showToast("Live API & Model verification completed.", "success");
    } finally {
      setIsRunningLiveChecks(false);
    }
  };

  // Handle File Import (PDF, DOC, DOCX, TXT, MD, TEX, BIB, RTF)
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    await handleFileInputOrDrop(file, {
      defaultScope: "full",
      onExtracted: (pkg, resolvedText) => {
        setFileName(pkg.file_name);
        const derivedTitle =
          pkg.title || pkg.file_name.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
        setDocTitle(derivedTitle);
        setRawText(resolvedText);
        runAudit(resolvedText, derivedTitle, pkg.file_name, true);
        setIsEditorExpanded(false);
      },
    });
    e.target.value = "";
  };

  useEffect(() => {
    if (!rawText && uploadedManuscript) {
      const resolved = resolveManuscriptScopeText(
        uploadedManuscript,
        selectedManuscriptScope || "full"
      );
      if (resolved.trim()) {
        setFileName(uploadedManuscript.file_name);
        const derived =
          uploadedManuscript.title ||
          uploadedManuscript.file_name.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
        setDocTitle(derived);
        setRawText(resolved);
        runAudit(resolved, derived, uploadedManuscript.file_name, true);
        setIsEditorExpanded(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleToggleReviewed = async (
    findingId: string,
    isReviewed: boolean,
    notes?: string
  ) => {
    if (!report) return;

    // Update in backend SQLite database if in desktop environment
    if (isTauriEnvironment()) {
      try {
        await updateIntegrityFindingReviewDb(findingId, isReviewed, notes);
      } catch (e) {
        console.warn("Failed to persist finding review to DB:", e);
      }
    }

    // Update in local store
    const updatedReport = updateFindingReviewStatus(
      report.id,
      findingId,
      isReviewed,
      notes
    );

    if (updatedReport) {
      setReport(updatedReport);
      refreshSavedCount();
      showToast(
        isReviewed ? "Finding marked as reviewed." : "Finding marked as unreviewed.",
        "info"
      );
    } else {
      // In-memory update if not saved
      setReport((prev) => {
        if (!prev) return null;
        const newFindings = prev.findings.map((f) => {
          if (f.id === findingId) {
            return {
              ...f,
              isReviewed,
              status: isReviewed
                ? ("reviewed" as const)
                : f.status === "reviewed"
                  ? ("concern" as const)
                  : f.status,
              reviewedAt: isReviewed ? new Date().toISOString() : null,
              reviewerNotes: notes !== undefined ? notes : f.reviewerNotes,
            };
          }
          return f;
        });
        return {
          ...prev,
          findings: newFindings,
        };
      });
    }
  };

  const handleSaveCurrentReport = () => {
    if (!report) return;
    saveReportToStorage(report);
    refreshSavedCount();
    showToast("Audit report saved to local storage.", "success");
  };

  return (
    <div className="flex-1 overflow-y-auto bg-background p-4 md:p-6 lg:p-8 space-y-6">
      {/* Top Header & Actions */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-primary rounded-xl text-white shadow-xs">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold text-foreground tracking-tight">
                Research Integrity Auditor
              </h1>
              <p className="text-xs text-muted-foreground">
                Multi-dimensional academic manuscript audit: similarity, AI signals,
                citations, metadata, and structural rigor.
              </p>
            </div>
          </div>
        </div>

        {/* Global Toolbar Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {/* File Upload */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.tex,.bib,.pdf,.doc,.docx,.rtf"
            onChange={handleFileUpload}
            className="hidden"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={isExtracting}
            onClick={() => {
              if (isTauriEnvironment()) {
                void openNativeDocumentDialog({
                  defaultScope: "full",
                  onExtracted: (pkg, resolvedText) => {
                    setFileName(pkg.file_name);
                    const derivedTitle =
                      pkg.title ||
                      pkg.file_name.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
                    setDocTitle(derivedTitle);
                    setRawText(resolvedText);
                    runAudit(resolvedText, derivedTitle, pkg.file_name, true);
                    setIsEditorExpanded(false);
                  },
                });
              } else {
                fileInputRef.current?.click();
              }
            }}
            title="Import PDF, DOC, DOCX, TeX, Markdown, or text manuscript"
          >
            <Upload className="w-3.5 h-3.5" />
            {isExtracting ? "Extracting..." : "Upload File"}
          </Button>

          {/* Saved Audits Drawer */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsHistoryDrawerOpen(true)}
            title="View previous integrity audits"
          >
            <History className="w-3.5 h-3.5" />
            History ({savedCount})
          </Button>

          {/* Export Report */}
          {report && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsExportModalOpen(true)}
              title="Export HTML or JSON report"
            >
              <Download className="w-3.5 h-3.5" />
              Export Audit
            </Button>
          )}

          {/* Save Report */}
          {report && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleSaveCurrentReport}
              title="Save report to local storage"
            >
              <Save className="w-3.5 h-3.5" />
              Save
            </Button>
          )}

          {/* Run Live API & Model Deep Verification */}
          <Button
            variant="outline"
            size="sm"
            isLoading={isRunningLiveChecks}
            disabled={!rawText.trim() || isProcessing}
            onClick={handleRunLiveDeepChecks}
            title="Verify citations via Crossref/Retraction Watch, scan OpenAlex/Semantic Scholar similarity, and run model AI checks"
          >
            <Globe className="w-3.5 h-3.5" />
            Live API &amp; AI Scan
          </Button>

          {/* Run Audit */}
          <Button
            variant="primary"
            size="sm"
            isLoading={isProcessing}
            onClick={handleManualRun}
            title="Re-run comprehensive integrity analysis"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Run Audit
          </Button>
        </div>
      </div>

      {/* Ethical Guardrails & Advisory Disclaimer Banner */}
      <div className="bg-info-muted border border-info/25 rounded-xl p-4 flex items-start gap-3 text-xs text-info">
        <Info className="w-4 h-4 text-info mt-0.5 shrink-0" />
        <div className="space-y-1">
          <p className="font-semibold text-info">
            Transparent Multi-Dimensional Integrity Protocol
          </p>
          <p className="text-info/90 leading-relaxed">
            {report?.ethicalDisclaimer ||
              "Automated checks provide traceable diagnostics across independent statistical, structural, and bibliographic dimensions. The system never generates an unexplained aggregate score and never claims to prove dishonesty or misconduct. Primary evidence must be inspected by authors and peer reviewers."}
          </p>
        </div>
      </div>

      {/* Mandatory Configuration Alert when no API Key or Local LLM is ready */}
      <AiConfigurationRequiredAlert
        readiness={readiness}
        contextLabel="model-backed AI detection & live policy checks"
        compact
      />

      {/* Pre-Flight PDF / DOC / DOCX Upload & Extracted Section Selector */}
      <ManuscriptUploadExtractPanel
        variant="compact"
        defaultScope="full"
        readiness={readiness}
        onApplyText={(text, pkg) => {
          setFileName(pkg.file_name);
          const derived =
            pkg.title || pkg.file_name.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
          setDocTitle(derived);
          setRawText(text);
          runAudit(text, derived, pkg.file_name, true);
          setIsEditorExpanded(false);
        }}
      />

      {/* Manuscript Input & Metadata Bar */}
      <div className="bg-card rounded-xl border border-border shadow-xs overflow-hidden">
        <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle">
          <div className="flex items-center gap-3">
            <FileText className="w-4 h-4 text-primary" />
            <div>
              <span className="text-xs font-bold text-foreground mr-2">
                Document:
              </span>
              <span className="text-xs text-foreground font-medium">
                {fileName} (
                {report ? `${report.wordCount.toLocaleString()} words` : "Unprocessed"})
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsEditorExpanded(!isEditorExpanded)}
              className="text-xs"
            >
              {isEditorExpanded ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  Collapse Source Text
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  Edit Source Text
                </>
              )}
            </Button>
          </div>
        </div>

        {isEditorExpanded && (
          <div className="p-4 space-y-3 bg-background/50">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-muted-foreground mb-1">
                  Manuscript Title
                </label>
                <input
                  type="text"
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  placeholder="e.g. Study on Distributed Deep Learning"
                  className="w-full text-xs px-3 py-1.5 rounded-lg border border-border bg-surface-muted text-foreground focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-muted-foreground mb-1">
                  File Name
                </label>
                <input
                  type="text"
                  value={fileName}
                  onChange={(e) => setFileName(e.target.value)}
                  placeholder="document.txt"
                  className="w-full text-xs px-3 py-1.5 rounded-lg border border-border bg-surface-muted text-foreground focus:outline-none focus:ring-1 focus:ring-primary/40"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-muted-foreground mb-1">
                Manuscript Full Text & References
              </label>
              <textarea
                rows={8}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="Paste complete manuscript text including abstract, sections, and bibliography..."
                className="w-full text-xs p-3 rounded-lg border border-border bg-surface-muted text-foreground font-mono leading-relaxed focus:outline-none focus:ring-1 focus:ring-primary/40"
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setIsEditorExpanded(false)}
              >
                Close Editor
              </Button>
              <Button
                variant="primary"
                size="sm"
                isLoading={isProcessing}
                onClick={handleManualRun}
              >
                Apply & Audit
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Main Audit Content */}
      {report && (
        <div className="space-y-6">
          {/* Dimension Summary Cards */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-bold text-muted-foreground">
                Audited Dimensions (7 Independent Dimensions)
              </h3>
              {selectedDimension !== "all" && (
                <button
                  type="button"
                  onClick={() => setSelectedDimension("all")}
                  className="text-xs text-primary hover:underline font-semibold"
                >
                  Show All Dimensions
                </button>
              )}
            </div>
            <DimensionCards
              dimensions={report.dimensions}
              selectedDimension={selectedDimension}
              onSelectDimension={setSelectedDimension}
            />
          </div>

          {/* Traceable Findings Table */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-bold text-muted-foreground">
                Traceable Findings & Evidence ({report.findings.length} total)
              </h3>
            </div>
            <FindingsTable
              findings={report.findings}
              selectedDimension={selectedDimension}
              onSelectDimension={setSelectedDimension}
              onToggleReviewed={handleToggleReviewed}
            />
          </div>
        </div>
      )}

      {/* Export Report Modal */}
      {report && (
        <ExportReportModal
          report={report}
          isOpen={isExportModalOpen}
          onClose={() => setIsExportModalOpen(false)}
          onToast={showToast}
        />
      )}

      {/* Previous Reports History Drawer */}
      <PreviousReportsDrawer
        isOpen={isHistoryDrawerOpen}
        onClose={() => setIsHistoryDrawerOpen(false)}
        activeProjectId={activeProjectId}
        onSelectReport={(r) => {
          setReport(r);
          setRawText("");
          setDocTitle(r.title);
          setFileName(r.fileName);
        }}
        onToast={showToast}
      />
    </div>
  );
};
