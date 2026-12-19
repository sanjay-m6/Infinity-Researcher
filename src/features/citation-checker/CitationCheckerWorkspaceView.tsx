import React, { useState, useMemo, useRef, useCallback, useEffect } from "react";
import { useApp } from "../../context/AppContext";
import {
  CheckCircle2,
  Upload,
  AlertTriangle,
  AlertOctagon,
  FileText,
  Wand2,
  History,
  X,
  Clock,
} from "lucide-react";
import { CitationAuditReport, ParsedReference } from "./types";
import { performCitationAudit } from "./consistencyEngine";
import {
  saveCitationAuditDb,
  listCitationAuditsDb,
  listScopedRecordIds,
  bindRecordToProject,
  ingestDocumentContent,
  isTauriEnvironment,
  getErrorMessage,
  verifyCitationsLive,
  openExternalSafeUrl,
  type CitationVerifyResult,
  type SavedCitationAuditDb,
} from "../../lib/desktop-api";
import { ManuscriptUploadExtractPanel } from "../ai-tools/components/ManuscriptUploadExtractPanel";
import { resolveManuscriptScopeText } from "../ai-tools/manuscriptPackageUtils";
import { useManuscriptUpload } from "../ai-tools/useManuscriptUpload";
import { CitationSummaryCards } from "./components/CitationSummaryCards";
import { ClaimSupportNotice } from "./components/ClaimSupportNotice";
import { ReferenceInspectorDrawer } from "./components/ReferenceInspectorDrawer";
import { CitationAuditReportModal } from "./components/CitationAuditReportModal";
import { Button } from "../../components/ui/Button";

