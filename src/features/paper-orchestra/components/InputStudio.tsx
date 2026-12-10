import React, { useMemo, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  FileCode2,
  FlaskConical,
  Globe,
  ImagePlus,
  LayoutTemplate,
  Play,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { Badge } from "../../../components/ui/Badge";
import { searchAcademicSources } from "../../../lib/desktop-api";
import type { NormalizedWork } from "../../../lib/desktop-api/types";
import type { Paper } from "../../../types/domain";
import type {
  TemplateDescriptor,
  UploadedFigureInput,
} from "../../../types/pipeline";

interface GroundingPaperItem {
  key: string;
  title: string;
  authors: string[];
  year: number | null;
  venue: string;
  abstractText: string;
  source: string;
}

interface InputStudioProps {
  ideaMarkdown: string;
  experimentalLogMarkdown: string;
  uploadedFigures: UploadedFigureInput[];
  libraryPapers?: Paper[];
  activeTemplate?: TemplateDescriptor | null;
  defaultModel: string;
  isRunningUpstream: boolean;
  isStartingPipeline: boolean;
  onIdeaChange: (val: string) => void;
  onExperimentalLogChange: (val: string) => void;
  onFiguresChange: (figs: UploadedFigureInput[]) => void;
  onRunUpstream: (params: {
    topic: string;
    seedContext: string;
    modelName: string;
    maxIterations: number;
    runExperiments: boolean;
  }) => Promise<void>;
  onBeginWriting: () => void;
  onOpenTemplateSelector?: () => void;
}

export const InputStudio: React.FC<InputStudioProps> = ({
  ideaMarkdown,
  experimentalLogMarkdown,
  uploadedFigures,
  libraryPapers = [],
  activeTemplate = null,
  defaultModel,
  isRunningUpstream,
  isStartingPipeline,
  onIdeaChange,
  onExperimentalLogChange,
  onFiguresChange,
  onRunUpstream,
  onBeginWriting,
  onOpenTemplateSelector,
}) => {
  const [papersPickerOpen, setPapersPickerOpen] = useState(false);
  const [paperSourceMode, setPaperSourceMode] = useState<"library" | "online">("library");
  const [libraryFilter, setLibraryFilter] = useState("");
  const [onlineQuery, setOnlineQuery] = useState("");
  const [onlineResults, setOnlineResults] = useState<GroundingPaperItem[]>([]);
  const [isSearchingOnline, setIsSearchingOnline] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});

  const [upstreamOpen, setUpstreamOpen] = useState(false);
  const [topic, setTopic] = useState("");
  const [seedContext, setSeedContext] = useState("");
  const [iterations, setIterations] = useState(2);
  const [runExperiments, setRunExperiments] = useState(true);
  const [isDraggingFigs, setIsDraggingFigs] = useState(false);

  const normalizedLibrary: GroundingPaperItem[] = useMemo(
    () =>
      libraryPapers.map((p) => ({
        key: `lib:${p.id}`,
        title: p.title,
        authors: p.authors,
        year: p.year || null,
        venue: p.venue || p.sourceName,
        abstractText: p.abstract,
        source: p.sourceName || "Library",
      })),
    [libraryPapers]
  );

  const visibleLibrary = useMemo(() => {
    const q = libraryFilter.trim().toLowerCase();
    if (!q) return normalizedLibrary;
    return normalizedLibrary.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.venue.toLowerCase().includes(q) ||
        p.authors.join(" ").toLowerCase().includes(q)
    );
  }, [normalizedLibrary, libraryFilter]);

  const activePool = paperSourceMode === "library" ? visibleLibrary : onlineResults;
  const allCombinedByKey = useMemo(() => {
    const map = new Map<string, GroundingPaperItem>();
    for (const p of normalizedLibrary) map.set(p.key, p);
    for (const p of onlineResults) map.set(p.key, p);
    return map;
  }, [normalizedLibrary, onlineResults]);

  const selectedItems = useMemo(
    () =>
      Object.entries(selectedKeys)
        .filter(([, checked]) => checked)
        .map(([k]) => allCombinedByKey.get(k))
        .filter((item): item is GroundingPaperItem => Boolean(item)),
    [selectedKeys, allCombinedByKey]
  );

  const handleSearchOnline = async () => {
    const q = onlineQuery.trim();
    if (!q) return;
    setIsSearchingOnline(true);
    setSearchError(null);
    try {
      const resp = await searchAcademicSources({
        query: q,
        providers: ["openalex", "semantic_scholar", "arxiv", "crossref", "europe_pmc"],
        page: 1,
        page_size: 12,
      });
      const mapped: GroundingPaperItem[] = (resp.works ?? []).map(
        (w: NormalizedWork, idx: number) => ({
          key: `web:${w.id || w.clean_title_key || idx}`,
          title: w.title,
          authors: (w.authors ?? []).map((a) => a.name),
          year: w.publication_year ?? null,
          venue: w.venue || w.provider_id,
          abstractText: w.abstract_text ?? "",
          source: w.provider_id,
        })
      );
      setOnlineResults(mapped);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSearchingOnline(false);
    }
  };

  const togglePaperSelection = (key: string) => {
    setSelectedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const formatSelectedContext = (items: GroundingPaperItem[]): string =>
    items
      .map((p, idx) => {
        const authorsStr = p.authors.slice(0, 3).join(", ");
        const yearStr = p.year ? ` (${p.year})` : "";
        return `${idx + 1}. **${p.title}**${yearStr} — ${authorsStr || "Unknown"} [${p.venue}]\n   Abstract: ${p.abstractText || "N/A"}`;
      })
      .join("\n\n");

  const handleSeedUpstreamFromSelected = () => {
    if (selectedItems.length === 0) return;
    const contextBlock = formatSelectedContext(selectedItems);
    if (!topic.trim()) {
      setTopic(`Research extension grounded in ${selectedItems[0].title}`);
    }
    setSeedContext(contextBlock);
    setUpstreamOpen(true);
  };

  const handleAppendSelectedToIdea = () => {
    if (selectedItems.length === 0) return;
    const block = `\n\n## Grounded Reference Papers Selected from Workspace\n\n${formatSelectedContext(selectedItems)}\n`;
    onIdeaChange(`${ideaMarkdown.trimEnd()}${block}`.trimStart());
  };

  const handleMarkdownUpload = async (
    file: File | undefined,
    setter: (val: string) => void
  ) => {
    if (!file) return;
    const text = await file.text();
    setter(text);
  };

  const handleAddFigureFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const additions: UploadedFigureInput[] = [];
    for (const file of Array.from(files)) {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = "";
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      additions.push({
        filename: file.name,
        caption: `User uploaded visual (${file.name.replace(/\.[^.]+$/, "")})`,
        base64_data: btoa(binary),
        source_path: null,
      });
    }
    onFiguresChange([...uploadedFigures, ...additions]);
  };

  const updateFigureCaption = (idx: number, caption: string) => {
    const next = [...uploadedFigures];
    next[idx] = { ...next[idx], caption };
    onFiguresChange(next);
  };

  const removeFigure = (idx: number) => {
    onFiguresChange(uploadedFigures.filter((_, i) => i !== idx));
  };

  const canBegin =
    ideaMarkdown.trim().length > 0 && experimentalLogMarkdown.trim().length > 0;

  return (
    <div className="flex flex-col gap-5 p-6 max-w-6xl mx-auto w-full">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-semibold tracking-tight">
              Input Studio — Source Manuscript Specification
            </h1>
            {activeTemplate &&
              (onOpenTemplateSelector ? (
                <button
                  type="button"
                  onClick={onOpenTemplateSelector}
                  title="Inspect and switch LaTeX venue template"
                  className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                >
                  <Badge
                    variant="primary"
                    size="sm"
                    className="hover:bg-indigo-100 dark:hover:bg-indigo-900/60"
                  >
                    Target: {activeTemplate.label} ({activeTemplate.column_layout})
                  </Badge>
                </button>
              ) : (
                <Badge variant="primary" size="sm">
                  Target: {activeTemplate.label} ({activeTemplate.column_layout})
                </Badge>
              ))}
            {onOpenTemplateSelector && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={onOpenTemplateSelector}
              >
                <LayoutTemplate className="w-3.5 h-3.5" />
                Explore Templates
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Select a target conference/journal template, pick source papers from your Library or online search, or load an example preset and launch PaperOrchestra.
          </p>
        </div>
        <Button
          variant="primary"
          size="md"
          disabled={!canBegin || isRunningUpstream}
          isLoading={isStartingPipeline}
          onClick={onBeginWriting}
        >
          <Play className="w-4 h-4" />
          Begin Writing
        </Button>
      </div>

      {/* Collapsible Library & Online Paper Picker */}
      <section className="rounded-xl border border-border bg-card overflow-hidden">
        <button
          type="button"
          onClick={() => setPapersPickerOpen((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-muted/40 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2 flex-wrap">
            <BookOpen className="w-4 h-4 text-primary" />
            <span className="text-sm font-medium">
              Select Source Papers (Software Library &amp; Online Academic Search)
            </span>
            <Badge variant="outline" size="sm">
              {libraryPapers.length} in Library
            </Badge>
            {selectedItems.length > 0 && (
              <Badge variant="success" size="sm">
                {selectedItems.length} selected
              </Badge>
            )}
          </div>
          {papersPickerOpen ? (
            <ChevronUp className="w-4 h-4 text-muted-foreground" />
          ) : (
            <ChevronDown className="w-4 h-4 text-muted-foreground" />
          )}
        </button>

        {papersPickerOpen && (
          <div className="px-4 pb-4 pt-3 border-t border-border flex flex-col gap-3 bg-background/40">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1.5">
                <Button
                  size="xs"
                  variant={paperSourceMode === "library" ? "primary" : "outline"}
                  onClick={() => setPaperSourceMode("library")}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  In This Software ({libraryPapers.length})
                </Button>
                <Button
                  size="xs"
                  variant={paperSourceMode === "online" ? "primary" : "outline"}
                  onClick={() => setPaperSourceMode("online")}
                >
                  <Globe className="w-3.5 h-3.5" />
                  Search Internet ({onlineResults.length})
                </Button>
              </div>

              {selectedItems.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={handleAppendSelectedToIdea}
                  >
                    Append {selectedItems.length} to idea.md
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    onClick={handleSeedUpstreamFromSelected}
                  >
                    Seed Upstream Research
                  </Button>
                </div>
              )}
            </div>

            {paperSourceMode === "library" ? (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={libraryFilter}
                  onChange={(e) => setLibraryFilter(e.target.value)}
                  placeholder="Filter papers stored in My Library by title, author, or venue..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-md border border-border bg-background text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </div>
            ) : (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={onlineQuery}
                  onChange={(e) => setOnlineQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSearchOnline();
                  }}
                  placeholder="Search OpenAlex, Semantic Scholar, arXiv, Crossref & Europe PMC..."
                  className="flex-1 rounded-md border border-border bg-background px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                />
                <Button
                  size="xs"
                  variant="primary"
                  isLoading={isSearchingOnline}
                  disabled={!onlineQuery.trim()}
                  onClick={handleSearchOnline}
                >
                  <Search className="w-3.5 h-3.5" />
                  Search Papers
                </Button>
              </div>
            )}

            {searchError && (
              <div className="text-xs text-rose-500 bg-rose-500/10 border border-rose-500/30 rounded-md px-3 py-2">
                {searchError}
              </div>
            )}

            <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
              {activePool.length === 0 ? (
                <div className="text-xs text-muted-foreground py-5 text-center border border-dashed border-border rounded-lg">
                  {paperSourceMode === "library"
                    ? "No papers match inside your local Library yet. Switch to Search Internet or Discover Papers to fetch papers."
                    : "Enter a query above to search live scholarly databases."}
                </div>
              ) : (
                activePool.map((item) => {
                  const checked = !!selectedKeys[item.key];
                  return (
                    <label
                      key={item.key}
                      className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-xs cursor-pointer transition-colors ${
                        checked
                          ? "border-primary bg-primary/5"
                          : "border-border bg-card hover:bg-muted/30"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePaperSelection(item.key)}
                        className="mt-0.5"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-foreground leading-snug">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5 truncate">
                          {item.authors.slice(0, 3).join(", ") || "Unknown authors"}
                          {item.year ? ` • ${item.year}` : ""} • {item.venue}
                        </div>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        )}
      </section>

      {/* Collapsible Upstream "Infinity Research" Loop Drawer */}
      <section className="rounded-xl border border-border bg-card overflow-hidden">
        <button
          type="button"
          onClick={() => setUpstreamOpen((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-muted/40 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-primary" />
            <span className="text-sm font-medium">
              Upstream &ldquo;Infinity Research&rdquo; Hypothesis &amp; Experiment Loop
            </span>
            <Badge variant="outline" size="sm">
              Optional Autonomous Hook
            </Badge>
          </div>
          {upstreamOpen ? (
            <ChevronUp className="w-4 h-4 text-muted-foreground" />
          ) : (
            <ChevronDown className="w-4 h-4 text-muted-foreground" />
          )}
        </button>

        {upstreamOpen && (
          <div className="px-4 pb-4 pt-2 border-t border-border flex flex-col gap-3 bg-background/40">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <label className="flex flex-col gap-1">
                <span className="font-medium text-muted-foreground">Research Topic / Goal</span>
                <input
                  type="text"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="e.g., Adaptive Token Pruning under Spectral Continuity Constraints"
                  className="rounded-md border border-border bg-background px-3 py-2 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </label>
              <div className="flex items-end gap-4">
                <label className="flex flex-col gap-1 w-32">
                  <span className="font-medium text-muted-foreground">Iterations</span>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={iterations}
                    onChange={(e) => setIterations(Number(e.target.value) || 1)}
                    className="rounded-md border border-border bg-background px-2.5 py-2 text-xs"
                  />
                </label>
                <label className="flex items-center gap-2 pb-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={runExperiments}
                    onChange={(e) => setRunExperiments(e.target.checked)}
                  />
                  <span>Execute Python sandbox experiments</span>
                </label>
              </div>
            </div>

            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium text-muted-foreground">Seed Constraints &amp; Baselines</span>
              <textarea
                rows={3}
                value={seedContext}
                onChange={(e) => setSeedContext(e.target.value)}
                placeholder="Optional starter equations, synthetic dataset dimensions, or hypotheses to test empirically..."
                className="rounded-md border border-border bg-background px-3 py-2 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-ring"
              />
            </label>

            <div className="flex justify-end">
              <Button
                variant="secondary"
                size="sm"
                disabled={!topic.trim()}
                isLoading={isRunningUpstream}
                onClick={() =>
                  onRunUpstream({
                    topic,
                    seedContext,
                    modelName: defaultModel,
                    maxIterations: iterations,
                    runExperiments,
                  })
                }
              >
                <FileCode2 className="w-3.5 h-3.5" />
                Generate Idea &amp; Empirical Log
              </Button>
            </div>
          </div>
        )}
      </section>

      {/* Two-Column Markdown Editors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-border bg-card p-3.5 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">Research Idea (`idea.md`)</span>
            <label className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline cursor-pointer">
              <Upload className="w-3 h-3" />
              Import .md
              <input
                type="file"
                accept=".md,.txt"
                className="hidden"
                onChange={(e) => handleMarkdownUpload(e.target.files?.[0], onIdeaChange)}
              />
            </label>
          </div>
          <textarea
            rows={16}
            value={ideaMarkdown}
            onChange={(e) => onIdeaChange(e.target.value)}
            placeholder="# Method Idea&#10;Describe problem motivation, equations, architecture components, and expected contributions..."
            className="w-full rounded-lg border border-border bg-background p-3 text-xs font-mono leading-relaxed focus:outline-none focus:ring-1 focus:ring-ring resize-y"
          />
        </div>

        <div className="rounded-xl border border-border bg-card p-3.5 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold">
              Experimental Log (`experimental_log.md`)
            </span>
            <label className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline cursor-pointer">
              <Upload className="w-3 h-3" />
              Import .md
              <input
                type="file"
                accept=".md,.txt"
                className="hidden"
                onChange={(e) =>
                  handleMarkdownUpload(e.target.files?.[0], onExperimentalLogChange)
                }
              />
            </label>
          </div>
          <textarea
            rows={16}
            value={experimentalLogMarkdown}
            onChange={(e) => onExperimentalLogChange(e.target.value)}
            placeholder="# Experimental Log&#10;Paste exact datasets, baselines, hyperparameters, accuracy tables, ablations, and hardware metrics..."
            className="w-full rounded-lg border border-border bg-background p-3 text-xs font-mono leading-relaxed focus:outline-none focus:ring-1 focus:ring-ring resize-y"
          />
        </div>
      </div>

      {/* Unified Figure Uploader */}
      <section className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-xs font-semibold">
              User Figures (`latex_writeup/figures/info.json`)
            </h3>
            <p className="text-[11px] text-muted-foreground">
              PNG, JPG, or PDF figures uploaded here are always preserved alongside generated PaperBanana visuals.
            </p>
          </div>
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted cursor-pointer">
            <ImagePlus className="w-3.5 h-3.5" />
            Add Figures
            <input
              type="file"
              multiple
              accept=".png,.jpg,.jpeg,.pdf"
              className="hidden"
              onChange={(e) => handleAddFigureFiles(e.target.files)}
            />
          </label>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFigs(true);
          }}
          onDragLeave={() => setIsDraggingFigs(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingFigs(false);
            handleAddFigureFiles(e.dataTransfer.files);
          }}
          className={`rounded-lg border-2 border-dashed p-4 transition-colors ${
            isDraggingFigs
              ? "border-primary bg-primary/5"
              : "border-border bg-background/50"
          }`}
        >
          {uploadedFigures.length === 0 ? (
            <div className="text-center text-xs text-muted-foreground py-3">
              Drag and drop PNG, JPG, or PDF figures here, or click Add Figures.
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {uploadedFigures.map((fig, idx) => (
                <div
                  key={`${fig.filename}-${idx}`}
                  className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-lg border border-border bg-card p-2.5"
                >
                  {fig.base64_data && /\.(png|jpe?g)$/i.test(fig.filename) ? (
                    <img
                      src={`data:image/png;base64,${fig.base64_data}`}
                      alt={fig.filename}
                      className="w-20 h-14 object-contain rounded border border-border bg-white shrink-0"
                    />
                  ) : (
                    <div className="w-20 h-14 flex items-center justify-center rounded border border-border bg-muted text-[10px] font-mono shrink-0">
                      {fig.filename.split(".").pop()?.toUpperCase()}
                    </div>
                  )}
                  <div className="flex-1 flex flex-col gap-1 min-w-0">
                    <span className="text-xs font-mono font-medium truncate">
                      {fig.filename}
                    </span>
                    <input
                      type="text"
                      value={fig.caption}
                      onChange={(e) => updateFigureCaption(idx, e.target.value)}
                      placeholder="Enter publication caption..."
                      className="w-full rounded border border-border bg-background px-2.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                  </div>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => removeFigure(idx)}
                    aria-label={`Remove ${fig.filename}`}
                  >
                    <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
