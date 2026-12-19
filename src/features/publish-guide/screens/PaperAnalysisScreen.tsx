import React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  FileText,
  Layers,
  Ruler,
  ScanText,
  Wand2,
  Upload,
  XCircle,
} from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import type { ManuscriptAnalysis } from "../../../lib/desktop-api/publishGuide";
import { CardPanel } from "../components/PublishGuideSharedUi";
import { formatShortDateTime } from "../publishGuideFormatters";

interface PaperAnalysisScreenProps {
  analysis: ManuscriptAnalysis | null;
  isRecommending: boolean;
  isRunningOcr?: boolean;
  hasSelectedVenue: boolean;
  onFindSuitablePublications: (analysisId: string) => void;
  onCheckReadiness: () => void;
  onTriggerUpload: () => void;
  onRunOcr?: (analysisId: string) => void;
}

export const PaperAnalysisScreen: React.FC<PaperAnalysisScreenProps> = ({
  analysis,
  isRecommending,
  isRunningOcr = false,
  hasSelectedVenue,
  onFindSuitablePublications,
  onCheckReadiness,
  onTriggerUpload,
  onRunOcr,
}) => {
  if (!analysis) {
    return (
      <CardPanel className="p-8 text-center space-y-3">
        <FileText className="w-10 h-10 mx-auto text-muted-foreground" />
        <h2 className="text-base font-semibold text-foreground">
          No Manuscript Selected
        </h2>
        <p className="text-xs text-muted-foreground max-w-md mx-auto">
          Upload a `.pdf` or `.docx` manuscript (or select a paper from My Library in the
          left rail) to inspect extracted structure, word/page counts, declarations,
          and layout geometry.
        </p>
        <Button
          type="button"
          size="sm"
          variant="primary"
          onClick={onTriggerUpload}
          className="bg-primary text-white"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Upload PDF / DOCX</span>
        </Button>
      </CardPanel>
    );
  }

  const m = analysis.metrics;
  const hasDocxLayout = Boolean(
    m &&
      (m.page_width_in !== null ||
        m.page_height_in !== null ||
        m.margin_top_in !== null ||
        m.primary_font !== null ||
        m.font_size_pt !== null)
  );

  const declarationEntries = analysis.declarations_detected
    ? [
        { key: "Ethics Statement", item: analysis.declarations_detected.ethics },
        { key: "Funding Statement", item: analysis.declarations_detected.funding },
        {
          key: "Conflict of Interest",
          item: analysis.declarations_detected.conflict_of_interest,
        },
        {
          key: "AI Usage Disclosure",
          item: analysis.declarations_detected.ai_disclosure,
        },
        ...(analysis.declarations_detected.data_availability
          ? [
              {
                key: "Data Availability",
                item: analysis.declarations_detected.data_availability,
              },
            ]
          : []),
      ]
    : [];

  return (
    <div className="space-y-4">
      {/* Explicit OCR / Missing Warnings */}
      {analysis.requires_ocr && (
        <div
          role="alert"
          className="rounded-2xl border border-destructive/25 bg-destructive-muted p-4 flex flex-wrap items-start justify-between gap-3 text-xs text-destructive"
        >
          <div className="flex items-start gap-3 flex-1 min-w-[240px]">
            <AlertTriangle className="w-5 h-5 shrink-0 text-destructive mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold text-sm">
                OCR Required — Scanned / Image-Only PDF Detected
              </p>
              <p>
                Almost no selectable text could be extracted from{" "}
                <span className="font-mono">{analysis.file_name}</span>. Missing fields
                remain blank rather than fabricated. Run OCR on this PDF before relying on
                automated compliance checks.
              </p>
            </div>
          </div>
          {onRunOcr && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              isLoading={isRunningOcr}
              onClick={() => onRunOcr(analysis.id)}
              className="shrink-0 bg-card border-destructive/25 text-destructive"
            >
              <ScanText className="w-3.5 h-3.5 mr-1.5" />
              {isRunningOcr ? "Running OCR..." : "Run Hybrid OCR & Re-Analyze"}
            </Button>
          )}
        </div>
      )}

      {analysis.warnings.length > 0 && (
        <div
          role="status"
          className="rounded-xl border border-warning/25 bg-warning-muted px-4 py-3 space-y-1 text-xs text-warning"
        >
          <p className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-warning" />
            <span>Extraction & Enrichment Warnings</span>
          </p>
          <ul className="list-disc pl-5 space-y-0.5">
            {analysis.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Header & Action Bar */}
      <CardPanel className="p-4 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="primary">{analysis.file_type.toUpperCase()}</Badge>
            <Badge variant="secondary">{analysis.extraction_method}</Badge>
            {analysis.ai_provider_used && (
              <Badge variant="info">
                <Wand2 className="w-3 h-3" />
                <span>AI: {analysis.ai_provider_used}</span>
              </Badge>
            )}
            {analysis.requires_ocr && <Badge variant="destructive">Requires OCR</Badge>}
          </div>
          <h2 className="text-base font-bold text-foreground leading-snug">
            {analysis.title || analysis.file_name}
          </h2>
          <p className="text-[11px] text-muted-foreground">
            File: <span className="font-mono">{analysis.file_name}</span> · Analyzed{" "}
            {formatShortDateTime(analysis.updated_at)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            size="sm"
            variant="primary"
            isLoading={isRecommending}
            onClick={() => onFindSuitablePublications(analysis.id)}
            className="bg-primary hover:bg-info text-info-foreground"
          >
            <Compass className="w-3.5 h-3.5" />
            <span>Find Suitable Publications</span>
          </Button>
          {hasSelectedVenue && (
            <Button type="button" size="sm" variant="outline" onClick={onCheckReadiness}>
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>Check Readiness</span>
            </Button>
          )}
        </div>
      </CardPanel>

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          {
            label: "Total Words",
            value: m ? m.word_count.toLocaleString() : "Unknown",
          },
          {
            label: "Page Count",
            value: m?.page_count !== null && m?.page_count !== undefined ? String(m.page_count) : "Unknown",
          },
          {
            label: "Abstract Words",
            value:
              m?.abstract_word_count !== null && m?.abstract_word_count !== undefined
                ? String(m.abstract_word_count)
                : "Unknown",
          },
          {
            label: "References",
            value:
              m?.reference_count !== null && m?.reference_count !== undefined
                ? String(m.reference_count)
                : String(analysis.references.length),
          },
          {
            label: "Sections",
            value:
              m?.section_count !== null && m?.section_count !== undefined
                ? String(m.section_count)
                : String(analysis.sections.length),
          },
          {
            label: "Figures",
            value:
              m?.figure_count !== null && m?.figure_count !== undefined
                ? String(m.figure_count)
                : "Unknown",
          },
          {
            label: "Tables",
            value:
              m?.table_count !== null && m?.table_count !== undefined
                ? String(m.table_count)
                : "Unknown",
          },
          {
            label: "Citation Style",
            value: m?.detected_citation_style || "unknown",
          },
        ].map((stat) => (
          <CardPanel key={stat.label} className="p-3">
            <p className="text-[11px] text-muted-foreground">
              {stat.label}
            </p>
            <p className="mt-1 text-sm font-bold text-foreground truncate">
              {stat.value}
            </p>
          </CardPanel>
        ))}
      </div>

      {/* DOCX Layout Metrics */}
      {hasDocxLayout && m && (
        <CardPanel className="p-4 space-y-2.5">
          <h3 className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
            <Ruler className="w-3.5 h-3.5 text-info" />
            <span>Extracted Document Layout & Typography</span>
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <span className="text-muted-foreground block">Page Size</span>
              <span className="font-medium text-foreground">
                {m.page_width_in ?? "?"} × {m.page_height_in ?? "?"} in
              </span>
            </div>
            <div>
              <span className="text-muted-foreground block">
                Margins (T / B / L / R)
              </span>
              <span className="font-medium text-foreground">
                {m.margin_top_in ?? "?"} / {m.margin_bottom_in ?? "?"} /{" "}
                {m.margin_left_in ?? "?"} / {m.margin_right_in ?? "?"} in
              </span>
            </div>
            <div>
              <span className="text-muted-foreground block">
                Primary Font
              </span>
              <span className="font-medium text-foreground">
                {m.primary_font || "Unknown"}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground block">Font Size</span>
              <span className="font-medium text-foreground">
                {m.font_size_pt ? `${m.font_size_pt} pt` : "Unknown"}
              </span>
            </div>
          </div>
        </CardPanel>
      )}

      {/* Abstract & Research Domain */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <CardPanel className="p-4 space-y-2.5">
          <h3 className="text-sm font-semibold text-foreground">
            Abstract & Keywords
          </h3>
          <p className="text-xs text-foreground leading-relaxed whitespace-pre-line">
            {analysis.abstract_text || "No abstract text detected."}
          </p>
          {analysis.keywords.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {analysis.keywords.map((kw) => (
                <Badge key={kw} variant="secondary">
                  {kw}
                </Badge>
              ))}
            </div>
          )}
        </CardPanel>

        <CardPanel className="p-4 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">
            Domain, Methodology & Contributions
          </h3>
          <div className="space-y-2 text-xs">
            <div>
              <span className="font-semibold text-foreground">
                Research Domain:{" "}
              </span>
              <span className="text-foreground">
                {analysis.research_domain || "Not synthesized"}
              </span>
              {analysis.subdomains.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1">
                  {analysis.subdomains.map((sd) => (
                    <Badge key={sd} variant="outline">
                      {sd}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
            {analysis.objectives.length > 0 && (
              <div>
                <p className="font-semibold text-foreground">
                  Objectives
                </p>
                <ul className="list-disc pl-4 text-foreground space-y-0.5 mt-0.5">
                  {analysis.objectives.map((obj, idx) => (
                    <li key={idx}>{obj}</li>
                  ))}
                </ul>
              </div>
            )}
            {analysis.methodology_summary && (
              <div>
                <p className="font-semibold text-foreground">
                  Methodology
                </p>
                <p className="text-foreground mt-0.5">
                  {analysis.methodology_summary}
                </p>
              </div>
            )}
            {analysis.contributions.length > 0 && (
              <div>
                <p className="font-semibold text-foreground">
                  Key Contributions
                </p>
                <ul className="list-disc pl-4 text-foreground space-y-0.5 mt-0.5">
                  {analysis.contributions.map((c, idx) => (
                    <li key={idx}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
            {analysis.findings_summary && (
              <div>
                <p className="font-semibold text-foreground">
                  Findings Summary
                </p>
                <p className="text-foreground mt-0.5">
                  {analysis.findings_summary}
                </p>
              </div>
            )}
          </div>
        </CardPanel>
      </div>

      {/* Declarations Detected */}
      <CardPanel className="p-4 space-y-3">
        <h3 className="text-sm font-semibold text-foreground">
          Policy & Ethics Declarations Detected
        </h3>
        {declarationEntries.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Declaration detection metadata unavailable.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {declarationEntries.map((entry) => (
              <div
                key={entry.key}
                className="rounded-xl border border-border p-3 text-xs space-y-1 bg-background/70"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    {entry.key}
                  </span>
                  {entry.item.detected ? (
                    <Badge variant="success">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Detected</span>
                    </Badge>
                  ) : (
                    <Badge variant="secondary">
                      <XCircle className="w-3 h-3" />
                      <span>Not Detected</span>
                    </Badge>
                  )}
                </div>
                {entry.item.snippet && (
                  <p className="text-[11px] text-foreground italic line-clamp-2">
                    “{entry.item.snippet}”
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </CardPanel>

      {/* Sections & Sample References */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <CardPanel className="p-4 space-y-2.5">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-info" />
            <span>Extracted Sections ({analysis.sections.length})</span>
          </h3>
          {analysis.sections.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No explicit headings parsed.
            </p>
          ) : (
            <div className="max-h-60 overflow-y-auto divide-y divide-border-subtle text-xs">
              {analysis.sections.map((sec, idx) => (
                <div
                  key={`${sec.heading}-${idx}`}
                  className="py-1.5 flex items-center justify-between gap-2"
                >
                  <span className="font-medium text-foreground truncate">
                    {sec.heading}
                  </span>
                  <span className="text-[11px] font-mono text-muted-foreground shrink-0">
                    {sec.word_count.toLocaleString()} words
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardPanel>

        <CardPanel className="p-4 space-y-2.5">
          <h3 className="text-sm font-semibold text-foreground">
            Extracted References ({analysis.references.length})
          </h3>
          {analysis.references.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No reference entries extracted.
            </p>
          ) : (
            <ul className="max-h-60 overflow-y-auto space-y-1.5 text-xs text-foreground">
              {analysis.references.slice(0, 12).map((ref, idx) => (
                <li
                  key={idx}
                  className="p-2 rounded-lg bg-background border border-border-subtle"
                >
                  <p className="line-clamp-2">{ref.raw_text}</p>
                  {(ref.doi || ref.year) && (
                    <p className="text-[10px] font-mono text-muted-foreground mt-0.5">
                      {ref.year ? `Year: ${ref.year}` : ""}
                      {ref.year && ref.doi ? " · " : ""}
                      {ref.doi ? `DOI: ${ref.doi}` : ""}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardPanel>
      </div>
    </div>
  );
};
