import React, { useState, useEffect, useRef, useCallback } from "react";
import { useApp } from "../../context/AppContext";
import { BarChart2, Wand2, Upload, Download, Info } from "lucide-react";
import { ReadabilityReport } from "./types";
import { analyzeReadability } from "./readabilityEngine";
import { Button } from "../../components/ui/Button";
import {
  ingestDocumentContent,
  saveReadabilityReportDb,
  bindRecordToProject,
  getReadabilityReportByHashDb,
  generateAiResponse,
} from "../../lib/desktop-api";
import { getErrorMessage, isTauriEnvironment } from "../../lib/tauri-bridge";
import { AiConfigurationRequiredAlert } from "../ai-tools/components/AiConfigurationRequiredAlert";
import { AiToolsModelSelector } from "../ai-tools/components/AiToolsModelSelector";
import { ManuscriptUploadExtractPanel } from "../ai-tools/components/ManuscriptUploadExtractPanel";
import { resolveManuscriptScopeText } from "../ai-tools/manuscriptPackageUtils";
import { useAiToolReadiness } from "../ai-tools/useAiToolReadiness";
import { useManuscriptUpload } from "../ai-tools/useManuscriptUpload";
import {
  publishGuideGetVenueDetails,
  publishGuideSearchVenues,
  type VenueRecord,
} from "../../lib/desktop-api/publishGuide";

