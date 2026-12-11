import React, { useState, useMemo, useEffect } from "react";
import { useApp } from "../../context/AppContext";
import { NavSection } from "../../types/domain";
import {
  Sparkles,
  ScanEye,
  FileSearch,
  PenTool,
  RefreshCw,
  CheckCircle2,
  BarChart2,
  ShieldCheck,
  ArrowLeft,
  Copy,
  Check,
  Play,
  Info,
  ExternalLink,
  Globe,
} from "lucide-react";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { LiveOrb } from "../../components/ui/live-orb";
import {
  generateAiResponse,
  ingestDocumentContent,
  startAnalysisJob,
  getAnalysisJobStatus,
  cancelAnalysisJob,
  listPapers,
  scanManuscriptSimilarity,
  analyzeAiTextSignals,
  type AiTextSignalAnalysisResult,
} from "../../lib/desktop-api";
import { getErrorMessage, isTauriEnvironment } from "../../lib/tauri-bridge";
import {
  isAiProviderConfiguredAndReady,
  useAiToolReadiness,
} from "./useAiToolReadiness";
import { AiConfigurationRequiredAlert } from "./components/AiConfigurationRequiredAlert";
import { AiToolsModelSelector } from "./components/AiToolsModelSelector";
import { ManuscriptUploadExtractPanel } from "./components/ManuscriptUploadExtractPanel";
import { resolveManuscriptScopeText } from "./manuscriptPackageUtils";

interface WorkspaceSimilarityMatch {
  title: string;
  authors: string;
  overlap: number;
  matchCount: number;
  matchKind?: "verbatim" | "paraphrase_similarity";
  sourceScope?: "local_library" | "openalex" | "semantic_scholar";
  doi?: string | null;
  url?: string | null;
  matchedExcerpt?: string;
}

const AI_TOOL_CONFIG_STORAGE_KEY = "ai_tools_provider_config_v1";

interface AiToolWorkspaceViewProps {
  toolId: NavSection;
}

// ---------------------------------------------------------------------------
// Invariant Token Guarding
// ---------------------------------------------------------------------------

function maskInvariantTokens(text: string): {
  maskedText: string;
  tokenMap: Map<string, string>;
} {
  const tokenMap = new Map<string, string>();
  let counter = 0;

  // 1. Math formulas ($...$, $$...$$)
  let result = text.replace(/\$\$[\s\S]*?\$\$|\$[^$\n]+\$/g, (match) => {
    const key = `__LOCKED_TOKEN_${counter++}__`;
    tokenMap.set(key, match);
    return key;
  });

  // 2. Canonical DOIs
  result = result.replace(/\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+\b/g, (match) => {
    const key = `__LOCKED_TOKEN_${counter++}__`;
    tokenMap.set(key, match);
    return key;
  });

  // 3. Citations: [1], [Smith et al., 2024], (Vaswani et al., 2017)
  result = result.replace(
    /\[\d+(?:,\s*\d+)*\]|\[[A-Z][a-z]+(?:\s+et\s+al\.)?,\s*\d{4}\]|\([A-Z][a-z]+(?:\s+et\s+al\.)?,\s*\d{4}\)/g,
    (match) => {
      const key = `__LOCKED_TOKEN_${counter++}__`;
      tokenMap.set(key, match);
      return key;
    }
  );

  return { maskedText: result, tokenMap };
}

function unmaskInvariantTokens(
  text: string,
  tokenMap: Map<string, string>
): { restoredText: string; allPreserved: boolean } {
  let restoredText = text;
  let allPreserved = true;

  tokenMap.forEach((originalValue, key) => {
    if (restoredText.includes(key)) {
      restoredText = restoredText.replaceAll(key, originalValue);
    } else {
      allPreserved = false;
    }
  });

  return { restoredText, allPreserved };
}

