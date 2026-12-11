import React, { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileSpreadsheet,
  FileText,
  Layers,
  Loader2,
  Sparkles,
  Upload,
  X,
  ScanText,
} from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { useApp } from "../../../context/AppContext";
import type { ExtractedManuscriptPackage } from "../../../lib/desktop-api";
import { isTauriEnvironment } from "../../../lib/tauri-bridge";
import {
  resolveManuscriptScopeText,
  type ManuscriptScopeKey,
} from "../manuscriptPackageUtils";
import type { AiToolReadinessState } from "../useAiToolReadiness";
import { useManuscriptUpload } from "../useManuscriptUpload";

interface ManuscriptUploadExtractPanelProps {
  variant: "hub" | "compact";
  defaultScope?: ManuscriptScopeKey;
  onApplyText?: (
    text: string,
    pkg: ExtractedManuscriptPackage,
    scope: ManuscriptScopeKey
  ) => void;
  readiness?: AiToolReadinessState;
  selectedProviderId?: string;
  selectedModelId?: string;
  acceptedExtensions?: string;
  actionLabel?: string;
}

export const ManuscriptUploadExtractPanel: React.FC<
  ManuscriptUploadExtractPanelProps
> = ({
  variant,
  defaultScope = "full",
  onApplyText,
  readiness,
  selectedProviderId,
  selectedModelId,
  acceptedExtensions = ".pdf,.doc,.docx,.txt,.md,.tex,.bib,.rtf",
  actionLabel = "Upload PDF / DOC / DOCX",
}) => {
  const { papers, setActiveSection } = useApp();
  const {
    uploadedManuscript,
    selectedManuscriptScope,
    setSelectedManuscriptScope,
    isExtracting,
    isExtractingConcepts,
    extractionError,
    openNativeDocumentDialog,
    handleFileInputOrDrop,
    importFromLibraryPaper,
    reextractWithOcr,
    runAiConceptExtraction,
    clearUploadedManuscript,
  } = useManuscriptUpload();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [activeTab, setActiveTab] = useState<"concepts" | "sections" | "full_text">(
    "concepts"
  );
  const [showCompactConcepts, setShowCompactConcepts] = useState(false);
  const [copiedFull, setCopiedFull] = useState(false);

  const scopeOptions = useMemo(() => {
    if (!uploadedManuscript) return [];
    const base: Array<{ value: ManuscriptScopeKey; label: string }> = [
      {
        value: "full",
        label: `Full Document (${uploadedManuscript.metrics.word_count.toLocaleString()}w)`,
      },
      {
        value: "body",
        label: "Body Only (Excl. References)",
      },
    ];
    if (uploadedManuscript.abstract_text) {
      base.push({ value: "abstract", label: "Abstract Only" });
    }
    if (
      uploadedManuscript.references_text ||
      uploadedManuscript.references.length > 0
    ) {
      base.push({ value: "references", label: "References Section" });
    }
    uploadedManuscript.sections.forEach((sec) => {
      base.push({
        value: sec.id,
        label: `Section: ${sec.heading} (${sec.word_count}w)`,
      });
    });
    return base;
  }, [uploadedManuscript]);

  const uploadOptions = useMemo(
    () => ({
      defaultScope,
      extractConceptsWithAi: false,
      providerId: selectedProviderId ?? null,
      modelId: selectedModelId ?? null,
      onExtracted: onApplyText
        ? (pkg: ExtractedManuscriptPackage, resolvedText: string, scope: ManuscriptScopeKey) =>
            onApplyText(resolvedText, pkg, scope)
        : undefined,
    }),
    [defaultScope, selectedProviderId, selectedModelId, onApplyText]
  );

  const triggerUploadClick = () => {
    if (isTauriEnvironment()) {
      void openNativeDocumentDialog(uploadOptions);
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleNativeInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleFileInputOrDrop(file, uploadOptions);
    }
    e.target.value = "";
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFileInputOrDrop(file, uploadOptions);
    }
  };

  const handleScopeChange = (nextScope: ManuscriptScopeKey) => {
    setSelectedManuscriptScope(nextScope);
    if (uploadedManuscript && onApplyText) {
      onApplyText(
        resolveManuscriptScopeText(uploadedManuscript, nextScope),
        uploadedManuscript,
        nextScope
      );
    }
  };

  const handleLibrarySelect = (paperId: string) => {
    const found = papers.find((p) => p.id === paperId);
    if (found) {
      void importFromLibraryPaper(found, uploadOptions);
    }
  };

  const handleCopyFullText = () => {
    if (!uploadedManuscript?.full_text) return;
    navigator.clipboard.writeText(uploadedManuscript.full_text);
    setCopiedFull(true);
    setTimeout(() => setCopiedFull(false), 1800);
  };

  const handleExtractConcepts = () => {
    void runAiConceptExtraction(selectedProviderId ?? null, selectedModelId ?? null);
  };

  const hasAiConcepts = Boolean(
    uploadedManuscript &&
      (uploadedManuscript.concepts.research_domain ||
        uploadedManuscript.concepts.objectives.length > 0 ||
        uploadedManuscript.concepts.methodology_summary ||
        uploadedManuscript.concepts.contributions.length > 0 ||
        uploadedManuscript.concepts.findings_summary)
  );

  const hiddenInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept={acceptedExtensions}
      onChange={handleNativeInputChange}
      aria-label="Upload manuscript file"
      className="hidden"
    />
  );

  if (variant === "compact") {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 space-y-2.5 shadow-2xs">
        {hiddenInput}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isExtracting}
              onClick={triggerUploadClick}
              className="h-8 text-xs gap-1.5"
            >
              {isExtracting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{isExtracting ? "Extracting..." : actionLabel}</span>
            </Button>

            {papers.length > 0 && (
              <select
                aria-label="Import Paper from Library"
                defaultValue=""
                disabled={isExtracting}
                onChange={(e) => {
                  if (e.target.value) {
                    handleLibrarySelect(e.target.value);
                    e.target.value = "";
                  }
                }}
                className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 max-w-[210px]"
              >
                <option value="">Import from Library...</option>
                {papers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title.length > 38 ? `${p.title.slice(0, 38)}...` : p.title}
                  </option>
                ))}
              </select>
            )}
          </div>

          {uploadedManuscript ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-900 dark:text-indigo-200">
                <FileText className="w-3.5 h-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                <span className="font-semibold truncate max-w-[180px]">
                  {uploadedManuscript.file_name}
                </span>
                <span className="text-[10px] opacity-75">
                  ({uploadedManuscript.metrics.word_count.toLocaleString()}w ·{" "}
                  {uploadedManuscript.sections.length} sec)
                </span>
              </div>

              {onApplyText && (
                <select
                  aria-label="Extracted Content Scope"
                  value={selectedManuscriptScope}
                  onChange={(e) => handleScopeChange(e.target.value)}
                  className="h-8 px-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 max-w-[230px]"
                >
                  {scopeOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}

              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowCompactConcepts((prev) => !prev)}
                className="h-8 text-xs gap-1"
              >
                <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                <span>Concepts</span>
                {showCompactConcepts ? (
                  <ChevronUp className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )}
              </Button>

              <button
                type="button"
                onClick={clearUploadedManuscript}
                title="Clear uploaded manuscript"
                aria-label="Clear uploaded manuscript"
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Upload a `.pdf`, `.doc`, `.docx`, or `.tex` manuscript first to extract text,
              sections &amp; concepts.
            </span>
          )}
        </div>

        {extractionError && (
          <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{extractionError}</span>
          </div>
        )}

        {uploadedManuscript?.requires_ocr && (
          <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>
                Scanned/image-only PDF detected — negligible embedded text found (OCR
                required).
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isExtracting}
              onClick={() => void reextractWithOcr?.(uploadOptions)}
              className="h-6 px-2 text-[11px] shrink-0"
            >
              <ScanText className="w-3 h-3 mr-1" />
              {isExtracting ? "Running OCR..." : "Run Hybrid OCR Now"}
            </Button>
          </div>
        )}

        {uploadedManuscript && showCompactConcepts && (
          <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <p className="font-bold text-slate-800 dark:text-slate-100">
                  {uploadedManuscript.title || uploadedManuscript.file_name}
                </p>
                {uploadedManuscript.keywords.length > 0 && (
                  <p className="text-[11px] text-slate-500">
                    Keywords: {uploadedManuscript.keywords.join(" · ")}
                  </p>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  isExtractingConcepts ||
                  (readiness ? !readiness.hasAnyAiEngine : false) ||
                  uploadedManuscript.requires_ocr
                }
                onClick={handleExtractConcepts}
                className="h-7 text-xs gap-1.5"
              >
                <Sparkles className="w-3 h-3" />
                <span>
                  {isExtractingConcepts
                    ? "Extracting Concepts..."
                    : hasAiConcepts
                      ? "Refresh AI Concepts"
                      : "Extract Concepts with AI"}
                </span>
              </Button>
            </div>

            {hasAiConcepts ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {uploadedManuscript.concepts.research_domain && (
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/70">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">
                      Research Domain
                    </span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {uploadedManuscript.concepts.research_domain}
                    </span>
                  </div>
                )}
                {uploadedManuscript.concepts.methodology_summary && (
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/70">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block">
                      Methodology
                    </span>
                    <span className="text-slate-700 dark:text-slate-300">
                      {uploadedManuscript.concepts.methodology_summary}
                    </span>
                  </div>
                )}
                {uploadedManuscript.concepts.contributions.length > 0 && (
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/70 md:col-span-2">
                    <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                      Key Contributions
                    </span>
                    <ul className="list-disc pl-4 space-y-0.5 text-slate-700 dark:text-slate-300">
                      {uploadedManuscript.concepts.contributions.map((c, idx) => (
                        <li key={idx}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                {readiness && !readiness.hasAnyAiEngine
                  ? "Configure an API key or install a Local LLM above to synthesize AI concepts (Title, Abstract, Sections, and References are already extracted)."
                  : "Click 'Extract Concepts with AI' to summarize domain, objectives, methodology, contributions, and findings."}
              </p>
            )}
          </div>
        )}
      </div>
    );
  }

  // Hub Pre-Flight Upload & Extraction Studio
  return (
    <section
      aria-label="Pre-Flight Manuscript Upload and Content Extractor"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`rounded-2xl border transition-colors bg-white dark:bg-slate-900 p-5 space-y-4 shadow-xs ${
        isDragging
          ? "border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/30"
          : "border-slate-200 dark:border-slate-800"
      }`}
    >
      {hiddenInput}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 shrink-0">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                Step 1: Upload Research Paper (PDF / DOC / DOCX) &amp; Extract Content
              </h2>
              <Badge variant="outline" size="sm">
                Pre-Flight Extractor
              </Badge>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Upload your manuscript once to extract full text, sections, citations,
              declarations, and concepts — ready to load into any AI Tool below.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={isExtracting}
            onClick={triggerUploadClick}
            className="text-xs gap-1.5"
          >
            {isExtracting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            <span>{isExtracting ? "Extracting Manuscript..." : actionLabel}</span>
          </Button>

          {papers.length > 0 && (
            <select
              aria-label="Load paper from Library"
              defaultValue=""
              disabled={isExtracting}
              onChange={(e) => {
                if (e.target.value) {
                  handleLibrarySelect(e.target.value);
                  e.target.value = "";
                }
              }}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 max-w-[220px]"
            >
              <option value="">Load from Library...</option>
              {papers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title.length > 40 ? `${p.title.slice(0, 40)}...` : p.title}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {extractionError && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{extractionError}</span>
        </div>
      )}

      {!uploadedManuscript ? (
        <div
          onClick={triggerUploadClick}
          className="border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-6 text-center cursor-pointer hover:border-indigo-400 dark:hover:border-indigo-500 transition-colors bg-slate-50/60 dark:bg-slate-950/40"
        >
          <Upload className="w-6 h-6 text-slate-400 mx-auto mb-2" />
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            Drop a `.pdf`, `.doc`, `.docx`, `.tex`, or `.txt` paper here or click to
            browse
          </p>
          <p className="text-[11px] text-slate-500 mt-1">
            Extracts full manuscript text, sections (Abstract, Methodology, Results,
            References), DOIs, declarations &amp; research concepts.
          </p>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-4">
          {/* Extracted Metadata & Metrics Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  {uploadedManuscript.title || uploadedManuscript.file_name}
                </span>
                <Badge variant="success" size="sm">
                  {uploadedManuscript.file_type.toUpperCase()}
                </Badge>
                <span className="text-[11px] text-slate-500">
                  via {uploadedManuscript.extraction_method}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400">
                <span>
                  <strong className="text-slate-800 dark:text-slate-200">
                    {uploadedManuscript.metrics.word_count.toLocaleString()}
                  </strong>{" "}
                  words
                </span>
                {uploadedManuscript.metrics.page_count !== null && (
                  <span>
                    <strong className="text-slate-800 dark:text-slate-200">
                      {uploadedManuscript.metrics.page_count}
                    </strong>{" "}
                    pages
                  </span>
                )}
                <span>
                  <strong className="text-slate-800 dark:text-slate-200">
                    {uploadedManuscript.sections.length}
                  </strong>{" "}
                  sections
                </span>
                <span>
                  <strong className="text-slate-800 dark:text-slate-200">
                    {uploadedManuscript.metrics.reference_count ??
                      uploadedManuscript.references.length}
                  </strong>{" "}
                  references
                </span>
                {uploadedManuscript.doi && (
                  <span className="font-mono text-indigo-600 dark:text-indigo-400">
                    DOI: {uploadedManuscript.doi}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Target Content Scope for Tools"
                value={selectedManuscriptScope}
                onChange={(e) => handleScopeChange(e.target.value)}
                className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200"
              >
                {scopeOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  isExtractingConcepts ||
                  (readiness ? !readiness.hasAnyAiEngine : false) ||
                  uploadedManuscript.requires_ocr
                }
                onClick={handleExtractConcepts}
                className="h-8 text-xs gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                <span>
                  {isExtractingConcepts
                    ? "Synthesizing..."
                    : hasAiConcepts
                      ? "Refresh AI Concepts"
                      : "Extract Concepts with AI"}
                </span>
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={clearUploadedManuscript}
                className="h-8 text-xs text-slate-500 hover:text-rose-600"
              >
                Clear
              </Button>
            </div>
          </div>

          {uploadedManuscript.requires_ocr && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  This PDF appears to be scanned/image-only with insufficient extractable text
                  (OCR is required).
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isExtracting}
                onClick={() => void reextractWithOcr?.(uploadOptions)}
                className="h-7 px-2.5 text-xs shrink-0"
              >
                <ScanText className="w-3.5 h-3.5 mr-1.5" />
                {isExtracting ? "Running OCR..." : "Run Hybrid OCR Now"}
              </Button>
            </div>
          )}

          {/* Inspection Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
            <button
              type="button"
              onClick={() => setActiveTab("concepts")}
              className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                activeTab === "concepts"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Extracted Concepts &amp; Overview</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("sections")}
              className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                activeTab === "sections"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Sections ({uploadedManuscript.sections.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("full_text")}
              className={`px-3 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                activeTab === "full_text"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800"
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Full Extracted Text</span>
            </button>
          </div>

          {activeTab === "concepts" && (
            <div className="space-y-3 text-xs">
              {uploadedManuscript.abstract_text && (
                <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                    Extracted Abstract
                  </span>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed line-clamp-4">
                    {uploadedManuscript.abstract_text}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">
                    Keywords &amp; Compliance Declarations
                  </span>
                  {uploadedManuscript.keywords.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {uploadedManuscript.keywords.map((kw, i) => (
                        <Badge key={i} variant="outline" size="sm">
                          {kw}
                        </Badge>
                      ))}
                    </div>
                  ) : (
                    <p className="text-slate-500 italic">No explicit keyword block detected.</p>
                  )}
                  <div className="flex flex-wrap gap-1.5 pt-1 text-[10px]">
                    <Badge
                      variant={
                        uploadedManuscript.declarations_detected.ethics.detected
                          ? "success"
                          : "outline"
                      }
                      size="sm"
                    >
                      Ethics:{" "}
                      {uploadedManuscript.declarations_detected.ethics.detected
                        ? "Present"
                        : "Missing"}
                    </Badge>
                    <Badge
                      variant={
                        uploadedManuscript.declarations_detected.funding.detected
                          ? "success"
                          : "outline"
                      }
                      size="sm"
                    >
                      Funding:{" "}
                      {uploadedManuscript.declarations_detected.funding.detected
                        ? "Present"
                        : "Missing"}
                    </Badge>
                    <Badge
                      variant={
                        uploadedManuscript.declarations_detected.conflict_of_interest
                          .detected
                          ? "success"
                          : "outline"
                      }
                      size="sm"
                    >
                      COI:{" "}
                      {uploadedManuscript.declarations_detected.conflict_of_interest
                        .detected
                        ? "Present"
                        : "Missing"}
                    </Badge>
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase text-slate-400">
                      AI Research Concepts
                    </span>
                    {uploadedManuscript.concepts.ai_provider_used && (
                      <span className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400">
                        {uploadedManuscript.concepts.ai_provider_used}
                      </span>
                    )}
                  </div>
                  {hasAiConcepts ? (
                    <div className="space-y-1.5 text-slate-700 dark:text-slate-300">
                      {uploadedManuscript.concepts.research_domain && (
                        <p>
                          <strong>Domain:</strong>{" "}
                          {uploadedManuscript.concepts.research_domain}
                        </p>
                      )}
                      {uploadedManuscript.concepts.methodology_summary && (
                        <p>
                          <strong>Methodology:</strong>{" "}
                          {uploadedManuscript.concepts.methodology_summary}
                        </p>
                      )}
                      {uploadedManuscript.concepts.findings_summary && (
                        <p>
                          <strong>Findings:</strong>{" "}
                          {uploadedManuscript.concepts.findings_summary}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2 text-slate-500">
                      <p>
                        {readiness && !readiness.hasAnyAiEngine
                          ? "No API key or Local LLM is configured yet. Configure an AI engine to synthesize research domain, objectives, methodology, and key findings."
                          : "Click 'Extract Concepts with AI' to analyze domain, objectives, methodology, contributions, and findings from the extracted content."}
                      </p>
                      {readiness && !readiness.hasAnyAiEngine && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setActiveSection("ai_models")}
                          className="h-7 text-[11px]"
                        >
                          Configure AI Engine
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === "sections" && (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {uploadedManuscript.sections.length === 0 ? (
                <p className="text-xs text-slate-500 italic p-3 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                  No standard section headings detected; full extracted text is available.
                </p>
              ) : (
                uploadedManuscript.sections.map((sec) => {
                  const isSelected = selectedManuscriptScope === sec.id;
                  return (
                    <div
                      key={sec.id}
                      className={`p-3 rounded-lg border text-xs flex items-start justify-between gap-3 ${
                        isSelected
                          ? "bg-indigo-50/70 dark:bg-indigo-950/30 border-indigo-300 dark:border-indigo-700"
                          : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800"
                      }`}
                    >
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-slate-800 dark:text-slate-100">
                            {sec.heading}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {sec.word_count.toLocaleString()} words
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                          {sec.text}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant={isSelected ? "primary" : "outline"}
                        size="sm"
                        onClick={() => handleScopeChange(sec.id)}
                        className="h-7 text-[11px] shrink-0"
                      >
                        {isSelected ? "Selected Scope" : "Use Section"}
                      </Button>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {activeTab === "full_text" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>
                  Complete extracted document text ({uploadedManuscript.full_text.length.toLocaleString()}{" "}
                  chars)
                </span>
                <button
                  type="button"
                  onClick={handleCopyFullText}
                  className="inline-flex items-center gap-1 font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  {copiedFull ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedFull ? "Copied" : "Copy All"}</span>
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 font-sans whitespace-pre-wrap max-h-64 overflow-y-auto leading-relaxed">
                {uploadedManuscript.full_text}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