export const CitationCheckerWorkspaceView: React.FC = () => {
  const {
    papers,
    showToast,
    uploadedManuscript,
    selectedManuscriptScope,
    activeProjectContext,
  } = useApp();
  const activeProjectId = activeProjectContext?.projectId ?? null;
  const {
    openNativeDocumentDialog,
    handleFileInputOrDrop,
    isExtracting,
  } = useManuscriptUpload();

  const [inputText, setInputText] = useState<string>("");
  const [report, setReport] = useState<CitationAuditReport | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeFilter, setActiveFilter] = useState<string>("all");
  const [selectedReference, setSelectedReference] = useState<ParsedReference | null>(
    null
  );
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [fileName, setFileName] = useState<string>("");
  const [isVerifyingLive, setIsVerifyingLive] = useState(false);
  const [liveResults, setLiveResults] = useState<CitationVerifyResult[]>([]);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [auditHistory, setAuditHistory] = useState<SavedCitationAuditDb[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const loadAuditHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const rows = await listCitationAuditsDb(1, 50);
      let filtered = rows || [];
      if (activeProjectId && isTauriEnvironment()) {
        const scopedIds = await listScopedRecordIds("citation_audit", activeProjectId).catch(
          () => [] as string[]
        );
        const allowed = new Set(scopedIds);
        filtered = filtered.filter((r) => allowed.has(r.id));
      }
      setAuditHistory(filtered);
    } catch {
      setAuditHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  }, [activeProjectId]);

  const handleLoadHistoryAudit = (row: SavedCitationAuditDb) => {
    try {
      const summary = JSON.parse(row.summary_json);
      const issues = JSON.parse(row.issues_json);
      const references = JSON.parse(row.references_json);
      setReport({
        id: row.id,
        analyzedAt: row.created_at,
        documentTitle: row.document_title,
        summary,
        issues,
        references,
        inTextCitations: [],
      });
      setFileName(row.file_name);
      setLiveResults([]);
      setIsHistoryOpen(false);
      showToast(`Loaded citation audit "${row.document_title}"`, "info");
    } catch {
      showToast("Failed to parse saved citation audit.", "error");
    }
  };

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleLiveVerifyCitations = async () => {
    if (!report || report.references.length === 0) {
      showToast("Run Citation Audit first to extract references.", "warning");
      return;
    }
    setIsVerifyingLive(true);
    try {
      const payload = report.references.map((r) => ({
        ref_id: r.id,
        key: r.key,
        doi: r.doi,
        title: r.title,
        authors: r.authors,
        year: r.year ?? null,
      }));
      const verified = await verifyCitationsLive(payload);
      setLiveResults(verified);

      const retractedCount = verified.filter((v) => v.is_retracted || v.status === "retracted").length;
      const riskCount = verified.filter(
        (v) => v.status === "not_found_hallucination_risk" || v.status === "mismatched_metadata"
      ).length;
      const unavailableCount = verified.filter(
        (v) => v.status === "rate_limited" || v.status === "unavailable"
      ).length;

      // Merge live verification outcomes into the displayed report references & summary
      setReport((prev) => {
        if (!prev) return prev;
        const byId = new Map(verified.map((v) => [v.ref_id, v]));
        const nextRefs = prev.references.map((r) => {
          const hit = byId.get(r.id);
          if (!hit) return r;
          const isUnavailable =
            hit.status === "rate_limited" || hit.status === "unavailable";
          const isVerified = hit.status === "verified" && !hit.is_retracted;
          const label = hit.is_retracted || hit.status === "retracted"
            ? "Retracted (Crossref/Retraction Watch)"
            : hit.status === "verified"
              ? "Verified Live"
              : hit.status === "mismatched_metadata"
                ? "Metadata Mismatch"
                : hit.status === "not_found_hallucination_risk"
                  ? "Not Found in Registry"
                  : hit.status === "rate_limited"
                    ? "Verification Rate-Limited (Unverified)"
                    : "Verification Unavailable (Offline/Error)";
          return {
            ...r,
            doiStatus: {
              ...r.doiStatus,
              canonicalDoi: hit.canonical_doi ?? r.doiStatus.canonicalDoi,
              resolved: isUnavailable ? null : isVerified ? true : false,
              resolutionSource: hit.source_name,
              resolutionStatusLabel: label,
              verifiedMetadata: hit.resolved_title
                ? {
                    title: hit.resolved_title,
                    authors: hit.resolved_authors,
                    year: hit.resolved_year ?? undefined,
                    venue: hit.resolved_venue ?? undefined,
                    sourceUrl: hit.source_url ?? undefined,
                  }
                : r.doiStatus.verifiedMetadata,
            },
          };
        });
        return {
          ...prev,
          references: nextRefs,
          summary: {
            ...prev.summary,
            verifiedDoiCount: nextRefs.filter((r) => r.doiStatus.resolved === true).length,
          },
        };
      });

      if (retractedCount > 0) {
        showToast(
          `Retraction alert: ${retractedCount} reference(s) flagged as retracted in Crossref/OpenAlex!`,
          "error"
        );
      } else if (riskCount > 0) {
        showToast(
          `Live verification flagged ${riskCount} unverified or mismatched reference(s).`,
          "warning"
        );
      } else if (unavailableCount > 0) {
        showToast(
          `${unavailableCount} reference(s) could not be checked (rate-limited or unavailable — not confirmed invalid).`,
          "warning"
        );
      } else {
        showToast("Live Crossref & OpenAlex verification completed.", "success");
      }
    } catch (err: unknown) {
      const msg = getErrorMessage(err, "Live verification error.");
      showToast(`Live verification error: ${msg}`, "error");
    } finally {
      setIsVerifyingLive(false);
    }
  };

  const runAudit = useCallback(
    (text: string, title = "Manuscript") => {
      if (!text.trim()) {
        setReport(null);
        return;
      }

      setIsProcessing(true);
      setTimeout(async () => {
        const res = performCitationAudit(text, title);
        setReport(res);
        setLiveResults([]);
        setIsProcessing(false);
        showToast("Citation audit completed.", "success");

        if (isTauriEnvironment()) {
          try {
            const meta = await ingestDocumentContent(
              fileName || "manuscript.txt",
              "txt",
              text
            );
            await saveCitationAuditDb({
              id: res.id,
              document_hash: meta.document_hash,
              document_title: res.documentTitle,
              file_name: fileName || "manuscript.txt",
              total_in_text: res.summary.totalInTextCitations,
              total_references: res.summary.totalUniqueReferences,
              matched_citations: res.summary.matchedCitationsCount,
              health_score: res.summary.overallHealthScore,
              summary_json: JSON.stringify(res.summary),
              issues_json: JSON.stringify(res.issues),
              references_json: JSON.stringify(res.references),
              created_at: res.analyzedAt,
            });
            await bindRecordToProject("citation_audit", res.id, activeProjectId);
          } catch (e) {
            console.warn("Could not persist citation audit to DB:", e);
          }
        }
      }, 150);
    },
    [fileName, activeProjectId, showToast]
  );

  const handleManualRun = () => {
    if (!inputText.trim()) {
      showToast(
        "Please enter or import manuscript text before running audit.",
        "warning"
      );
      return;
    }
    runAudit(inputText, fileName || "Manuscript");
  };

  // Handle File Import (PDF, DOC, DOCX, TXT, MD, TEX, BIB, RTF)
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    await handleFileInputOrDrop(file, {
      defaultScope: "full",
      onExtracted: (pkg, resolvedText) => {
        setFileName(pkg.file_name);
        setInputText(resolvedText);
        runAudit(resolvedText, pkg.title || pkg.file_name);
      },
    });
    e.target.value = "";
  };

  useEffect(() => {
    if (!inputText && uploadedManuscript) {
      const resolved = resolveManuscriptScopeText(
        uploadedManuscript,
        selectedManuscriptScope || "full"
      );
      if (resolved.trim()) {
        setFileName(uploadedManuscript.file_name);
        setInputText(resolved);
        runAudit(resolved, uploadedManuscript.title || uploadedManuscript.file_name);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Filter issues based on active category tab
  const filteredIssues = useMemo(() => {
    if (!report) return [];
    if (activeFilter === "all") return report.issues;
    if (activeFilter === "missing") {
      return report.issues.filter((i) => i.category === "missing_reference");
    }
    if (activeFilter === "uncited") {
      return report.issues.filter((i) => i.category === "uncited_reference");
    }
    if (activeFilter === "doi") {
      return report.issues.filter(
        (i) =>
          i.category === "malformed_doi" ||
          i.category === "doi_resolution_failed" ||
          i.category === "metadata_discrepancy"
      );
    }
    if (activeFilter === "duplicates") {
      return report.issues.filter((i) => i.category === "duplicate_reference");
    }
    if (activeFilter === "incomplete") {
      return report.issues.filter(
        (i) =>
          i.category === "incomplete_metadata" || i.category === "mixed_citation_styles"
      );
    }
    return report.issues;
  }, [report, activeFilter]);

  const orphanCount = report
    ? report.issues.filter((i) => i.category === "missing_reference").length
    : 0;
  const uncitedCount = report
    ? report.issues.filter((i) => i.category === "uncited_reference").length
    : 0;
  const doiDiscrepCount = report
    ? report.issues.filter(
        (i) => i.category === "malformed_doi" || i.category === "metadata_discrepancy"
      ).length
    : 0;
  const duplicateCount = report
    ? report.issues.filter((i) => i.category === "duplicate_reference").length
    : 0;

  return (
    <div className="space-y-5 pb-16">
      {/* 1. Header Card */}
      <div className="bg-card rounded-2xl border border-border p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="p-3 rounded-2xl border shrink-0 bg-primary/10 border-primary/25 text-primary">
              <CheckCircle2 className="w-6 h-6" />
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-semibold text-foreground tracking-tight">
                  Citation Checker & Reference Verifier
                </h1>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                    liveResults.length > 0
                      ? "bg-success-muted text-success border-success/25"
                      : "bg-warning-muted text-warning border-warning/25"
                  }`}
                >
                  {liveResults.length > 0
                    ? `Live Checked (${liveResults.length} refs)`
                    : "Syntax Check Only — Live Unverified"}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-foreground max-w-3xl leading-relaxed">
                Automatically cross-checks in-text citations against your bibliography,
                flags orphan markers and uncited references, validates DOI syntax against
                Crossref/IDF standards, and detects bibliographic metadata discrepancies.
              </p>
            </div>
          </div>

          {/* Quick Header Actions */}
          <div className="flex items-center gap-2 shrink-0 self-start md:self-center">
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileUpload}
              accept=".txt,.md,.tex,.bib,.pdf,.doc,.docx,.rtf"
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
                      setInputText(resolvedText);
                      runAudit(resolvedText, pkg.title || pkg.file_name);
                    },
                  });
                } else {
                  fileInputRef.current?.click();
                }
              }}
              className="text-xs h-9 gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{isExtracting ? "Extracting..." : "Import File"}</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setIsHistoryOpen(true);
                void loadAuditHistory();
              }}
              className="text-xs h-9 gap-1.5"
            >
              <History className="w-3.5 h-3.5" />
              <span>History</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsReportModalOpen(true)}
              disabled={!report}
              className="text-xs h-9 gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Audit Report</span>
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={handleLiveVerifyCitations}
              isLoading={isVerifyingLive}
              disabled={!report || report.references.length === 0 || isVerifyingLive}
              className="text-xs h-9 gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-success" />
              <span>Verify Live DOIs &amp; Retractions</span>
            </Button>

            <Button
              variant="primary"
              size="sm"
              onClick={handleManualRun}
              isLoading={isProcessing}
              className="text-xs h-9 bg-primary hover:bg-primary-hover text-primary-foreground font-bold gap-1.5 shadow-sm"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>Run Audit</span>
            </Button>
          </div>
        </div>

        {/* Claim Support Notice Guardrail */}
        <ClaimSupportNotice />
      </div>

      {/* Pre-Flight PDF / DOC / DOCX Upload & Extracted Section Selector */}
      <ManuscriptUploadExtractPanel
        variant="compact"
        defaultScope="full"
        onApplyText={(text, pkg) => {
          setFileName(pkg.file_name);
          setInputText(text);
          runAudit(text, pkg.title || pkg.file_name);
        }}
      />

      {/* 2. KPI Summary Cards */}
      {report && <CitationSummaryCards summary={report.summary} />}

      {/* Live Crossref / Retraction Watch / OpenAlex Verification Results */}
      {liveResults.length > 0 && (
        <div className="bg-card rounded-2xl border border-border p-4 space-y-2.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-foreground">
              Live Crossref, OpenAlex &amp; Retraction Watch Status ({liveResults.length} checked)
            </span>
            <span className="text-[11px] text-muted-foreground">
              Verified {liveResults.filter((r) => r.status === "verified").length} · Retracted{" "}
              {liveResults.filter((r) => r.is_retracted || r.status === "retracted").length} · Mismatched/Not Found{" "}
              {
                liveResults.filter(
                  (r) =>
                    r.status === "mismatched_metadata" ||
                    r.status === "not_found_hallucination_risk"
                ).length
              }{" "}
              · Unavailable/Rate-limited{" "}
              {
                liveResults.filter(
                  (r) => r.status === "rate_limited" || r.status === "unavailable"
                ).length
              }
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
            {liveResults.map((res) => (
              <div
                key={res.ref_id}
                className={`p-3 rounded-xl border text-xs space-y-1 ${
                  res.is_retracted
                    ? "bg-destructive-muted border-destructive/25"
                    : res.status === "verified"
                      ? "bg-success-muted border-success/25"
                      : "bg-warning-muted border-warning/25"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-foreground">
                    [{res.key}] {res.status.replace(/_/g, " ")}
                  </span>
                  <span className="text-[10px] font-semibold text-muted-foreground">
                    {res.source_name}
                  </span>
                </div>
                {res.resolved_title && (
                  <p className="font-medium text-foreground line-clamp-1">
                    {res.resolved_title} {res.resolved_year ? `(${res.resolved_year})` : ""}
                  </p>
                )}
                {res.retraction_notice && (
                  <p className="text-[11px] font-semibold text-destructive">
                    {res.retraction_notice}
                  </p>
                )}
                {res.discrepancies.length > 0 && (
                  <p className="text-[11px] text-warning">
                    {res.discrepancies.join(" ")}
                  </p>
                )}
                {res.source_url && (
                  <button
                    type="button"
                    onClick={() => void openExternalSafeUrl(res.source_url!)}
                    className="text-[10px] text-primary hover:underline inline-block cursor-pointer"
                  >
                    {res.source_url}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. Main Workspace: Split Text Input and Live Findings Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column (5 Cols): Manuscript Editor / Viewer */}
        <div className="lg:col-span-5 flex flex-col bg-card rounded-2xl border border-border shadow-xs overflow-hidden">
          <div className="px-4 py-2.5 bg-background border-b border-border flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-primary shrink-0" />
              <span className="font-bold text-foreground shrink-0">
                Document Text
              </span>
              <span className="text-muted-foreground font-mono text-[11px] truncate">({fileName})</span>
            </div>

            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {/* Load Paper from Library dropdown */}
              {papers.length > 0 && (
                <select
                  onChange={(e) => {
                    const p = papers.find((paper) => paper.id === e.target.value);
                    if (p) {
                      const doiLine = p.doi ? ` doi: ${p.doi}.` : "";
                      const text = `${p.title}\n\nAbstract:\n${p.abstract} [1].\n\nREFERENCES\n[1] ${p.authors.join(", ")}, "${p.title}," in ${p.venue || "Academic Venue"}, ${p.year}.${doiLine}`;
                      setInputText(text);
                      setFileName(`${p.title.slice(0, 20)}.txt`);
                      runAudit(text, p.title);
                      showToast(`Loaded paper "${p.title.slice(0, 35)}..."`, "info");
                    }
                  }}
                  defaultValue=""
                  className="max-w-[180px] min-w-0 truncate text-[10px] px-2 py-0.5 rounded bg-surface-muted text-foreground border border-border"
                >
                  <option value="" disabled>
                    Load Library Paper...
                  </option>
                  {papers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title.slice(0, 35)}...
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => {
                  setInputText("");
                  setReport(null);
                  setFileName("empty.txt");
                }}
                className="text-[11px] font-semibold text-muted-foreground hover:text-destructive cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>

          <textarea
            value={inputText}
            onChange={(e) => {
              setInputText(e.target.value);
            }}
            placeholder="Paste your manuscript containing in-text citations and a REFERENCES or BIBLIOGRAPHY section, or drop a LaTeX/BibTeX/TXT file..."
            rows={18}
            className="w-full flex-1 p-4 bg-transparent text-foreground placeholder:text-muted-foreground text-xs leading-relaxed font-mono resize-y focus:outline-hidden"
          />

          <div className="px-4 py-2 bg-background border-t border-border text-[11px] text-muted-foreground flex items-center justify-between">
            <span>
              Supports IEEE [1], APA (Smith, 2020), and LaTeX \cite&#123;...&#125;
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={handleManualRun}
              className="text-xs h-6 px-2"
            >
              Update Findings
            </Button>
          </div>
        </div>

        {/* Right Column (7 Cols): Filterable Citation Findings & Issue Inspector */}
        <div className="lg:col-span-7 flex flex-col space-y-3">
          {/* Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 bg-surface-muted p-1.5 rounded-xl border border-border text-xs">
            <button
              type="button"
              onClick={() => setActiveFilter("all")}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                activeFilter === "all"
                  ? "bg-muted text-primary shadow-2xs font-bold"
                  : "text-foreground hover:text-foreground"
              }`}
            >
              All Findings ({report?.issues.length || 0})
            </button>

            <button
              type="button"
              onClick={() => setActiveFilter("missing")}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                activeFilter === "missing"
                  ? "bg-muted text-destructive shadow-2xs font-bold"
                  : "text-foreground hover:text-foreground"
              }`}
            >
              Missing References ({orphanCount})
            </button>

            <button
              type="button"
              onClick={() => setActiveFilter("uncited")}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                activeFilter === "uncited"
                  ? "bg-muted text-warning shadow-2xs font-bold"
                  : "text-foreground hover:text-foreground"
              }`}
            >
              Uncited Entries ({uncitedCount})
            </button>

            <button
              type="button"
              onClick={() => setActiveFilter("doi")}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                activeFilter === "doi"
                  ? "bg-muted text-primary shadow-2xs font-bold"
                  : "text-foreground hover:text-foreground"
              }`}
            >
              DOI & Metadata ({doiDiscrepCount})
            </button>

            <button
              type="button"
              onClick={() => setActiveFilter("duplicates")}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                activeFilter === "duplicates"
                  ? "bg-muted text-primary shadow-2xs font-bold"
                  : "text-foreground hover:text-foreground"
              }`}
            >
              Duplicates ({duplicateCount})
            </button>
          </div>

          {/* Issue Cards List */}
          <div className="space-y-3 max-h-[580px] overflow-y-auto pr-1">
            {filteredIssues.length === 0 ? (
              <div className="bg-card rounded-2xl border border-border p-8 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-success mx-auto" />
                <h3 className="text-sm font-bold text-foreground">
                  No Issues in this Category
                </h3>
                <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                  {report
                    ? "All checked items in this category comply with scholarly reference requirements."
                    : "Enter manuscript text to generate citation findings."}
                </p>
              </div>
            ) : (
              filteredIssues.map((issue) => {
                const targetRef = issue.referenceId
                  ? report?.references.find((r) => r.id === issue.referenceId)
                  : null;

                return (
                  <div
                    key={issue.id}
                    className={`bg-card rounded-2xl border p-4 space-y-2.5 shadow-2xs transition-colors ${
                      issue.severity === "critical"
                        ? "border-destructive/25 bg-destructive-muted"
                        : issue.severity === "warning"
                          ? "border-warning/25 bg-warning-muted"
                          : "border-border"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <div
                          className={`p-1.5 rounded-lg shrink-0 mt-0.5 ${
                            issue.severity === "critical"
                              ? "bg-destructive-muted text-destructive"
                              : issue.severity === "warning"
                                ? "bg-warning-muted text-warning"
                                : "bg-info-muted text-info"
                          }`}
                        >
                          {issue.severity === "critical" ? (
                            <AlertOctagon className="w-4 h-4" />
                          ) : (
                            <AlertTriangle className="w-4 h-4" />
                          )}
                        </div>

                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="text-xs font-bold text-foreground">
                              {issue.title}
                            </h3>
                            <span
                              className={`text-[9px] font-bold uppercase px-1.5 py-0.5 rounded ${
                                issue.severity === "critical"
                                  ? "bg-destructive-muted text-destructive"
                                  : issue.severity === "warning"
                                    ? "bg-warning-muted text-warning"
                                    : "bg-surface-muted text-foreground"
                              }`}
                            >
                              {issue.severity}
                            </span>
                          </div>
                          <p className="text-xs text-foreground mt-1 leading-relaxed">
                            {issue.description}
                          </p>
                        </div>
                      </div>

                      {targetRef && (
                        <button
                          type="button"
                          onClick={() => setSelectedReference(targetRef)}
                          className="shrink-0 text-xs font-semibold px-2.5 py-1 rounded-lg bg-surface-muted hover:bg-muted text-foreground transition-colors cursor-pointer"
                        >
                          Inspect Ref
                        </button>
                      )}
                    </div>

                    {/* Metadata comparison card if discrepancy detected */}
                    {issue.comparison && (
                      <div className="p-3 rounded-xl bg-warning-muted border border-warning/25 text-xs space-y-1.5">
                        <span className="font-bold text-warning block text-[11px]">
                          Field Comparison: {issue.comparison.label}
                        </span>
                        <div className="grid grid-cols-2 gap-2 text-[11px]">
                          <div className="p-2 rounded bg-card border border-warning/25">
                            <span className="text-muted-foreground block text-[10px]">
                              Reference Value:
                            </span>
                            <span className="font-semibold text-destructive line-through">
                              {issue.comparison.referenceValue}
                            </span>
                          </div>
                          <div className="p-2 rounded bg-card border border-success/25">
                            <span className="text-muted-foreground block text-[10px]">
                              Verified Registry Record:
                            </span>
                            <span className="font-semibold text-success">
                              {issue.comparison.registryValue}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Context Snippet */}
                    {issue.sourceSnippet && (
                      <div className="p-2.5 rounded-lg bg-background border border-border font-mono text-[11px] text-foreground leading-relaxed whitespace-pre-wrap select-text">
                        {issue.sourceSnippet}
                      </div>
                    )}

                    {/* Suggested Fix Action */}
                    {issue.suggestedFix && (
                      <div className="flex items-center justify-between text-xs pt-1 border-t border-border-subtle">
                        <span className="text-primary font-medium">
                          Suggested Action: {issue.suggestedFix}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* 4. Slide-over Reference Inspector Drawer */}
      <ReferenceInspectorDrawer
        reference={selectedReference}
        onClose={() => setSelectedReference(null)}
        inTextCitations={report?.inTextCitations || []}
      />

      {/* 5. Citation Audit Report Export Modal */}
      <CitationAuditReportModal
        isOpen={isReportModalOpen}
        onClose={() => setIsReportModalOpen(false)}
        report={report}
      />

      {/* 6. Scoped Citation Audit History Drawer */}
      {isHistoryOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Saved citation audit history"
          className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs"
        >
          <div className="w-full max-w-md bg-card border-l border-border h-full flex flex-col shadow-2xl">
            <div className="p-4 border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-primary" />
                <div>
                  <h3 className="text-sm font-bold text-foreground">Audit History</h3>
                  <p className="text-[11px] text-muted-foreground">
                    {activeProjectId
                      ? `Scoped to ${activeProjectContext?.projectTitle}`
                      : "All saved citation audits"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close audit history"
                onClick={() => setIsHistoryOpen(false)}
                className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {loadingHistory ? (
                <p className="text-xs text-muted-foreground text-center py-8">Loading saved audits…</p>
              ) : auditHistory.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-8">
                  No saved citation audits for this scope yet.
                </p>
              ) : (
                auditHistory.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => handleLoadHistoryAudit(row)}
                    className="w-full text-left p-3 rounded-xl border border-border bg-background hover:border-primary/50 transition-colors space-y-1 cursor-pointer"
                  >
                    <div className="text-xs font-bold text-foreground truncate">
                      {row.document_title || row.file_name}
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                      <Clock className="w-3 h-3" />
                      <span>{new Date(row.created_at).toLocaleString()}</span>
                      <span>·</span>
                      <span>{row.total_references} refs</span>
                      <span>·</span>
                      <span>Health {row.health_score}</span>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