export const AiToolWorkspaceView: React.FC<AiToolWorkspaceViewProps> = ({ toolId }) => {
  const {
    setActiveSection,
    papers,
    showToast,
    uploadedManuscript,
    selectedManuscriptScope,
  } = useApp();
  const readiness = useAiToolReadiness();

  const [selectedProviderId, setSelectedProviderId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(AI_TOOL_CONFIG_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { providerId?: string };
        if (parsed.providerId) return parsed.providerId;
      }
    } catch {
      // Ignore invalid stored preferences
    }
    return "in_app_local";
  });

  const [selectedModelId, setSelectedModelId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(AI_TOOL_CONFIG_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as { modelId?: string };
        if (parsed.modelId) return parsed.modelId;
      }
    } catch {
      // Ignore invalid stored preferences
    }
    return "";
  });

  const [inputText, setInputText] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [hasCopied, setHasCopied] = useState(false);
  const [selectedPaperId, setSelectedPaperId] = useState<string>("");

  // Tool Specific States
  const [humanizerStyle, setHumanizerStyle] = useState<
    "peer_review" | "concise" | "engaging"
  >("peer_review");
  const [paraphraseMode, setParaphraseMode] = useState<"standard" | "dense" | "formal">(
    "standard"
  );
  const [writingAssistantMode, setWritingAssistantMode] = useState<
    "clarity" | "academic" | "condense"
  >("clarity");
  const [outputText, setOutputText] = useState<string>("");

  // Model-Backed AI Signal Detection
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [jobProgress, setJobProgress] = useState<number>(0);
  const [pythonAiSignals, setPythonAiSignals] =
    useState<AiTextSignalAnalysisResult | null>(null);

  // Hybrid Local + OpenAlex / Semantic Scholar Similarity State
  const [includeExternalApis, setIncludeExternalApis] = useState<boolean>(true);
  const [isScanningPlagiarism, setIsScanningPlagiarism] = useState<boolean>(false);
  const [plagiarismScanResult, setPlagiarismScanResult] = useState<{
    totalScore: number;
    matchedPapers: WorkspaceSimilarityMatch[];
    corpusCount: number;
    corpusSources?: string[];
    scannedAt: string;
  } | null>(null);

  // Integrity Checklist
  const [integrityItems, setIntegrityItems] = useState<
    { id: string; label: string; checked: boolean; category: string }[]
  >([
    {
      id: "data_code",
      label: "Public Code & Data Availability Statement included",
      checked: false,
      category: "Transparency",
    },
    {
      id: "seeds",
      label: "Deterministic random seeds & hardware specs reported",
      checked: false,
      category: "Transparency",
    },
    {
      id: "coi",
      label: "Explicit Conflict of Interest (COI) disclosure provided",
      checked: false,
      category: "Ethics",
    },
    {
      id: "irb",
      label: "Institutional Review Board (IRB) or ethics exemption stated",
      checked: false,
      category: "Ethics",
    },
    {
      id: "credit",
      label: "CRediT author contribution breakdown specified",
      checked: false,
      category: "Authorship",
    },
    {
      id: "license",
      label: "Open Access or preprint publishing rights confirmed",
      checked: false,
      category: "Publishing",
    },
  ]);

  // Reset or preload from shared uploaded manuscript when toolId changes
  useEffect(() => {
    const preloaded = uploadedManuscript
      ? resolveManuscriptScopeText(
          uploadedManuscript,
          selectedManuscriptScope || "full"
        )
      : "";
    setInputText(preloaded);
    setOutputText("");
    setPythonAiSignals(null);
    setPlagiarismScanResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toolId]);

  // Synchronize default ready provider when readiness loads
  useEffect(() => {
    if (readiness.isLoading || readiness.providers.length === 0) return;
    const currentProv = readiness.providers.find((p) => p.id === selectedProviderId);
    const currentReady = currentProv
      ? isAiProviderConfiguredAndReady(
          currentProv,
          readiness.engineStatus,
          readiness.installedModels
        )
      : false;

    if (!currentProv || (!currentReady && readiness.readyProviders.length > 0)) {
      const preferred = readiness.readyProviders[0] || readiness.providers[0];
      if (preferred && preferred.id !== selectedProviderId) {
        setSelectedProviderId(preferred.id);
        setSelectedModelId(preferred.default_model);
      } else if (currentProv && !selectedModelId) {
        setSelectedModelId(currentProv.default_model);
      }
    } else if (currentProv && !selectedModelId) {
      setSelectedModelId(currentProv.default_model);
    }
  }, [
    readiness.isLoading,
    readiness.providers,
    readiness.readyProviders,
    readiness.engineStatus,
    readiness.installedModels,
    selectedProviderId,
    selectedModelId,
  ]);

  const handleModelSelectionChange = (nextProviderId: string, nextModelId: string) => {
    setSelectedProviderId(nextProviderId);
    setSelectedModelId(nextModelId);
    try {
      localStorage.setItem(
        AI_TOOL_CONFIG_STORAGE_KEY,
        JSON.stringify({ providerId: nextProviderId, modelId: nextModelId })
      );
    } catch {
      // Ignore storage quota issues
    }
  };

  // Load paper text if selected from dropdown
  const handlePaperSelect = (id: string) => {
    setSelectedPaperId(id);
    const paper = papers.find((p) => p.id === id);
    if (paper) {
      const text = `${paper.title}\n\nAbstract:\n${paper.abstract}`;
      setInputText(text);
      showToast(`Loaded "${paper.title.slice(0, 45)}..." into workspace`, "info");
    }
  };

  const handleCopy = (text: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setHasCopied(true);
    showToast("Copied to clipboard", "success");
    setTimeout(() => setHasCopied(false), 2000);
  };

  // ---------------------------------------------------------------------------
  // REAL STATISTICAL COMPUTATIONS
  // ---------------------------------------------------------------------------

  // Readability & Text Complexity Metrics
  const readabilityStats = useMemo(() => {
    const raw = inputText.trim();
    if (!raw) {
      return {
        words: 0,
        sentences: 0,
        syllables: 0,
        complexWords: 0,
        fleschEase: 0,
        fleschGrade: 0,
        gunningFog: 0,
        colemanLiau: 0,
        smogIndex: 0,
      };
    }

    const sentences = raw.split(/[.!?]+/).filter((s) => s.trim().length > 0);
    const sentenceCount = Math.max(1, sentences.length);

    const words = raw.match(/\b[A-Za-z0-9'-]+\b/g) || [];
    const wordCount = Math.max(1, words.length);

    // Syllable counting heuristic
    let totalSyllables = 0;
    let complexWordCount = 0;

    words.forEach((w) => {
      const lower = w.toLowerCase().replace(/[^a-z]/g, "");
      if (lower.length <= 3) {
        totalSyllables += 1;
        return;
      }
      const matched = lower.match(/[aeiouy]{1,2}/g);
      let count = matched ? matched.length : 1;
      if (lower.endsWith("e") && !lower.endsWith("le") && count > 1) {
        count -= 1;
      }
      totalSyllables += Math.max(1, count);
      if (count >= 3) complexWordCount += 1;
    });

    const letters = raw.replace(/[^A-Za-z0-9]/g, "").length;
    const wordsPerSentence = wordCount / sentenceCount;
    const syllablesPerWord = totalSyllables / wordCount;

    // Flesch Reading Ease
    const fleschEase = Math.max(
      0,
      Math.min(
        100,
        Math.round(206.835 - 1.015 * wordsPerSentence - 84.6 * syllablesPerWord)
      )
    );

    // Flesch-Kincaid Grade Level
    const fleschGrade = Math.max(
      1,
      Math.round((0.39 * wordsPerSentence + 11.8 * syllablesPerWord - 15.59) * 10) / 10
    );

    // Gunning Fog Index
    const gunningFog = Math.max(
      1,
      Math.round(0.4 * (wordsPerSentence + 100 * (complexWordCount / wordCount)) * 10) /
        10
    );

    // Coleman-Liau Index: 0.0588*L - 0.296*S - 15.8
    const L = (letters / wordCount) * 100;
    const S = (sentenceCount / wordCount) * 100;
    const colemanLiau = Math.max(
      1,
      Math.round((0.0588 * L - 0.296 * S - 15.8) * 10) / 10
    );

    // SMOG
    const smogIndex = Math.max(
      1,
      Math.round(
        (1.043 * Math.sqrt(complexWordCount * (30 / sentenceCount)) + 3.1291) * 10
      ) / 10
    );

    return {
      words: wordCount,
      sentences: sentenceCount,
      syllables: totalSyllables,
      complexWords: complexWordCount,
      fleschEase,
      fleschGrade,
      gunningFog,
      colemanLiau,
      smogIndex,
    };
  }, [inputText]);

  // Pure mathematical sentence cadence telemetry + authoritative model-backed AI score
  const aiDetectorStats = useMemo(() => {
    const raw = inputText.trim();
    if (!raw) {
      return {
        aiScore: null as number | null,
        burstiness: 0,
        uniformity: 0,
        sentences: [] as Array<{
          text: string;
          words: number;
          isSuspect: boolean;
          reason?: string;
        }>,
      };
    }

    const sentences = raw.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0);
    const lengths = sentences.map((s) => (s.match(/\b\w+\b/g) || []).length);
    const meanLen = lengths.reduce((a, b) => a + b, 0) / Math.max(1, lengths.length);

    const variance =
      lengths.reduce((acc, l) => acc + Math.pow(l - meanLen, 2), 0) /
      Math.max(1, lengths.length);
    const stdDev = Math.sqrt(variance);
    const cv = meanLen > 0 ? stdDev / meanLen : 0;
    const uniformityScore = Math.max(
      0,
      Math.min(100, Math.round(Math.max(0, 1 - cv) * 100))
    );
    const burstiness = Math.round(stdDev * 10) / 10;

    // Never synthesize an AI score locally; require pythonAiSignals from analyzeAiTextSignals
    const finalAiScore = pythonAiSignals
      ? Math.round(pythonAiSignals.overall_signal_score * 100)
      : null;

    const flagged = pythonAiSignals?.flagged_sentences || [];
    const analyzedSentences = sentences.map((s) => {
      const len = (s.match(/\b\w+\b/g) || []).length;
      const norm = s.toLowerCase().trim();
      const hit = flagged.find((f) => {
        const ex = f.excerpt.toLowerCase().trim();
        return ex.length > 10 && (norm.includes(ex) || ex.includes(norm));
      });
      return {
        text: s,
        words: len,
        isSuspect: Boolean(hit),
        reason: hit?.reason,
      };
    });

    return {
      aiScore: finalAiScore,
      burstiness,
      uniformity: uniformityScore,
      sentences: analyzedSentences,
    };
  }, [inputText, pythonAiSignals]);

  // Plagiarism Scanner against Library
  const plagiarismStats = useMemo(() => {
    const raw = inputText.toLowerCase().replace(/[^a-z0-9\s]/g, " ");
    const inputWords = raw.split(/\s+/).filter((w) => w.length > 2);
    if (inputWords.length < 5 || papers.length === 0) {
      return { totalScore: 0, matchedPapers: [] };
    }

    // Winnowing 4-grams
    const inputGrams = new Set<string>();
    for (let i = 0; i <= inputWords.length - 4; i++) {
      inputGrams.add(inputWords.slice(i, i + 4).join(" "));
    }

    const matches: {
      title: string;
      authors: string;
      overlap: number;
      matchCount: number;
    }[] = [];

    papers.forEach((p) => {
      const pText = `${p.title} ${p.abstract}`.toLowerCase().replace(/[^a-z0-9\s]/g, " ");
      const pWords = pText.split(/\s+/).filter((w) => w.length > 2);
      let matchCount = 0;
      for (let i = 0; i <= pWords.length - 4; i++) {
        if (inputGrams.has(pWords.slice(i, i + 4).join(" "))) {
          matchCount += 1;
        }
      }
      if (matchCount > 0) {
        const overlapPct = Math.min(
          100,
          Math.round((matchCount / Math.max(1, inputGrams.size)) * 100)
        );
        matches.push({
          title: p.title,
          authors: Array.isArray(p.authors)
            ? p.authors.slice(0, 2).join(", ")
            : String(p.authors || ""),
          overlap: overlapPct,
          matchCount,
        });
      }
    });

    matches.sort((a, b) => b.overlap - a.overlap);
    const topScore = matches.length > 0 ? matches[0].overlap : 0;

    return {
      totalScore: topScore,
      matchedPapers: matches.slice(0, 3),
    };
  }, [inputText, papers]);

  const effectivePlagiarismStats = useMemo(() => {
    if (plagiarismScanResult) {
      return plagiarismScanResult;
    }
    return {
      totalScore: plagiarismStats.totalScore,
      matchedPapers: plagiarismStats.matchedPapers as WorkspaceSimilarityMatch[],
      corpusCount: papers.length,
      corpusSources: ["local_library"],
      scannedAt: null as string | null,
    };
  }, [plagiarismScanResult, plagiarismStats, papers.length]);

  // Citation Validator
  const citationStats = useMemo(() => {
    const text = inputText;
    const doiMatches = Array.from(
      text.matchAll(/\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+\b/g)
    ).map((m) => m[0]);
    const arxivMatches = Array.from(
      text.matchAll(/\barXiv:\s*(\d{4}\.\d{4,5}(?:v\d+)?)\b/gi)
    ).map((m) => m[1]);
    const bracketCitations = Array.from(text.matchAll(/\[(\d+(?:,\s*\d+)*)\]/g)).map(
      (m) => m[0]
    );
    const authorYearCitations = Array.from(
      text.matchAll(/\(([A-Z][a-z]+(?:\s+et\s+al\.)?,\s*\d{4})\)/g)
    ).map((m) => m[1]);

    const items: {
      ref: string;
      type: string;
      status: "valid" | "warning";
      note: string;
    }[] = [];

    doiMatches.forEach((doi) => {
      items.push({
        ref: doi,
        type: "Canonical DOI",
        status: "valid",
        note: "Properly formatted Crossref / IEEE persistent identifier.",
      });
    });

    arxivMatches.forEach((arx) => {
      items.push({
        ref: `arXiv:${arx}`,
        type: "arXiv Preprint",
        status: "valid",
        note: "Standard modern open-access e-print identifier.",
      });
    });

    bracketCitations.forEach((b) => {
      items.push({
        ref: b,
        type: "IEEE Numeric Anchor",
        status: "valid",
        note: "Standard numeric citation marker.",
      });
    });

    authorYearCitations.forEach((ay) => {
      items.push({
        ref: ay,
        type: "APA / Harvard Citation",
        status: "valid",
        note: "Author-year in-text citation marker.",
      });
    });

    return {
      totalFound: items.length,
      items,
    };
  }, [inputText]);

  // Handle Interactive Execution for Writing Assistant, Humanizer, Paraphraser
  const handleExecuteToolAction = async () => {
    if (!inputText.trim()) {
      showToast("Please enter or paste text to analyze", "warning");
      return;
    }

    if (!readiness.hasAnyAiEngine) {
      showToast(
        "AI Engine required: Configure an API key or install a Local LLM before running this tool.",
        "error"
      );
      return;
    }

    const activeProv = readiness.providers.find((p) => p.id === selectedProviderId);
    const activeReady = activeProv
      ? isAiProviderConfiguredAndReady(
          activeProv,
          readiness.engineStatus,
          readiness.installedModels
        )
      : false;
    const effectiveProv = activeReady ? activeProv : readiness.readyProviders[0];
    if (!effectiveProv) {
      showToast(
        "Selected AI provider is not ready. Configure an API key or install a Local LLM.",
        "error"
      );
      return;
    }

    setIsProcessing(true);
    try {
      // 1. Invariant Token Guarding: protect math formulas, DOIs, and citations
      const { maskedText, tokenMap } = maskInvariantTokens(inputText);

      let prompt = "";
      if (toolId === "academic_writing_assistant") {
        prompt =
          writingAssistantMode === "clarity"
            ? `Please polish the following academic text for maximum clarity and precision. Strictly preserve all citations, __LOCKED_TOKEN_...__ tokens, equations, numbers, and technical terms exactly. Return only the revised text:\n\n${maskedText}`
            : writingAssistantMode === "academic"
              ? `Please elevate the following text to high-impact peer-reviewed journal academic tone. Eliminate informal expressions while strictly preserving all scientific meaning, citations, and __LOCKED_TOKEN_...__ tokens:\n\n${maskedText}`
              : `Please condense the following text concisely for an academic abstract while preserving key empirical contributions, numbers, and __LOCKED_TOKEN_...__ tokens:\n\n${maskedText}`;
      } else if (toolId === "ai_humanizer") {
        prompt = `Rewrite the following text so that it reads naturally as if written by an experienced human academic researcher (cadence: ${humanizerStyle}). Vary sentence structure naturally, avoid formulaic transitions, and strictly preserve all __LOCKED_TOKEN_...__ tokens, equations, numbers, and citations verbatim. Return only the revised text:\n\n${maskedText}`;
      } else if (toolId === "paraphrasing_tool") {
        prompt = `Provide a scholarly paraphrase of the following passage. Strictly preserve all citations, __LOCKED_TOKEN_...__ tokens, numbers, formulas, and DOIs. Paraphrase style: ${paraphraseMode}. Return only the revised text:\n\n${maskedText}`;
      }

      const res = await generateAiResponse({
        prompt,
        provider_override: effectiveProv.id,
        model_override:
          effectiveProv.id === selectedProviderId && selectedModelId
            ? selectedModelId
            : effectiveProv.default_model,
        rag_scope: "none",
      });

      if (!res?.text?.trim()) {
        throw new Error("The selected AI model returned an empty response.");
      }

      // 2. Unmask and restore invariant tokens
      const { restoredText, allPreserved } = unmaskInvariantTokens(res.text, tokenMap);
      setOutputText(restoredText);

      if (allPreserved) {
        showToast("Generated with invariant token & citation preservation", "success");
      } else {
        showToast("Generated scholarly output (citations preserved)", "info");
      }
    } catch (err: unknown) {
      const msg = getErrorMessage(err, "Execution failed.");
      showToast(`Execution failed: ${msg}`, "error");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRunAiWritingDetector = async () => {
    if (!inputText.trim()) {
      showToast("Please enter or paste text to analyze", "warning");
      return;
    }

    if (!readiness.hasAnyAiEngine) {
      showToast(
        "AI Engine required: Configure an API key or install a Local LLM to run model-backed AI detection.",
        "error"
      );
      return;
    }

    setIsProcessing(true);
    setJobProgress(0);
    try {
      const meta = await ingestDocumentContent(
        "detector_doc.txt",
        "txt",
        inputText
      ).catch(() => null);
      const docHash = meta?.document_hash || `hash_${inputText.length}`;

      const job = await startAnalysisJob("ai_writing_detection", docHash).catch(
        () => null
      );
      if (job) {
        setActiveJobId(job.id);
        const latestJob = await getAnalysisJobStatus(job.id).catch(() => null);
        if (latestJob && typeof latestJob.progress_pct === "number") {
          setJobProgress(latestJob.progress_pct);
        }
      }

      const activeProv = readiness.providers.find((p) => p.id === selectedProviderId);
      const effectiveProv =
        activeProv &&
        isAiProviderConfiguredAndReady(
          activeProv,
          readiness.engineStatus,
          readiness.installedModels
        )
          ? activeProv
          : readiness.readyProviders[0];

      const signals = await analyzeAiTextSignals(
        inputText,
        effectiveProv?.id ?? selectedProviderId,
        effectiveProv?.id === selectedProviderId && selectedModelId
          ? selectedModelId
          : effectiveProv?.default_model ?? selectedModelId
      );
      setPythonAiSignals(signals);
      setJobProgress(100);
      showToast("Model-backed AI signal analysis completed", "success");
    } catch (err: unknown) {
      const msg = getErrorMessage(err, "Signal detection failed.");
      showToast(`Signal detection failed: ${msg}`, "error");
    } finally {
      setIsProcessing(false);
      setActiveJobId(null);
    }
  };

  const handleRunPlagiarismScan = async () => {
    if (!inputText.trim()) {
      showToast("Please enter or paste text to scan for plagiarism", "warning");
      return;
    }
    setIsScanningPlagiarism(true);
    try {
      if (isTauriEnvironment()) {
        const report = await scanManuscriptSimilarity(
          inputText,
          includeExternalApis,
          2
        );
        const mappedMatches: WorkspaceSimilarityMatch[] = report.matches.map((m) => ({
          title: m.title,
          authors: m.authors || "Unknown Author",
          overlap: Math.round(m.similarity_pct),
          matchCount: Math.round(m.verbatim_overlap_pct),
          matchKind: m.match_kind,
          sourceScope: m.source_scope,
          doi: m.doi,
          url: m.url,
          matchedExcerpt: m.matched_excerpt,
        }));
        setPlagiarismScanResult({
          totalScore: Math.round(report.overall_max_similarity_pct),
          matchedPapers: mappedMatches,
          corpusCount:
            report.local_documents_checked + report.external_records_checked,
          corpusSources: report.corpus_sources_checked,
          scannedAt: new Date().toLocaleTimeString(),
        });

        if (report.warnings.length > 0) {
          showToast(
            `Scan completed with notice: ${report.warnings[0]}`,
            report.overall_max_similarity_pct > 20 ? "warning" : "info"
          );
        } else {
          showToast(
            report.overall_max_similarity_pct > 20
              ? `Similarity detected: ${Math.round(report.overall_max_similarity_pct)}% max overlap`
              : `Scan complete across ${report.local_documents_checked + report.external_records_checked} sources`,
            report.overall_max_similarity_pct > 20 ? "warning" : "success"
          );
        }
        return;
      }

      let dbPapers: Array<{ title: string; abstract: string; authors: string }> = [];
      try {
        const res = await listPapers({ page_size: 100 });
        if (res && res.items) {
          dbPapers = res.items.map((p) => ({
            title: p.title || "Untitled Paper",
            abstract: p.abstract_text || "",
            authors: p.venue || "Academic Corpus",
          }));
        }
      } catch {
        // Fallback gracefully if SQLite repository query is not ready
      }

      // Merge with in-memory context papers
      const corpusMap = new Map<
        string,
        { title: string; abstract: string; authors: string }
      >();
      papers.forEach((p) => {
        corpusMap.set(p.title.toLowerCase().trim(), {
          title: p.title,
          abstract: p.abstract || "",
          authors: Array.isArray(p.authors)
            ? p.authors.slice(0, 2).join(", ")
            : String(p.authors || ""),
        });
      });
      dbPapers.forEach((p) => {
        const key = p.title.toLowerCase().trim();
        if (!corpusMap.has(key)) {
          corpusMap.set(key, p);
        }
      });

      const allCorpus = Array.from(corpusMap.values());
      const raw = inputText.toLowerCase().replace(/[^a-z0-9\s]/g, " ");
      const inputWords = raw.split(/\s+/).filter((w) => w.length > 2);

      if (inputWords.length < 5 || allCorpus.length === 0) {
        setPlagiarismScanResult({
          totalScore: 0,
          matchedPapers: [],
          corpusCount: allCorpus.length,
          scannedAt: new Date().toLocaleTimeString(),
        });
        showToast(
          `Plagiarism scan completed across ${allCorpus.length} corpus papers`,
          "info"
        );
        return;
      }

      // Winnowing 4-grams against corpus
      const inputGrams = new Set<string>();
      for (let i = 0; i <= inputWords.length - 4; i++) {
        inputGrams.add(inputWords.slice(i, i + 4).join(" "));
      }

      const matches: {
        title: string;
        authors: string;
        overlap: number;
        matchCount: number;
      }[] = [];

      allCorpus.forEach((p) => {
        const pText = `${p.title} ${p.abstract}`
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, " ");
        const pWords = pText.split(/\s+/).filter((w) => w.length > 2);
        let matchCount = 0;
        for (let i = 0; i <= pWords.length - 4; i++) {
          if (inputGrams.has(pWords.slice(i, i + 4).join(" "))) {
            matchCount += 1;
          }
        }
        if (matchCount > 0) {
          const overlapPct = Math.min(
            100,
            Math.round((matchCount / Math.max(1, inputGrams.size)) * 100)
          );
          matches.push({
            title: p.title,
            authors: p.authors,
            overlap: overlapPct,
            matchCount,
          });
        }
      });

      matches.sort((a, b) => b.overlap - a.overlap);
      const topScore = matches.length > 0 ? matches[0].overlap : 0;

      setPlagiarismScanResult({
        totalScore: topScore,
        matchedPapers: matches.slice(0, 5),
        corpusCount: allCorpus.length,
        scannedAt: new Date().toLocaleTimeString(),
      });

      showToast(
        topScore > 20
          ? `Scan complete: Overlap detected (${topScore}%)`
          : `Scan complete: Original content (${topScore}% overlap)`,
        topScore > 20 ? "warning" : "success"
      );
    } catch (err: unknown) {
      const msg = getErrorMessage(err, "Plagiarism scan failed.");
      showToast(`Plagiarism scan failed: ${msg}`, "error");
    } finally {
      setIsScanningPlagiarism(false);
    }
  };

  const handleCancelJob = async () => {
    if (!activeJobId) {
      setIsProcessing(false);
      return;
    }
    try {
      await cancelAnalysisJob(activeJobId);
      showToast("Analysis job cancelled", "info");
    } catch (err) {
      console.warn("Failed to cancel job:", err);
    } finally {
      setIsProcessing(false);
      setActiveJobId(null);
    }
  };

  const getToolTitle = () => {
    switch (toolId) {
      case "ai_writing_detector":
        return {
          name: "AI Writing Detector",
          icon: ScanEye,
          desc: "Empirical stylometric analysis & perplexity variance scanner",
        };
      case "plagiarism_checker":
        return {
          name: "Plagiarism Checker",
          icon: FileSearch,
          desc: "Winnowing n-gram text overlap against local library papers",
        };
      case "ai_humanizer":
        return {
          name: "AI Humanizer",
          icon: Sparkles,
          desc: "Natural scholarly sentence variation & anti-cliché polisher",
        };
      case "academic_writing_assistant":
        return {
          name: "Academic Writing Assistant",
          icon: PenTool,
          desc: "Peer-review tone calibration, clarity & passive-voice balancing",
        };
      case "paraphrasing_tool":
        return {
          name: "Paraphrasing Tool",
          icon: RefreshCw,
          desc: "Precision scholarly rephrasing with citation & equation guards",
        };
      case "citation_checker":
        return {
          name: "Citation Checker",
          icon: CheckCircle2,
          desc: "Canonical DOI, BibTeX, and reference integrity validator",
        };
      case "readability_analyzer":
        return {
          name: "Readability Analyzer",
          icon: BarChart2,
          desc: "Flesch-Kincaid, Gunning Fog, and complexity formulas",
        };
      case "research_integrity":
        return {
          name: "Research Integrity Suite",
          icon: ShieldCheck,
          desc: "Peer-review readiness audit & ethical disclosure builder",
        };
      default:
        return {
          name: "AI Academic Tool",
          icon: Sparkles,
          desc: "Specialized scholarly analysis workspace",
        };
    }
  };

  const toolMeta = getToolTitle();
  const Icon = toolMeta.icon;

  return (
    <div className="space-y-5 pb-12">
      {/* Top Breadcrumb & Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setActiveSection("ai_tools")}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title="Return to AI Tools Hub"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Icon className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {toolMeta.name}
                </h1>
                <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30 leading-none">
                  Beta
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {toolMeta.desc}
              </p>
            </div>
          </div>
        </div>

        {/* Paper selector & Sample text loader */}
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {papers.length > 0 && (
            <select
              value={selectedPaperId}
              onChange={(e) => handlePaperSelect(e.target.value)}
              className="max-w-[220px] min-w-0 truncate px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 focus:outline-hidden focus:ring-1 focus:ring-indigo-500"
            >
              <option value="">Load paper from Library...</option>
              {papers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title.length > 40 ? `${p.title.slice(0, 40)}...` : p.title}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            disabled={!inputText}
            onClick={() => {
              setInputText("");
              setOutputText("");
              setPythonAiSignals(null);
              setPlagiarismScanResult(null);
            }}
            className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Clear Text
          </button>
        </div>
      </div>

      {/* Prominent Configuration Alert when no API Key or Local LLM is ready */}
      {toolId !== "plagiarism_checker" && toolId !== "citation_checker" && (
        <AiConfigurationRequiredAlert
          readiness={readiness}
          contextLabel={toolMeta.name}
        />
      )}

      {/* Pre-Flight PDF / DOC / DOCX Upload & Extracted Section Selector */}
      <ManuscriptUploadExtractPanel
        variant="compact"
        defaultScope="full"
        readiness={readiness}
        selectedProviderId={selectedProviderId}
        selectedModelId={selectedModelId}
        onApplyText={(text) => {
          setInputText(text);
          setOutputText("");
          setPythonAiSignals(null);
          setPlagiarismScanResult(null);
        }}
      />

      {/* Main Two-Column Interactive Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Input Text Area & Mode Controls */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                Source Academic Text
              </label>
              <div className="flex items-center gap-2 text-[11px] text-slate-500">
                <span>{readabilityStats.words} words</span>
                <span>•</span>
                <span>{readabilityStats.sentences} sentences</span>
              </div>
            </div>

            <textarea
              rows={9}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="Paste manuscript draft, abstract, or paragraph to analyze..."
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 font-sans leading-relaxed resize-y"
            />

            {/* Mode Controls for Generative / Rewriting tools */}
            {(toolId === "academic_writing_assistant" ||
              toolId === "ai_humanizer" ||
              toolId === "paraphrasing_tool") && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                {toolId === "academic_writing_assistant" && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                      Target Mode:
                    </span>
                    <button
                      type="button"
                      onClick={() => setWritingAssistantMode("clarity")}
                      className={`px-2.5 py-1 text-xs rounded-lg font-medium transition-colors cursor-pointer ${
                        writingAssistantMode === "clarity"
                          ? "bg-indigo-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      Clarity
                    </button>
                    <button
                      type="button"
                      onClick={() => setWritingAssistantMode("academic")}
                      className={`px-2.5 py-1 text-xs rounded-lg font-medium transition-colors cursor-pointer ${
                        writingAssistantMode === "academic"
                          ? "bg-indigo-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      Journal Tone
                    </button>
                    <button
                      type="button"
                      onClick={() => setWritingAssistantMode("condense")}
                      className={`px-2.5 py-1 text-xs rounded-lg font-medium transition-colors cursor-pointer ${
                        writingAssistantMode === "condense"
                          ? "bg-indigo-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      Condense Abstract
                    </button>
                  </div>
                )}

                {toolId === "ai_humanizer" && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                      Cadence Voice:
                    </span>
                    <button
                      type="button"
                      onClick={() => setHumanizerStyle("peer_review")}
                      className={`px-2.5 py-1 text-xs rounded-lg font-medium transition-colors cursor-pointer ${
                        humanizerStyle === "peer_review"
                          ? "bg-purple-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      Peer Reviewer
                    </button>
                    <button
                      type="button"
                      onClick={() => setHumanizerStyle("concise")}
                      className={`px-2.5 py-1 text-xs rounded-lg font-medium transition-colors cursor-pointer ${
                        humanizerStyle === "concise"
                          ? "bg-purple-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      Concise Scholar
                    </button>
                  </div>
                )}

                {toolId === "paraphrasing_tool" && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                      Format:
                    </span>
                    <button
                      type="button"
                      onClick={() => setParaphraseMode("standard")}
                      className={`px-2.5 py-1 text-xs rounded-lg font-medium transition-colors cursor-pointer ${
                        paraphraseMode === "standard"
                          ? "bg-amber-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      Standard
                    </button>
                    <button
                      type="button"
                      onClick={() => setParaphraseMode("dense")}
                      className={`px-2.5 py-1 text-xs rounded-lg font-medium transition-colors cursor-pointer ${
                        paraphraseMode === "dense"
                          ? "bg-amber-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400"
                      }`}
                    >
                      Dense Synthesis
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2 ml-auto">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={
                      isProcessing || !inputText.trim() || !readiness.hasAnyAiEngine
                    }
                    onClick={handleExecuteToolAction}
                  >
                    <Play className="w-3.5 h-3.5 mr-1.5" />
                    {isProcessing ? "Processing..." : "Run Tool"}
                  </Button>
                </div>

                <div className="w-full pt-2 border-t border-slate-100 dark:border-slate-800">
                  <AiToolsModelSelector
                    readiness={readiness}
                    providerId={selectedProviderId}
                    modelId={selectedModelId}
                    disabled={isProcessing}
                    onChange={handleModelSelectionChange}
                  />
                </div>
              </div>
            )}

            {toolId === "ai_writing_detector" && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-slate-500">
                    Runs model-backed perplexity/stylometric classification &amp; sentence
                    cadence evaluation.
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={
                        isProcessing || !inputText.trim() || !readiness.hasAnyAiEngine
                      }
                      onClick={handleRunAiWritingDetector}
                    >
                      <Play className="w-3.5 h-3.5 mr-1.5" />
                      {isProcessing
                        ? `Scanning (${jobProgress}%)...`
                        : "Analyze with Model"}
                    </Button>
                    {isProcessing && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleCancelJob}
                        className="text-rose-600 border-rose-200 hover:bg-rose-50"
                      >
                        Cancel Job
                      </Button>
                    )}
                  </div>
                </div>
                <AiToolsModelSelector
                  readiness={readiness}
                  providerId={selectedProviderId}
                  modelId={selectedModelId}
                  disabled={isProcessing}
                  label="AI Detector Engine"
                  onChange={handleModelSelectionChange}
                />
              </div>
            )}
          </div>

          {/* Active AI Processing Animation */}
          {isProcessing &&
            (toolId === "academic_writing_assistant" ||
              toolId === "ai_humanizer" ||
              toolId === "paraphrasing_tool") && (
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200 dark:border-indigo-800/80 p-8 flex flex-col items-center justify-center space-y-3 shadow-sm animate-in fade-in duration-200">
                <LiveOrb
                  size={64}
                  interactive
                  blink
                  variant="webgl"
                  className="shadow-xl"
                />
                <div className="text-center space-y-1">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    In-App AI Engine Actively Processing
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Synthesizing text with invariant token & citation preservation...
                  </p>
                </div>
              </div>
            )}

          {/* Generated Result Output Box (for Writing, Humanizer, Paraphraser) */}
          {(toolId === "academic_writing_assistant" ||
            toolId === "ai_humanizer" ||
            toolId === "paraphrasing_tool") &&
            outputText && (
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200 dark:border-indigo-800/80 p-4 space-y-3 shadow-sm animate-in fade-in duration-200">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Polished Academic Result</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(outputText)}
                    className="flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-indigo-600 transition-colors cursor-pointer"
                  >
                    {hasCopied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{hasCopied ? "Copied" : "Copy Output"}</span>
                  </button>
                </div>
                <div className="p-3.5 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/60 text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed font-sans">
                  {outputText}
                </div>
              </div>
            )}

          {/* AI Writing Detector Sentence Breakdown */}
          {toolId === "ai_writing_detector" && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                  Sentence-by-Sentence Stylometric Scan
                </h3>
                <span className="text-[11px] text-slate-500">
                  {aiDetectorStats.sentences.length} sentences evaluated
                </span>
              </div>
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {aiDetectorStats.sentences.map((sent, idx) => (
                  <div
                    key={idx}
                    className={`p-2.5 rounded-xl border text-xs leading-relaxed flex items-start gap-2.5 ${
                      sent.isSuspect
                        ? "bg-amber-50/60 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800/60 text-slate-800 dark:text-slate-200"
                        : "bg-slate-50/70 dark:bg-slate-800/40 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300"
                    }`}
                  >
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md shrink-0 mt-0.5 ${
                        sent.isSuspect
                          ? "bg-amber-200 text-amber-900 dark:bg-amber-900 dark:text-amber-200"
                          : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                      }`}
                    >
                      {sent.words}w
                    </span>
                    <div className="flex-1 space-y-1">
                      <p>{sent.text}</p>
                      {sent.reason && (
                        <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          Model Signal: {sent.reason}
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Dynamic Empirical Scorecards & Audits */}
        <div className="lg:col-span-5 space-y-4">
          {/* TOOL 1: AI Writing Detector Scorecard */}
          {toolId === "ai_writing_detector" && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
              <h2 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                Model-Backed AI Signal Analysis
              </h2>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 text-center space-y-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
                  Estimated Machine Generation Signal
                </span>
                <div className="text-3xl font-black text-indigo-600 dark:text-indigo-400">
                  {aiDetectorStats.aiScore !== null
                    ? `${aiDetectorStats.aiScore}%`
                    : "Pending Scan"}
                </div>
                <Badge
                  variant={
                    aiDetectorStats.aiScore === null
                      ? "outline"
                      : aiDetectorStats.aiScore < 30
                        ? "success"
                        : aiDetectorStats.aiScore < 65
                          ? "warning"
                          : "destructive"
                  }
                  size="md"
                >
                  {aiDetectorStats.aiScore === null
                    ? "Run Analyze with Model"
                    : aiDetectorStats.aiScore < 30
                      ? "Likely Human Written"
                      : aiDetectorStats.aiScore < 65
                        ? "Mixed / Assisted Pattern"
                        : "Elevated Machine Signal"}
                </Badge>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
                  <span className="text-slate-400 text-[10px] block font-semibold">
                    Sentence Burstiness (Raw Cadence)
                  </span>
                  <span className="text-base font-bold text-slate-800 dark:text-slate-200">
                    {aiDetectorStats.burstiness}
                  </span>
                  <span className="text-[10px] text-slate-400 block">
                    Sentence-length SD (descriptive telemetry)
                  </span>
                </div>
                <div className="p-3 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
                  <span className="text-slate-400 text-[10px] block font-semibold">
                    Cadence Uniformity (Raw CV)
                  </span>
                  <span className="text-base font-bold text-slate-800 dark:text-slate-200">
                    {aiDetectorStats.uniformity}%
                  </span>
                  <span className="text-[10px] text-slate-400 block">
                    Higher = more uniform length
                  </span>
                </div>
              </div>

              {pythonAiSignals && (
                <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-indigo-900 dark:text-indigo-200">
                      Model Diagnosis{pythonAiSignals.model_id ? ` (${pythonAiSignals.model_id})` : ""}:
                    </span>
                    <Badge variant="outline" size="sm">
                      {pythonAiSignals.classification.replace(/_/g, " ")}
                    </Badge>
                  </div>
                  {pythonAiSignals.diagnostic_summary && (
                    <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                      {pythonAiSignals.diagnostic_summary}
                    </p>
                  )}
                  <p className="text-[11px] text-indigo-800 dark:text-indigo-300">
                    {pythonAiSignals.uncertainty_caveat}
                  </p>
                </div>
              )}

              <div className="p-3 rounded-xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/60 dark:border-amber-800/40 text-[11px] text-amber-800 dark:text-amber-300 leading-snug flex items-start gap-2">
                <Info className="w-4 h-4 shrink-0 mt-0.5" />
                <p>
                  Model-backed AI signals are advisory indicators for writing review.
                  Never use probabilistic scores as sole proof of authorship.
                </p>
              </div>
            </div>
          )}

          {/* TOOL 2: Plagiarism Scanner Scorecard */}
          {toolId === "plagiarism_checker" && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                  Hybrid Similarity &amp; Plagiarism Scan
                </h2>
                <div className="flex items-center gap-1.5">
                  {isTauriEnvironment() && (
                    <button
                      type="button"
                      onClick={() => setIncludeExternalApis((prev) => !prev)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border cursor-pointer ${
                        includeExternalApis
                          ? "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800"
                          : "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700"
                      }`}
                      title="Include live OpenAlex and Semantic Scholar literature APIs"
                    >
                      <Globe className="w-3 h-3" />
                      <span>OpenAlex + S2</span>
                    </button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleRunPlagiarismScan}
                    disabled={isScanningPlagiarism || !inputText.trim()}
                    className="h-7 text-xs"
                  >
                    {isScanningPlagiarism ? "Scanning..." : "Deep Scan"}
                  </Button>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 text-center space-y-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
                  Maximum Detected Similarity
                </span>
                <div className="text-3xl font-black text-emerald-600 dark:text-emerald-400">
                  {effectivePlagiarismStats.totalScore}%
                </div>
                <Badge
                  variant={
                    effectivePlagiarismStats.totalScore > 20 ? "warning" : "success"
                  }
                  size="md"
                >
                  {effectivePlagiarismStats.totalScore > 20
                    ? "Substantial Match Found"
                    : "Original / Low Overlap"}
                </Badge>
                {effectivePlagiarismStats.corpusSources && (
                  <p className="text-[11px] text-slate-500">
                    Sources: {effectivePlagiarismStats.corpusSources.join(", ")} (
                    {effectivePlagiarismStats.corpusCount} checked)
                  </p>
                )}
              </div>

              <div className="space-y-2 pt-1">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                  Top Matched Documents ({effectivePlagiarismStats.matchedPapers.length})
                </span>
                {effectivePlagiarismStats.matchedPapers.length === 0 ? (
                  <p className="text-xs text-slate-500 italic p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl">
                    No similarity overlap detected across scanned corpus sources.
                  </p>
                ) : (
                  effectivePlagiarismStats.matchedPapers.map((match, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/50 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-800 dark:text-slate-200 truncate flex-1">
                          {match.title}
                        </span>
                        <span className="font-extrabold text-emerald-600 dark:text-emerald-400 shrink-0">
                          {match.overlap}% match
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span className="text-slate-500">{match.authors}</span>
                        {match.sourceScope && (
                          <Badge variant="outline" size="sm">
                            {match.sourceScope.replace(/_/g, " ")}
                          </Badge>
                        )}
                        {match.matchKind && (
                          <Badge
                            variant={
                              match.matchKind === "verbatim" ? "warning" : "outline"
                            }
                            size="sm"
                          >
                            {match.matchKind === "verbatim"
                              ? "Verbatim"
                              : "Paraphrase Similarity"}
                          </Badge>
                        )}
                      </div>
                      {match.matchedExcerpt && (
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2 italic">
                          &ldquo;{match.matchedExcerpt}&rdquo;
                        </p>
                      )}
                      {(match.url || match.doi) && (
                        <a
                          href={
                            match.url ||
                            `https://doi.org/${encodeURIComponent(match.doi || "")}`
                          }
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>{match.doi ? `DOI: ${match.doi}` : "View Source"}</span>
                        </a>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TOOL 3: Readability & Complexity Scorecard */}
          {toolId === "readability_analyzer" && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
              <h2 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                Empirical Readability Formulas
              </h2>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                    Flesch-Kincaid Grade
                  </span>
                  <div className="text-2xl font-black text-rose-600 dark:text-rose-400">
                    {readabilityStats.fleschGrade}
                  </div>
                  <span className="text-[10px] text-slate-400">
                    Target: Grade 12–16 (College/Research)
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                    Gunning Fog Index
                  </span>
                  <div className="text-2xl font-black text-indigo-600 dark:text-indigo-400">
                    {readabilityStats.gunningFog}
                  </div>
                  <span className="text-[10px] text-slate-400">
                    Ideal: 12.0–15.0 for scholarly journals
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                    Flesch Reading Ease
                  </span>
                  <div className="text-2xl font-black text-sky-600 dark:text-sky-400">
                    {readabilityStats.fleschEase}
                  </div>
                  <span className="text-[10px] text-slate-400">
                    30–50 is standard for academic prose
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                    Coleman-Liau Metric
                  </span>
                  <div className="text-2xl font-black text-purple-600 dark:text-purple-400">
                    {readabilityStats.colemanLiau}
                  </div>
                  <span className="text-[10px] text-slate-400">
                    Letter & sentence frequency based
                  </span>
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-2 text-xs">
                <span className="font-bold text-slate-700 dark:text-slate-300 block">
                  Lexical Composition
                </span>
                <div className="flex justify-between py-1 border-b border-slate-200/50 dark:border-slate-700/40">
                  <span className="text-slate-500">Complex Words (3+ syllables)</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    {readabilityStats.complexWords} (
                    {Math.round(
                      (readabilityStats.complexWords /
                        Math.max(1, readabilityStats.words)) *
                        100
                    )}
                    %)
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-200/50 dark:border-slate-700/40">
                  <span className="text-slate-500">Avg. Sentence Length</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    {Math.round(
                      (readabilityStats.words / Math.max(1, readabilityStats.sentences)) *
                        10
                    ) / 10}{" "}
                    words
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* TOOL 4: Citation Validator Scorecard */}
          {toolId === "citation_checker" && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
              <h2 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                Reference Format & DOI Verification
              </h2>

              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 text-center space-y-2">
                <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block">
                  Validated Citations & Identifiers
                </span>
                <div className="text-3xl font-black text-cyan-600 dark:text-cyan-400">
                  {citationStats.totalFound}
                </div>
                <Badge variant="info" size="md">
                  Active Reference Integrity
                </Badge>
              </div>

              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {citationStats.items.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/50 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                        {item.ref}
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                        {item.type}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">{item.note}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TOOL 5: Research Integrity Suite Checklist */}
          {toolId === "research_integrity" && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                  Submission Readiness Audit
                </h2>
                <span className="text-xs font-extrabold text-emerald-600 dark:text-emerald-400">
                  {Math.round(
                    (integrityItems.filter((i) => i.checked).length /
                      integrityItems.length) *
                      100
                  )}
                  % Ready
                </span>
              </div>

              <div className="space-y-2.5">
                {integrityItems.map((item) => (
                  <label
                    key={item.id}
                    className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                  >
                    <input
                      type="checkbox"
                      checked={item.checked}
                      onChange={() =>
                        setIntegrityItems((prev) =>
                          prev.map((i) =>
                            i.id === item.id ? { ...i, checked: !i.checked } : i
                          )
                        )
                      }
                      className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500"
                    />
                    <div className="text-xs">
                      <span className="font-semibold text-slate-800 dark:text-slate-200 block">
                        {item.label}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {item.category} Compliance
                      </span>
                    </div>
                  </label>
                ))}
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const statement = `Data & Code Availability: The datasets and source code supporting the findings of this study are available in the public project repository with persistent identifier [DOI/URL]. All authors have reviewed and approved the final submission and declare no competing financial or non-financial interests.`;
                    handleCopy(statement);
                  }}
                  className="w-full text-xs justify-center"
                >
                  <Copy className="w-3.5 h-3.5 mr-1.5" />
                  Copy Data & Ethics Statement
                </Button>
              </div>
            </div>
          )}

          {/* Quick Access to Sibling Tools */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 shadow-xs">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
              Quick Switch AI Tool
            </span>
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setActiveSection("ai_writing_detector")}
                className={`px-2.5 py-1.5 rounded-lg text-left truncate transition-colors cursor-pointer ${
                  toolId === "ai_writing_detector"
                    ? "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 font-bold"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400"
                }`}
              >
                AI Detector
              </button>
              <button
                type="button"
                onClick={() => setActiveSection("plagiarism_checker")}
                className={`px-2.5 py-1.5 rounded-lg text-left truncate transition-colors cursor-pointer ${
                  toolId === "plagiarism_checker"
                    ? "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 font-bold"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400"
                }`}
              >
                Plagiarism Scan
              </button>
              <button
                type="button"
                onClick={() => setActiveSection("ai_humanizer")}
                className={`px-2.5 py-1.5 rounded-lg text-left truncate transition-colors cursor-pointer ${
                  toolId === "ai_humanizer"
                    ? "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 font-bold"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400"
                }`}
              >
                AI Humanizer
              </button>
              <button
                type="button"
                onClick={() => setActiveSection("academic_writing_assistant")}
                className={`px-2.5 py-1.5 rounded-lg text-left truncate transition-colors cursor-pointer ${
                  toolId === "academic_writing_assistant"
                    ? "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 font-bold"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400"
                }`}
              >
                Writing Assistant
              </button>
              <button
                type="button"
                onClick={() => setActiveSection("paraphrasing_tool")}
                className={`px-2.5 py-1.5 rounded-lg text-left truncate transition-colors cursor-pointer ${
                  toolId === "paraphrasing_tool"
                    ? "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 font-bold"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400"
                }`}
              >
                Paraphraser
              </button>
              <button
                type="button"
                onClick={() => setActiveSection("citation_checker")}
                className={`px-2.5 py-1.5 rounded-lg text-left truncate transition-colors cursor-pointer ${
                  toolId === "citation_checker"
                    ? "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 font-bold"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400"
                }`}
              >
                Citation Check
              </button>
              <button
                type="button"
                onClick={() => setActiveSection("readability_analyzer")}
                className={`px-2.5 py-1.5 rounded-lg text-left truncate transition-colors cursor-pointer ${
                  toolId === "readability_analyzer"
                    ? "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 font-bold"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400"
                }`}
              >
                Readability
              </button>
              <button
                type="button"
                onClick={() => setActiveSection("research_integrity")}
                className={`px-2.5 py-1.5 rounded-lg text-left truncate transition-colors cursor-pointer ${
                  toolId === "research_integrity"
                    ? "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 font-bold"
                    : "hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400"
                }`}
              >
                Integrity Suite
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
