import React, { useState, useMemo, useEffect } from "react";
import { useApp } from "../../context/AppContext";
import { NavSection } from "../../types/domain";
import {
  Cpu,
  ScanEye,
  FileSearch,
  PenTool,
  RefreshCw,
  CheckCircle2,
  BarChart2,
  ShieldCheck,
  Search,
  ArrowRight,
  Check,
  Zap,
  Settings,
  HardDrive,
} from "lucide-react";
import { Badge } from "../../components/ui/Badge";
import { Button } from "../../components/ui/Button";
import { InAppModelManagerModal } from "./components/InAppModelManagerModal";
import { AiConfigurationRequiredAlert } from "./components/AiConfigurationRequiredAlert";
import { ManuscriptUploadExtractPanel } from "./components/ManuscriptUploadExtractPanel";
import { useAiToolReadiness } from "./useAiToolReadiness";
import {
  getAiEngineStatus,
  getHardwareProfile,
  type LocalAiStatus,
  type HardwareProfile,
} from "../../lib/desktop-api";

export type AiToolCategory = "all" | "detection" | "writing" | "quality" | "citation";

export interface AiToolMetadata {
  id: NavSection;
  name: string;
  category: "detection" | "writing" | "quality" | "citation";
  categoryLabel: string;
  shortDescription: string;
  icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
  iconBg: string;
  mainUseCase: string;
  statusLabel: string;
  statusType: "success" | "primary" | "warning" | "info";
  features: string[];
}