export const ReadabilityAnalyzerView: React.FC = () => {
  const {
    papers,
    showToast,
    uploadedManuscript,
    selectedManuscriptScope,
    activeProjectContext,
  } = useApp();
  const readiness = useAiToolReadiness();
  const {
    openNativeDocumentDialog,
    handleFileInputOrDrop,
    isExtracting,
  } = useManuscriptUpload();

  const [inputText, setInputText] = useState<string>("");
  const [report, setReport] = useState<ReadabilityReport | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [activeTab, setActiveTab] = useState<"sentences" | "paragraphs" | "vocabulary">(
    "sentences"
  );
  const [fileName, setFileName] = useState<string>("");
  const [venues, setVenues] = useState<VenueRecord[]>([]);
  const [selectedVenueId, setSelectedVenueId] = useState<string>("");
  const [selectedProviderId, setSelectedProviderId] = useState<string>("in_app_local");
  const [selectedModelId, setSelectedModelId] = useState<string>(
    "qwen2.5-7b-instruct-q4_k_m.gguf"
  );
  const [isGeneratingAdvice, setIsGeneratingAdvice] = useState(false);
  const [aiClarityAdvice, setAiClarityAdvice] = useState<string>("");

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    publishGuideSearchVenues({ limit: 30 })
      .then((list) => setVenues(list || []))
      .catch(() => setVenues([]));
  }, []);

  const runAnalysis = useCallback(
    async (text: string, title = "Manuscript") => {
      if (!text.trim()) {
        setReport(null);
        return;
      }

      setIsProcessing(true);
      try {
        const meta = await ingestDocumentContent(
          fileName || "manuscript.txt",
          "txt",
          text
        ).catch(() => null);

        const docHash = meta?.document_hash || `hash_${text.length}`;

        const cached = await getReadabilityReportByHashDb(docHash).catch(() => null);
        if (cached) {
          try {
            const metrics = JSON.parse(cached.metrics_json);
            const vocabulary = JSON.parse(cached.vocabulary_json);
            const paragraphs = JSON.parse(cached.paragraphs_json);
            const recs = JSON.parse(cached.recommendations_json);
            const recomputed = analyzeReadability(text, title);
            setReport({
              id: cached.id,
              rawText: text,
              title: cached.document_title,
              analyzedAt: cached.created_at,
              language: recomputed.language,
              metrics,
              vocabulary,
              paragraphs,
              sentences: recomputed.sentences,
              totalParagraphs: paragraphs.length,
              actionableClarityRecommendations: recs,
              totalSentences: cached.sentence_count,
              avgSentenceLength: cached.sentence_count
                ? Math.round(cached.word_count / cached.sentence_count)
                : 0,
              longSentencesCount: recomputed.longSentencesCount,
            });
            setIsProcessing(false);
            return;
          } catch (e) {
            console.warn("Failed to parse cached readability report:", e);
          }
        }

        const res = analyzeReadability(text, title);
        setReport(res);

        const readId = `read_${Date.now()}`;
        saveReadabilityReportDb({
          id: readId,
          document_hash: docHash,
          document_title: title,
          language_code: res.language.detectedCode,
          word_count: res.vocabulary.totalWords,
          sentence_count: res.totalSentences,
          flesch_reading_ease: res.metrics.fleschReadingEase,
          flesch_kincaid_grade: res.metrics.fleschKincaidGrade,
          gunning_fog_index: res.metrics.gunningFogIndex,
          metrics_json: JSON.stringify(res.metrics),
          vocabulary_json: JSON.stringify(res.vocabulary),
          paragraphs_json: JSON.stringify(res.paragraphs),
          recommendations_json: JSON.stringify(res.actionableClarityRecommendations),
          created_at: new Date(res.analyzedAt).toISOString(),
        })
          .then(() =>
            bindRecordToProject(
              "readability_report",
              readId,
              activeProjectContext?.projectId ?? null
            )
          )
          .catch((err) => console.warn("Failed to save readability report:", err));
      } finally {
        setIsProcessing(false);
      }
    },
    [fileName, activeProjectContext?.projectId]
  );

  const handleManualRun = () => {
    if (!inputText.trim()) {
      showToast("Please enter or import text to analyze.", "warning");
      return;
    }
    runAnalysis(inputText, fileName || "Manuscript");
    showToast("Readability analysis updated.", "success");
  };

  const handleGenerateVenueClarityAdvice = async () => {
    if (!readiness.hasAnyAiEngine) {
      showToast(
        "No API key configured and no Local LLM installed or running. Configure an API key or install a Local LLM to generate AI clarity advice.",
        "error"
      );
      return;
    }
    if (!inputText.trim() || !report) {
      showToast("Analyze a manuscript first before generating AI clarity advice.", "warning");
      return;
    }
    setIsGeneratingAdvice(true);
    try {
      let venueNote = "General peer-reviewed academic venue";
      if (selectedVenueId) {
        const details = await publishGuideGetVenueDetails(selectedVenueId).catch(() => null);
        if (details) {
          const r = details.current_guideline?.parsed_rules;
          venueNote = `${details.venue.name} (citation: ${r?.citation_style || "standard"}, word limit: ${r?.word_limit ?? "flexible"}, notes: ${(r?.formatting_notes || []).slice(0, 2).join("; ")})`;
        }
      }
      const prompt = `Review these measured readability telemetry values for a manuscript targeting ${venueNote}:
- Flesch Reading Ease: ${report.metrics.fleschReadingEase}
- Flesch-Kincaid Grade: ${report.metrics.fleschKincaidGrade}
- Gunning Fog Index: ${report.metrics.gunningFogIndex}
- Avg Sentence Length: ${report.avgSentenceLength} words
- Long Sentences (>35 words): ${report.longSentencesCount}
- Passive Voice Ratio: ${report.vocabulary.passiveVoiceRatio}%

Excerpt:
${inputText.slice(0, 2500)}

Provide 3-5 concise, venue-calibrated editing suggestions without altering any technical facts or numbers.`;

      const resp = await generateAiResponse({
        prompt,
        provider_override: selectedProviderId,
        model_override: selectedModelId,
        rag_scope: "none",
      });
      setAiClarityAdvice(resp.text);
      showToast("Generated venue-calibrated clarity advice.", "success");
    } catch (err: unknown) {
      const msg = getErrorMessage(err, "AI clarity advice failed.");
      showToast(`AI clarity advice failed: ${msg}`, "error");
    } finally {
      setIsGeneratingAdvice(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    await handleFileInputOrDrop(file, {
      defaultScope: "body",
      onExtracted: (pkg, resolvedText) => {
        setFileName(pkg.file_name);
        setInputText(resolvedText);
        runAnalysis(resolvedText, pkg.title || pkg.file_name);
      },
    });
    e.target.value = "";
  };

  useEffect(() => {
    if (!inputText && uploadedManuscript) {
      const resolved = resolveManuscriptScopeText(
        uploadedManuscript,
        selectedManuscriptScope === "full" ? "body" : selectedManuscriptScope || "body"
      );
      if (resolved.trim()) {
        setFileName(uploadedManuscript.file_name);
        setInputText(resolved);
        runAnalysis(resolved, uploadedManuscript.title || uploadedManuscript.file_name);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleExport = (format: "md" | "json") => {
    if (!report) return;
    let content: string;
    let mimeType = "text/plain";

    if (format === "json") {
      content = JSON.stringify(report, null, 2);
      mimeType = "application/json";
    } else {
      content = `# Readability Analysis Report: ${report.title}
Date: ${new Date(report.analyzedAt).toLocaleString()}
Language: ${report.language.languageName} (${report.language.isEnglish ? "English" : "Non-English"})

## Readability Scores
- Flesch Reading Ease: ${report.metrics.fleschReadingEase} (${report.metrics.scoreBand.replace("_", " ").toUpperCase()})
- Flesch-Kincaid Grade: ${report.metrics.fleschKincaidGrade}
- Gunning Fog Index: ${report.metrics.gunningFogIndex}
- Coleman-Liau Index: ${report.metrics.colemanLiauIndex}
- SMOG Index: ${report.metrics.smogIndex}
- Automated Readability Index (ARI): ${report.metrics.automatedReadabilityIndex}
- Academic Classification: ${report.metrics.academicSuitabilityLabel}

## Vocabulary & Sentence Statistics
- Total Words: ${report.vocabulary.totalWords}
- Total Sentences: ${report.totalSentences}
- Average Sentence Length: ${report.avgSentenceLength} words
- Complex Words (3+ syllables): ${report.vocabulary.complexWordsCount} (${report.vocabulary.complexWordPercentage}%)
- Passive Voice Sentences: ${report.vocabulary.passiveSentencesCount} (${report.vocabulary.passiveVoiceRatio}%)
- Long Sentences (>35 words): ${report.longSentencesCount}

## Actionable Recommendations
${report.actionableClarityRecommendations.map((r, i) => `${i + 1}. ${r}`).join("\n")}
`;
    }

    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `readability-report-${Date.now()}.${format}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast(`Exported report as .${format}`, "success");
  };

  return (
    <div className="space-y-5 pb-16">
      {/* 1. Header Card */}
      <div className="bg-card rounded-2xl border border-border p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="p-3 rounded-2xl border shrink-0 bg-info-muted border-info/25 text-info">
              <BarChart2 className="w-6 h-6" />
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-semibold text-foreground tracking-tight">
                  Readability & Clarity Analyzer
                </h1>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-surface-muted text-foreground border border-border">
                  Classical & Academic Metrics
                </span>
              </div>
              <p className="text-xs sm:text-sm text-foreground max-w-3xl leading-relaxed">
                Evaluates sentence cadences, paragraph densities, vocabulary complexity,
                passive-voice distribution, and classical readability metrics (Flesch,
                Gunning Fog, Kincaid, SMOG) with language-appropriate calibrations.
              </p>
            </div>
          </div>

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
                    defaultScope: "body",
                    onExtracted: (pkg, resolvedText) => {
                      setFileName(pkg.file_name);
                      setInputText(resolvedText);
                      runAnalysis(resolvedText, pkg.title || pkg.file_name);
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
              onClick={() => handleExport("md")}
              disabled={!report}
              className="text-xs h-9 gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export .MD</span>
            </Button>

            <Button
              variant="primary"
              size="sm"
              onClick={handleManualRun}
              isLoading={isProcessing}
              className="text-xs h-9 bg-primary hover:bg-primary-hover text-primary-foreground font-bold gap-1.5 shadow-sm"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>Analyze</span>
            </Button>
          </div>
        </div>

        {/* Language & Formula Limitations Banner */}
        {report && (
          <div
            className={`p-3.5 rounded-xl border flex items-start gap-3 text-xs leading-relaxed ${
              report.language.isEnglish
                ? "bg-background border-border text-foreground"
                : "bg-warning-muted border-warning/25 text-warning"
            }`}
          >
            <Info
              className={`w-4 h-4 shrink-0 mt-0.5 ${report.language.isEnglish ? "text-primary" : "text-warning"}`}
            />
            <div className="space-y-0.5">
              <span className="font-bold block">
                Detected Language: {report.language.languageName} (
                {Math.round(report.language.confidence * 100)}% confidence)
              </span>
              <p>
                {report.language.limitationNotice ||
                  "Formulas Explained: Flesch Reading Ease scores between 30–50 represent standard peer-reviewed scientific literature. Gunning Fog and Flesch-Kincaid measure estimated years of formal education required for comprehension."}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Mandatory Alert when no API Key or Local LLM is configured */}
      <AiConfigurationRequiredAlert
        readiness={readiness}
        contextLabel="AI venue-calibrated clarity recommendations"
        compact
      />

      {/* Pre-Flight PDF / DOC / DOCX Upload & Extracted Section Selector */}
      <ManuscriptUploadExtractPanel
        variant="compact"
        defaultScope="body"
        readiness={readiness}
        selectedProviderId={selectedProviderId}
        selectedModelId={selectedModelId}
        onApplyText={(text, pkg) => {
          setFileName(pkg.file_name);
          setInputText(text);
          runAnalysis(text, pkg.title || pkg.file_name);
        }}
      />

      {/* 2. Top KPI Metric Cards */}
      {report && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {/* Flesch Reading Ease */}
          <div className="bg-card rounded-2xl border border-border p-4 shadow-xs space-y-1">
            <span className="text-[10px] font-bold text-muted-foreground block">
              Flesch Reading Ease
            </span>
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-semibold text-primary">
                {report.metrics.fleschReadingEase}
              </span>
              <span className="text-xs text-muted-foreground font-semibold">/100</span>
            </div>
            <span className="text-[10px] text-muted-foreground block capitalize">
              {report.metrics.scoreBand.replace("_", " ")}
            </span>
          </div>

          {/* Flesch-Kincaid Grade */}
          <div className="bg-card rounded-2xl border border-border p-4 shadow-xs space-y-1">
            <span className="text-[10px] font-bold text-muted-foreground block">
              Grade Level
            </span>
            <div className="text-2xl font-semibold text-foreground">
              {report.metrics.fleschKincaidGrade}
            </div>
            <span className="text-[10px] text-muted-foreground block">Kincaid Scale</span>
          </div>

          {/* Gunning Fog Index */}
          <div className="bg-card rounded-2xl border border-border p-4 shadow-xs space-y-1">
            <span className="text-[10px] font-bold text-muted-foreground block">
              Gunning Fog Index
            </span>
            <div className="text-2xl font-semibold text-foreground">
              {report.metrics.gunningFogIndex}
            </div>
            <span className="text-[10px] text-muted-foreground block">
              College Level (
              {report.metrics.gunningFogIndex >= 14 ? "Peer Review" : "General"})
            </span>
          </div>

          {/* Average Sentence Length */}
          <div className="bg-card rounded-2xl border border-border p-4 shadow-xs space-y-1">
            <span className="text-[10px] font-bold text-muted-foreground block">
              Avg Sentence Length
            </span>
            <div className="text-2xl font-semibold text-foreground">
              {report.avgSentenceLength}
            </div>
            <span className="text-[10px] text-muted-foreground block">Words / Sentence</span>
          </div>

          {/* Complex Words % */}
          <div className="bg-card rounded-2xl border border-border p-4 shadow-xs space-y-1">
            <span className="text-[10px] font-bold text-muted-foreground block">
              Complex Words
            </span>
            <div className="text-2xl font-semibold text-primary">
              {report.vocabulary.complexWordPercentage}%
            </div>
            <span className="text-[10px] text-muted-foreground block">
              {report.vocabulary.complexWordsCount} words (3+ syllables)
            </span>
          </div>

          {/* Passive Voice % */}
          <div className="bg-card rounded-2xl border border-border p-4 shadow-xs space-y-1">
            <span className="text-[10px] font-bold text-muted-foreground block">
              Passive Voice
            </span>
            <div className="text-2xl font-semibold text-info">
              {report.vocabulary.passiveVoiceRatio}%
            </div>
            <span className="text-[10px] text-muted-foreground block">
              {report.vocabulary.passiveSentencesCount} sentence(s)
            </span>
          </div>
        </div>
      )}

      {/* 3. Main Split Canvas */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left (5 Cols): Manuscript Editor */}
        <div className="lg:col-span-5 flex flex-col bg-card rounded-2xl border border-border shadow-xs overflow-hidden">
          <div className="px-4 py-2.5 bg-background border-b border-border flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-info shrink-0" />
              <span className="font-bold text-foreground shrink-0">
                Source Document
              </span>
              <span className="text-muted-foreground text-[11px] font-mono truncate">({fileName})</span>
            </div>

            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {papers.length > 0 && (
                <select
                  onChange={(e) => {
                    const p = papers.find((paper) => paper.id === e.target.value);
                    if (p) {
                      const text = `${p.title}\n\nAbstract:\n${p.abstract}`;
                      setInputText(text);
                      setFileName(`${p.title.slice(0, 20)}.txt`);
                      runAnalysis(text, p.title);
                      showToast(`Loaded "${p.title.slice(0, 35)}..."`, "info");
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
                  setAiClarityAdvice("");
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
            onChange={(e) => setInputText(e.target.value)}
            placeholder="Paste text or import a research document to analyze readability..."
            rows={18}
            className="w-full flex-1 p-4 bg-transparent text-foreground placeholder:text-muted-foreground text-xs leading-relaxed font-sans resize-y focus:outline-hidden"
          />

          <div className="px-4 py-2 bg-background border-t border-border text-[11px] text-muted-foreground flex items-center justify-between">
            <span>
              {report
                ? `${report.vocabulary.totalWords} words · ${report.totalSentences} sentences`
                : "0 words"}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={handleManualRun}
              className="text-xs h-6 px-2"
            >
              Update Metrics
            </Button>
          </div>
        </div>

        {/* Right (7 Cols): Tabs for Sentence Inspector, Paragraph Breakdown, and Vocabulary */}
        <div className="lg:col-span-7 flex flex-col space-y-3">
          {/* Tab Switcher */}
          <div className="flex items-center gap-1.5 bg-surface-muted p-1.5 rounded-xl border border-border text-xs">
            <button
              type="button"
              onClick={() => setActiveTab("sentences")}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                activeTab === "sentences"
                  ? "bg-muted text-primary shadow-2xs font-bold"
                  : "text-foreground hover:text-foreground"
              }`}
            >
              Sentences & Clarity ({report?.sentences.length || 0})
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("paragraphs")}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                activeTab === "paragraphs"
                  ? "bg-muted text-primary shadow-2xs font-bold"
                  : "text-foreground hover:text-foreground"
              }`}
            >
              Paragraph-Level Breakdown ({report?.paragraphs.length || 0})
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("vocabulary")}
              className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
                activeTab === "vocabulary"
                  ? "bg-muted text-primary shadow-2xs font-bold"
                  : "text-foreground hover:text-foreground"
              }`}
            >
              Vocabulary & Repetition
            </button>
          </div>

          {/* TAB 1: SENTENCE-BY-SENTENCE & CLARITY INSPECTOR */}
          {activeTab === "sentences" && (
            <div className="space-y-2.5 max-h-[580px] overflow-y-auto pr-1">
              {report?.actionableClarityRecommendations &&
                report.actionableClarityRecommendations.length > 0 && (
                  <div className="p-3.5 rounded-xl bg-primary/10 border border-primary/25 text-xs text-primary space-y-1">
                    <span className="font-bold text-[10px] block text-primary">
                      Actionable Clarity Directives
                    </span>
                    <ul className="list-disc pl-4 space-y-0.5">
                      {report.actionableClarityRecommendations.map((rec, i) => (
                        <li key={i}>{rec}</li>
                      ))}
                    </ul>
                  </div>
                )}

              {report?.sentences.map((sent) => (
                <div
                  key={sent.index}
                  className={`bg-card rounded-2xl border p-3.5 space-y-2 transition-colors ${
                    sent.isOverlyLong
                      ? "border-warning/25 bg-warning-muted"
                      : sent.isPassive
                        ? "border-info/25 bg-info-muted"
                        : "border-border"
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-md bg-surface-muted text-foreground font-bold text-[10px] flex items-center justify-center">
                        {sent.index}
                      </span>
                      <span className="font-semibold text-muted-foreground">
                        {sent.wordCount} words · {sent.syllableCount} syllables
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {sent.isOverlyLong && (
                        <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-warning-muted text-warning">
                          Long (&gt;35 words)
                        </span>
                      )}
                      {sent.isPassive && (
                        <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-info-muted text-info">
                          Passive Voice
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="text-xs text-foreground leading-relaxed font-sans">
                    {sent.text}
                  </p>

                  {sent.claritySuggestion && (
                    <div className="p-2 rounded-lg bg-background border border-border text-[11px] text-primary flex items-start gap-1.5">
                      <Wand2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-primary" />
                      <span>{sent.claritySuggestion}</span>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* TAB 2: PARAGRAPH-LEVEL BREAKDOWN TABLE */}
          {activeTab === "paragraphs" && (
            <div className="bg-card rounded-2xl border border-border shadow-xs overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-background border-b border-border text-[10px] uppercase text-muted-foreground font-bold">
                    <tr>
                      <th className="px-4 py-2.5">Para #</th>
                      <th className="px-4 py-2.5">Sentences</th>
                      <th className="px-4 py-2.5">Words</th>
                      <th className="px-4 py-2.5">Avg Sent Len</th>
                      <th className="px-4 py-2.5">Flesch Ease</th>
                      <th className="px-4 py-2.5">Gunning Fog</th>
                      <th className="px-4 py-2.5">Complexity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle text-foreground">
                    {report?.paragraphs.map((p) => (
                      <tr
                        key={p.index}
                        className="hover:bg-background/60"
                      >
                        <td className="px-4 py-3 font-bold font-mono">
                          Paragraph {p.index}
                        </td>
                        <td className="px-4 py-3">{p.sentenceCount}</td>
                        <td className="px-4 py-3 font-semibold">{p.wordCount}</td>
                        <td className="px-4 py-3">{p.avgSentenceLength}</td>
                        <td className="px-4 py-3 font-bold text-primary">
                          {p.fleschEase}
                        </td>
                        <td className="px-4 py-3">{p.gunningFog}</td>
                        <td className="px-4 py-3">
                          <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-surface-muted text-foreground">
                            {p.complexityBand.replace("_", " ")}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 3: VOCABULARY & REPETITION */}
          {activeTab === "vocabulary" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-card rounded-2xl border border-border p-4 space-y-1">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                    Lexical Diversity (TTR)
                  </span>
                  <div className="text-2xl font-semibold text-primary">
                    {report?.vocabulary.lexicalDiversity}%
                  </div>
                  <span className="text-[10px] text-muted-foreground block">
                    {report?.vocabulary.uniqueWords} unique /{" "}
                    {report?.vocabulary.totalWords} total words
                  </span>
                </div>

                <div className="bg-card rounded-2xl border border-border p-4 space-y-1">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                    Syllables Per Word
                  </span>
                  <div className="text-2xl font-semibold text-foreground">
                    {report?.vocabulary.avgSyllablesPerWord}
                  </div>
                  <span className="text-[10px] text-muted-foreground block">
                    {report?.vocabulary.complexWordPercentage}% complex (&gt;=3 syllables)
                  </span>
                </div>
              </div>

              {/* Repeated Phrases List */}
              <div className="bg-card rounded-2xl border border-border p-4 space-y-3">
                <span className="text-xs font-bold text-foreground block">
                  Repeated 2–4 Word Phrases (3+ Occurrences)
                </span>

                {report?.vocabulary.frequentPhrases &&
                report.vocabulary.frequentPhrases.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {report.vocabulary.frequentPhrases.map((rp, i) => (
                      <div
                        key={i}
                        className="p-2.5 rounded-xl bg-background border border-border flex items-center justify-between"
                      >
                        <span className="font-mono text-foreground">
                          "{rp.phrase}"
                        </span>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary/10 text-primary">
                          {rp.count}x
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground italic">
                    No excessive repeated multi-word phrases detected in this sample.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Venue-Calibrated AI Clarity Coaching */}
          {report && (
            <div className="bg-card rounded-2xl border border-border p-4 space-y-3 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-foreground">
                  AI Venue-Calibrated Clarity Coaching
                </span>
                {venues.length > 0 && (
                  <select
                    aria-label="Target Venue"
                    value={selectedVenueId}
                    onChange={(e) => setSelectedVenueId(e.target.value)}
                    className="max-w-full min-w-0 truncate text-xs px-2.5 py-1 rounded-lg bg-surface-muted border border-border text-foreground"
                  >
                    <option value="">General Academic Venue</option>
                    {venues.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <AiToolsModelSelector
                readiness={readiness}
                providerId={selectedProviderId}
                modelId={selectedModelId}
                disabled={isGeneratingAdvice}
                onChange={(pid, mid) => {
                  setSelectedProviderId(pid);
                  setSelectedModelId(mid);
                }}
                label="Clarity Coach Model"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                isLoading={isGeneratingAdvice}
                disabled={isGeneratingAdvice || !readiness.hasAnyAiEngine}
                onClick={handleGenerateVenueClarityAdvice}
                className="text-xs gap-1.5"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>Generate Venue-Calibrated Clarity Advice</span>
              </Button>
              {aiClarityAdvice && (
                <div className="p-3 rounded-xl bg-primary/10 border border-primary/25 text-xs text-foreground whitespace-pre-wrap leading-relaxed">
                  {aiClarityAdvice}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
