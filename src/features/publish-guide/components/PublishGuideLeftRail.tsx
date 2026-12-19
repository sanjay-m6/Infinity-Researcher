import React, { useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  BookmarkCheck,
  FileText,
  Filter,
  Library,
  PanelLeftClose,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { Select } from "../../../components/ui/Select";
import { Switch } from "../../../components/ui/Switch";
import { isTauriEnvironment } from "../../../lib/tauri-bridge";
import type {
  ManuscriptAnalysis,
  PublicationRoute,
  PublicationSearchFilters,
  VenueMonitor,
  VenueRecord,
  VenueType,
} from "../../../lib/desktop-api/publishGuide";
import type { Paper } from "../../../types/domain";
import { formatVenueTypeLabel } from "../publishGuideFormatters";

interface PublishGuideLeftRailProps {
  width: number;
  analyses: ManuscriptAnalysis[];
  selectedAnalysisId: string | null;
  venues: VenueRecord[];
  monitors: VenueMonitor[];
  libraryPapers: Paper[];
  filters: PublicationSearchFilters;
  useAiEnrichment: boolean;
  isAnalyzing: boolean;
  onToggleAiEnrichment: (val: boolean) => void;
  onSelectAnalysis: (analysisId: string) => void;
  onDeleteAnalysis: (analysisId: string) => void;
  onAnalyzeFilePath: (filePath: string) => void;
  onAnalyzeLibraryPaper: (paperId: string) => void;
  onUpdateFilters: (patch: Partial<PublicationSearchFilters>) => void;
  onResetFilters: () => void;
  onOpenVenueDetails: (venueId: string) => void;
  onCollapse: () => void;
  onErrorToast: (msg: string) => void;
}

export const PublishGuideLeftRail: React.FC<PublishGuideLeftRailProps> = ({
  width,
  analyses,
  selectedAnalysisId,
  venues,
  monitors,
  libraryPapers,
  filters,
  useAiEnrichment,
  isAnalyzing,
  onToggleAiEnrichment,
  onSelectAnalysis,
  onDeleteAnalysis,
  onAnalyzeFilePath,
  onAnalyzeLibraryPaper,
  onUpdateFilters,
  onResetFilters,
  onOpenVenueDetails,
  onCollapse,
  onErrorToast,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const savedPapers = libraryPapers.filter((p) => p.isSaved);
  const [selectedLibraryPaperId, setSelectedLibraryPaperId] = useState<string>(
    () => savedPapers[0]?.id ?? ""
  );

  const monitorByVenue = new Map(monitors.map((m) => [m.venue_id, m]));
  const followedVenues = venues.filter((v) => v.is_followed);

  const handleUploadClick = async () => {
    if (isTauriEnvironment()) {
      try {
        const picked = await open({
          multiple: false,
          filters: [
            {
              name: "Manuscripts",
              extensions: ["pdf", "docx", "txt", "md"],
            },
          ],
        });
        if (typeof picked === "string" && picked.trim()) {
          onAnalyzeFilePath(picked);
        }
      } catch (err) {
        onErrorToast(
          err instanceof Error ? err.message : "Failed to open manuscript file picker."
        );
      }
      return;
    }

    fileInputRef.current?.click();
  };

  const handleBrowserFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const fileWithPath = file as File & { path?: string };
    onAnalyzeFilePath(fileWithPath.path || file.name);
  };

  const circuitColor = (venueId: string) => {
    const m = monitorByVenue.get(venueId);
    if (!m) return "bg-surface-muted";
    if (m.circuit_state === "open" || m.status === "error") return "bg-destructive";
    if (m.circuit_state === "half_open" || m.status === "paused") return "bg-warning";
    return "bg-success";
  };

  return (
    <aside
      aria-label="Manuscripts and Venue Filters"
      style={{ width: `${width}px` }}
      className="shrink-0 h-full border-r border-border bg-background/90 dark:bg-surface-muted flex flex-col min-h-0 overflow-hidden"
    >
      {/* Header */}
      <div className="h-11 px-3 border-b border-border flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-info shrink-0" />
          <span className="text-xs font-semibold text-foreground truncate">
            Manuscripts & Filters
          </span>
        </div>
        <button
          type="button"
          onClick={onCollapse}
          aria-label="Collapse left panel"
          title="Collapse left panel"
          className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors cursor-pointer"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* Upload / Analyze Section */}
        <section className="rounded-xl border border-border bg-white dark:bg-card p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-foreground">
              Analyze Paper
            </h2>
            <span className="text-[10px] font-mono text-muted-foreground">.pdf · .docx</span>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt,.md"
            data-testid="publish-guide-file-input"
            onChange={handleBrowserFileChange}
            className="hidden"
          />

          <Button
            type="button"
            size="sm"
            variant="primary"
            isLoading={isAnalyzing}
            onClick={() => void handleUploadClick()}
            className="w-full justify-center bg-primary hover:bg-info text-info-foreground"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload PDF / DOCX</span>
          </Button>

          {savedPapers.length > 0 && (
            <div className="pt-2 border-t border-border-subtle space-y-1.5">
              <label
                htmlFor="pg-library-paper-select"
                className="flex items-center gap-1.5 text-[11px] font-medium text-foreground"
              >
                <Library className="w-3 h-3 text-info" />
                <span>Or pick from My Library</span>
              </label>
              <Select
                id="pg-library-paper-select"
                value={selectedLibraryPaperId || savedPapers[0]?.id || ""}
                onChange={(e) => setSelectedLibraryPaperId(e.target.value)}
                className="text-xs py-1.5"
              >
                {savedPapers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </Select>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={isAnalyzing}
                onClick={() => {
                  const id = selectedLibraryPaperId || savedPapers[0]?.id;
                  if (id) onAnalyzeLibraryPaper(id);
                }}
                className="w-full justify-center"
              >
                Analyze Library Paper
              </Button>
            </div>
          )}

          <div className="pt-1.5 border-t border-border-subtle">
            <Switch
              checked={useAiEnrichment}
              onCheckedChange={onToggleAiEnrichment}
              label="AI Topic Synthesis"
              description="Uses privacy-guarded AI when permitted"
            />
          </div>
        </section>

        {/* Analyzed Manuscripts Selector */}
        <section className="space-y-2">
          <div className="flex items-center justify-between px-0.5">
            <h2 className="text-[11px] font-semibold text-muted-foreground">
              Analyzed Manuscripts ({analyses.length})
            </h2>
          </div>

          {analyses.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
              No manuscripts analyzed yet. Upload a PDF/DOCX or select a library paper.
            </div>
          ) : (
            <div className="space-y-1.5">
              {analyses.map((a) => {
                const isSelected = a.id === selectedAnalysisId;
                return (
                  <div
                    key={a.id}
                    className={`group rounded-xl border p-2.5 transition-colors ${
                      isSelected
                        ? "border-info/40 bg-info-muted"
                        : "border-border bg-white dark:bg-card hover:border-border"
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectAnalysis(a.id)}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <p className="text-xs font-semibold text-foreground truncate">
                          {a.title || a.file_name}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                          <span className="uppercase font-mono">{a.file_type}</span>
                          {a.metrics && (
                            <span>· {a.metrics.word_count.toLocaleString()} words</span>
                          )}
                          {a.requires_ocr && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-warning/15 text-warning border border-warning/30 font-semibold">
                              <AlertTriangle className="w-2.5 h-2.5" />
                              OCR Needed
                            </span>
                          )}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteAnalysis(a.id)}
                        aria-label={`Delete analysis ${a.title || a.file_name}`}
                        title="Delete analysis"
                        className="p-1 rounded text-muted-foreground hover:text-destructive opacity-70 group-hover:opacity-100 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Quick Venue Filters */}
        <section className="rounded-xl border border-border bg-white dark:bg-card p-3 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5 text-info" />
              <h2 className="text-xs font-semibold text-foreground">
                Quick Filters
              </h2>
            </div>
            <button
              type="button"
              onClick={onResetFilters}
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-info cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          </div>

          {/* Venue Type Pills */}
          <div className="space-y-1">
            <span className="text-[11px] font-medium text-muted-foreground">
              Venue Type
            </span>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { value: null, label: "All" },
                  { value: "journal", label: "Journal" },
                  { value: "conference", label: "Conference" },
                  { value: "preprint", label: "Preprint" },
                ] as Array<{ value: VenueType | null; label: string }>
              ).map((opt) => {
                const active = (filters.venue_type ?? null) === opt.value;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => onUpdateFilters({ venue_type: opt.value })}
                    className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                      active
                        ? "bg-primary text-white border-border"
                        : "bg-background text-foreground border-border hover:border-info/40"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Route Select */}
          <Select
            label="Publication Route"
            value={filters.publication_route ?? ""}
            onChange={(e) =>
              onUpdateFilters({
                publication_route: (e.target.value || null) as PublicationRoute | null,
              })
            }
            className="text-xs py-1.5"
          >
            <option value="">All Routes</option>
            <option value="diamond_oa">Diamond OA (No Mandatory Fee)</option>
            <option value="gold_oa">Gold OA</option>
            <option value="hybrid">Hybrid</option>
            <option value="subscription">Subscription</option>
            <option value="green_oa">Green OA</option>
          </Select>

          {/* Country / Region Select */}
          <Select
            label="Country / Region"
            value={filters.country_code ?? ""}
            onChange={(e) =>
              onUpdateFilters({
                country_code: e.target.value || null,
              })
            }
            className="text-xs py-1.5"
          >
            <option value="">All Countries</option>
            <option value="IN">India (IN)</option>
          </Select>

          {/* Max APC Input */}
          <div className="space-y-1">
            <label
              htmlFor="pg-max-apc"
              className="block text-[11px] font-medium text-muted-foreground"
            >
              Max APC (USD)
            </label>
            <input
              id="pg-max-apc"
              type="number"
              min={0}
              step={100}
              placeholder="Any APC (e.g. 0 or 1500)"
              value={filters.max_apc_usd ?? ""}
              onChange={(e) => {
                const val = e.target.value.trim();
                onUpdateFilters({
                  max_apc_usd: val === "" ? null : Number(val),
                });
              }}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-info/40"
            />
          </div>

          {/* Boolean Checkboxes */}
          <div className="space-y-1.5 pt-1 text-xs">
            {(
              [
                { key: "free_to_publish_only", label: "Free to publish only ($0 fee)" },
                { key: "verified_only", label: "Verified registries only" },
                { key: "scopus_verified_only", label: "Scopus verified only" },
                { key: "followed_only", label: "Followed venues only" },
                { key: "has_bundled_template", label: "Has bundled LaTeX template" },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex items-center gap-2 text-foreground cursor-pointer select-none"
              >
                <input
                  type="checkbox"
                  checked={Boolean(filters[item.key])}
                  onChange={(e) => onUpdateFilters({ [item.key]: e.target.checked })}
                  className="rounded border-border text-info focus:ring-info/40"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
        </section>

        {/* Quick Follow List */}
        <section className="space-y-2">
          <div className="flex items-center gap-1.5 px-0.5">
            <BookmarkCheck className="w-3.5 h-3.5 text-info" />
            <h2 className="text-[11px] font-semibold text-muted-foreground">
              Followed Venues ({followedVenues.length})
            </h2>
          </div>

          {followedVenues.length === 0 ? (
            <p className="text-xs text-muted-foreground px-0.5">
              Follow venues in the Explorer to track live author guideline changes.
            </p>
          ) : (
            <div className="space-y-1">
              {followedVenues.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => onOpenVenueDetails(v.id)}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border border-border bg-white dark:bg-card hover:border-info/40 text-left transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-foreground truncate">
                      {v.name}
                    </p>
                    <p className="text-[10px] text-muted-foreground truncate">
                      {formatVenueTypeLabel(v.venue_type)}
                    </p>
                  </div>
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${circuitColor(v.id)}`}
                    title={`Monitor circuit: ${monitorByVenue.get(v.id)?.circuit_state ?? "unknown"}`}
                  />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
};