export const AI_TOOLS_REGISTRY: AiToolMetadata[] = [
  {
    id: "ai_writing_detector",
    name: "AI Writing Detector",
    category: "detection",
    categoryLabel: "Detection and Verification",
    shortDescription:
      "Stylometric analysis evaluating perplexity variance, sentence length uniformity, and lexical burstiness.",
    icon: ScanEye,
    iconColor: "text-foreground",
    iconBg: "bg-surface-muted border-border",
    mainUseCase:
      "Screen draft manuscripts or student submissions for machine generation signatures without external data leakage.",
    statusLabel: "API key or local LLM",
    statusType: "success",
    features: [
      "Dual-model / zero-shot signals",
      "LLM diagnostic explanation",
      "Sentence burstiness",
      "Uncertainty caveats",
    ],
  },
  {
    id: "plagiarism_checker",
    name: "Plagiarism Checker",
    category: "detection",
    categoryLabel: "Detection and Verification",
    shortDescription:
      "Winnowing n-gram fingerprint comparison against your saved library papers and open academic reference corpus.",
    icon: FileSearch,
    iconColor: "text-foreground",
    iconBg: "bg-surface-muted border-border",
    mainUseCase:
      "Detect unquoted verbatim text, missing citation anchors, and accidental duplication against your private paper library.",
    statusLabel: "Library corpus active",
    statusType: "success",
    features: [
      "Winnowing fingerprints",
      "Exact phrase matching",
      "Local paper library index",
      "Quote exclusion",
    ],
  },
  {
    id: "ai_humanizer",
    name: "AI Humanizer",
    category: "writing",
    categoryLabel: "Writing and Editing",
    shortDescription:
      "Restructures repetitive phrasing and monotonous sentence structures into clear academic prose with invariant token guarding.",
    icon: Zap,
    iconColor: "text-foreground",
    iconBg: "bg-surface-muted border-border",
    mainUseCase:
      "Improve synthesized drafts for readability and varied syntax while preserving citations and equations. Not intended to bypass AI detectors.",
    statusLabel: "Connected LLM",
    statusType: "primary",
    features: [
      "Sentence length variation",
      "Transition smoothing",
      "Cliché filtering",
      "Peer review voice",
    ],
  },
  {
    id: "academic_writing_assistant",
    name: "Academic Writing Assistant",
    category: "writing",
    categoryLabel: "Writing and Editing",
    shortDescription:
      "Context-aware academic rewriting, active/passive voice balancing, and scientific terminology calibration.",
    icon: PenTool,
    iconColor: "text-foreground",
    iconBg: "bg-surface-muted border-border",
    mainUseCase:
      "Polish manuscript sections (Abstract, Methodology, Discussion) for journal submission.",
    statusLabel: "Local / Ollama ready",
    statusType: "primary",
    features: [
      "Clarity and precision",
      "Journal tone calibration",
      "Passive voice balancer",
      "Formula and citation guard",
    ],
  },
  {
    id: "paraphrasing_tool",
    name: "Paraphrasing Tool",
    category: "writing",
    categoryLabel: "Writing and Editing",
    shortDescription:
      "Scholarly rephrasing with verbatim preservation of equations, numbers, author citations, and canonical DOIs.",
    icon: RefreshCw,
    iconColor: "text-foreground",
    iconBg: "bg-surface-muted border-border",
    mainUseCase:
      "Express related work and technical background concepts with alternative phrasing without altering scientific meaning.",
    statusLabel: "Precision engine",
    statusType: "success",
    features: [
      "Citation locking",
      "Mathematical symbol guard",
      "Multi-variation output",
      "Dense synthesis mode",
    ],
  },
  {
    id: "citation_checker",
    name: "Citation Checker",
    category: "citation",
    categoryLabel: "Citation and References",
    shortDescription:
      "Validates canonical DOIs, cross-checks BibTeX keys, detects broken references, and standardizes IEEE/APA formats.",
    icon: CheckCircle2,
    iconColor: "text-foreground",
    iconBg: "bg-surface-muted border-border",
    mainUseCase:
      "Check reference integrity and catch broken links, missing publication years, or unreferenced citations before submission.",
    statusLabel: "Crossref validator",
    statusType: "info",
    features: [
      "DOI resolution check",
      "BibTeX syntax validation",
      "IEEE / APA formatting",
      "Missing citation detection",
    ],
  },
  {
    id: "readability_analyzer",
    name: "Readability Analyzer",
    category: "quality",
    categoryLabel: "Academic Quality",
    shortDescription:
      "Empirical metrics computing Flesch-Kincaid Grade Level, Gunning Fog Index, SMOG index, and lexical diversity.",
    icon: BarChart2,
    iconColor: "text-foreground",
    iconBg: "bg-surface-muted border-border",
    mainUseCase:
      "Evaluate manuscript readability and sentence complexity against target journal reading level distributions.",
    statusLabel: "Local algorithm",
    statusType: "success",
    features: [
      "Flesch Reading Ease",
      "Gunning Fog Index",
      "Coleman-Liau Metric",
      "Syllable and polysyllabic counts",
    ],
  },
  {
    id: "research_integrity",
    name: "Research Integrity",
    category: "quality",
    categoryLabel: "Academic Quality",
    shortDescription:
      "Peer-review readiness audit, methodology transparency checklist, and data availability statement builder.",
    icon: ShieldCheck,
    iconColor: "text-foreground",
    iconBg: "bg-surface-muted border-border",
    mainUseCase:
      "Verify publishing ethics disclosures, conflict-of-interest statements, and open science transparency sections.",
    statusLabel: "Audit checklist",
    statusType: "info",
    features: [
      "Preprint and OA check",
      "Data availability builder",
      "COI disclosures",
      "Submission readiness audit",
    ],
  },
];

export const AiToolsHubView: React.FC = () => {
  const { setActiveSection, uploadedManuscript } = useApp();
  const readiness = useAiToolReadiness();
  const [selectedCategory, setSelectedCategory] = useState<AiToolCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [isModelModalOpen, setIsModelModalOpen] = useState(false);
  const [engineStatus, setEngineStatus] = useState<LocalAiStatus>({
    is_running: false,
    port: 11435,
    active_model: null,
    endpoint: "http://127.0.0.1:11435",
  });
  const [hardware, setHardware] = useState<HardwareProfile | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [status, hw] = await Promise.all([
          getAiEngineStatus(),
          getHardwareProfile(),
        ]);
        setEngineStatus(status);
        setHardware(hw);
      } catch (err) {
        console.error("Failed to query local AI status:", err);
      }
    })();
  }, []);

  const filteredTools = useMemo(() => {
    return AI_TOOLS_REGISTRY.filter((tool) => {
      const matchesCategory =
        selectedCategory === "all" || tool.category === selectedCategory;
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        tool.name.toLowerCase().includes(q) ||
        tool.shortDescription.toLowerCase().includes(q) ||
        tool.mainUseCase.toLowerCase().includes(q) ||
        tool.features.some((f) => f.toLowerCase().includes(q));
      return matchesCategory && matchesSearch;
    });
  }, [selectedCategory, searchQuery]);

  const categories: { id: AiToolCategory; label: string; count: number }[] = [
    { id: "all", label: "All Tools", count: AI_TOOLS_REGISTRY.length },
    {
      id: "detection",
      label: "Detection and Verification",
      count: AI_TOOLS_REGISTRY.filter((t) => t.category === "detection").length,
    },
    {
      id: "writing",
      label: "Writing and Editing",
      count: AI_TOOLS_REGISTRY.filter((t) => t.category === "writing").length,
    },
    {
      id: "quality",
      label: "Academic Quality",
      count: AI_TOOLS_REGISTRY.filter((t) => t.category === "quality").length,
    },
    {
      id: "citation",
      label: "Citation and References",
      count: AI_TOOLS_REGISTRY.filter((t) => t.category === "citation").length,
    },
  ];

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="rounded-xl bg-card p-6 sm:p-8 text-foreground border border-border">
        <div className="max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-md text-xs font-medium bg-surface-muted border border-border text-muted-foreground">
            <Cpu className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>AI Research & Writing Suite</span>
          </div>

          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Professional AI Academic Tools
          </h1>

          <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
            Local-first research writing, similarity detection, readability, and
            citation verification tools calibrated for academic manuscripts.
          </p>

          <div className="pt-2 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
            <div className="flex items-center gap-1.5">
              <Check className="w-4 h-4 text-success" strokeWidth={1.5} />
              <span className="tabular-nums">8 specialized academic tools</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Check className="w-4 h-4 text-success" strokeWidth={1.5} />
              <span>Multi-provider and local LLM support</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Check className="w-4 h-4 text-success" strokeWidth={1.5} />
              <span>Preserves DOIs and equations</span>
            </div>
          </div>
        </div>
      </div>

      {/* Mandatory Configuration Alert when no API Key or Local LLM is ready */}
      <AiConfigurationRequiredAlert
        readiness={readiness}
        contextLabel="AI rewriting, detection, and diagnostic tools"
      />

      {/* Step 1: Pre-Flight Research Paper Upload & Content/Concept Extractor */}
      <ManuscriptUploadExtractPanel variant="hub" readiness={readiness} />

      {/* In-App AI Engine & Model Panel Banner */}
      <div className="p-4 rounded-xl border border-border bg-card flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`p-2.5 rounded-lg border ${engineStatus.is_running
                ? "bg-success-muted text-success border-success/25"
                : "bg-surface-muted text-muted-foreground border-border"
              }`}
          >
            <HardDrive className="w-5 h-5" strokeWidth={1.5} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-semibold text-foreground">
                In-App AI Engine & Model Panel
              </h3>
              <span
                className={`text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-md border ${engineStatus.is_running
                    ? "bg-success-muted text-success border-success/25"
                    : "bg-surface-muted text-muted-foreground border-border"
                  }`}
              >
                {engineStatus.is_running
                  ? `Active: ${engineStatus.active_model || "DeepSeek-R1"}`
                  : "Offline (0 MB RAM used)"}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
              {engineStatus.is_running
                ? `Running on port ${engineStatus.port} with 4-bit KV cache and memory mapping.`
                : hardware
                  ? `System RAM: ${(hardware.total_ram_mb / 1024).toFixed(1)} GB. Suggested: DeepSeek-R1 Distill Qwen 8B or Qwen 2.5 7B.`
                  : "Run quantized open-weight models (DeepSeek-R1, Qwen 2.5, Llama 3.1) locally via the built-in GGUF sidecar."}
            </p>
          </div>
        </div>

        <Button
          variant="primary"
          size="sm"
          onClick={() => setIsModelModalOpen(true)}
          className="shrink-0 text-xs gap-1.5"
        >
          <Settings className="w-3.5 h-3.5 mr-1" strokeWidth={1.5} />
          <span>Open AI model panel</span>
        </Button>
      </div>

      {/* Controls: Search & Category Filters */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        {/* Search input */}
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.5}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search AI tools by name, capability, or use case..."
            className="w-full pl-9 pr-4 py-2 text-xs sm:text-sm rounded-lg border border-input bg-card text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>

        {/* Category Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {categories.map((cat) => {
            const isActive = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer border ${isActive
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card text-muted-foreground hover:text-foreground border-border"
                  }`}
              >
                <span>{cat.label}</span>
                <span
                  className={`text-[11px] px-1.5 py-0.5 rounded-md font-medium tabular-nums ${isActive
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : "bg-surface-muted text-muted-foreground"
                    }`}
                >
                  {cat.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tools Grid */}
      {filteredTools.length === 0 ? (
        <div className="text-center py-16 bg-card rounded-xl border border-dashed border-border space-y-3">
          <Search className="w-8 h-8 text-muted-foreground mx-auto" strokeWidth={1.5} />
          <h2 className="text-sm font-semibold text-foreground">
            No AI tools match &ldquo;{searchQuery}&rdquo;
          </h2>
          <p className="text-xs text-muted-foreground">
            Try adjusting your search query or selecting a different category filter
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setSearchQuery("");
              setSelectedCategory("all");
            }}
          >
            Reset filters
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 xl:grid-cols-2 gap-4">
          {filteredTools.map((tool) => {
            const Icon = tool.icon;
            return (
              <div
                key={tool.id}
                className="group relative bg-card rounded-xl border border-border hover:border-primary/40 p-5 transition-colors flex flex-col justify-between"
              >
                <div className="space-y-4">
                  {/* Top Bar: Icon, Category Badge & Availability Status */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div
                        className={`w-10 h-10 rounded-lg flex items-center justify-center border shrink-0 ${tool.iconBg}`}
                      >
                        <Icon className={`w-4 h-4 ${tool.iconColor}`} />
                      </div>
                      <div>
                        <h2 className="text-base font-semibold text-foreground group-hover:text-primary transition-colors">
                          {tool.name}
                        </h2>
                        <span className="text-xs font-medium text-muted-foreground">
                          {tool.categoryLabel}
                        </span>
                      </div>
                    </div>

                    <Badge variant={tool.statusType} size="sm">
                      {tool.statusLabel}
                    </Badge>
                  </div>

                  {/* Short Description */}
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {tool.shortDescription}
                  </p>

                  {/* Main Use Case Box */}
                  <div className="p-3 rounded-lg bg-surface-muted border border-border-subtle text-xs text-muted-foreground leading-relaxed">
                    <span className="font-medium text-foreground block mb-1">
                      Main use case
                    </span>
                    {tool.mainUseCase}
                  </div>

                  {/* Key Capabilities Pills */}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {tool.features.map((feature) => (
                      <span
                        key={feature}
                        className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-surface-muted text-muted-foreground border border-border"
                      >
                        {feature}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Card Action Footer */}
                <div className="pt-4 mt-4 border-t border-border-subtle flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground truncate max-w-[240px]">
                    {uploadedManuscript
                      ? `Ready with "${uploadedManuscript.file_name}"`
                      : "Ready for manuscript analysis"}
                  </span>

                  <button
                    type="button"
                    onClick={() => setActiveSection(tool.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-primary hover:bg-primary-hover text-primary-foreground transition-colors cursor-pointer"
                  >
                    <span>Open Tool</span>
                    <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* In-App Model Downloader & Sidecar Manager Modal */}
      <InAppModelManagerModal
        isOpen={isModelModalOpen}
        onClose={() => setIsModelModalOpen(false)}
        onStatusChange={(status) => setEngineStatus(status)}
      />
    </div>
  );
};
