import React, { useState, useEffect } from "react";
import {
  X,
  FileText,
  CheckCircle2,
  AlertTriangle,
  BookOpen,
  Edit3,
  Save,
  ChevronDown,
  ChevronUp,
  Cpu,
  MessageSquare,
  ExternalLink,
  Trash2,
} from "lucide-react";
import {
  MatrixExtraction,
  MatrixRow,
  MatrixColumnConfig,
} from "../../lib/desktop-api/types";
import { Button } from "../../components/ui/Button";

interface EvidenceDetailsPanelProps {
  row: MatrixRow | null;
  column: MatrixColumnConfig | null;
  extraction: MatrixExtraction | null;
  onSaveExtraction: (updated: MatrixExtraction) => Promise<void>;
  onDeleteExtraction?: (extraction: MatrixExtraction) => void;
  onAiExtractRow?: (paperId: string, overwriteVerified?: boolean) => Promise<void>;
  onNavigateToPdf?: (paperId: string, pageNumber: number) => void;
  onAskAiAboutClaim?: (claimText: string, paperTitle: string) => void;
  onClose: () => void;
}

export const EvidenceDetailsPanel: React.FC<EvidenceDetailsPanelProps> = ({
  row,
  column,
  extraction,
  onSaveExtraction,
  onDeleteExtraction,
  onAiExtractRow,
  onNavigateToPdf,
  onAskAiAboutClaim,
  onClose,
}) => {
  const [value, setValue] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [status, setStatus] = useState<"extracted" | "user_verified" | "flagged">(
    "extracted"
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isAiExtractingCell, setIsAiExtractingCell] = useState(false);
  const [isMetadataExpanded, setIsMetadataExpanded] = useState(true);
  const [showFullContext, setShowFullContext] = useState(false);

  useEffect(() => {
    if (extraction) {
      setValue(extraction.extracted_value);
      setStatus(extraction.status);
    } else {
      setValue("");
      setStatus("extracted");
    }
    setIsEditing(false);
  }, [extraction, column]);

  if (!row || !column) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-6 text-center text-muted-foreground">
        <FileText className="w-10 h-10 mb-2 opacity-50 text-primary" strokeWidth={1.5} />
        <p className="text-sm font-medium text-foreground">
          No cell selected
        </p>
        <p className="text-xs max-w-xs mt-1">
          Click on any matrix cell to inspect source passages, page references, and
          verification metadata
        </p>
      </div>
    );
  }

  const pageNum = extraction?.page_number ?? 1;
  const confidencePercent = extraction ? Math.round(extraction.confidence * 100) : 85;

  const handleSave = async (newStatus?: "extracted" | "user_verified" | "flagged") => {
    setIsSaving(true);
    try {
      const activeStatus = newStatus || status;
      const updated: MatrixExtraction = extraction
        ? {
            ...extraction,
            extracted_value: value,
            status: activeStatus,
            updated_at: new Date().toISOString(),
          }
        : {
            id: "",
            workspace_id: "default_matrix",
            paper_id: row.paper_id,
            field_key: column.key,
            extracted_value: value,
            confidence: 1.0,
            page_number: 1,
            char_offset_start: 0,
            char_offset_end: value.length,
            source_passage: null,
            status: activeStatus,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };

      await onSaveExtraction(updated);
      setStatus(activeStatus);
      setIsEditing(false);
    } finally {
      setIsSaving(false);
    }
  };

  const formattedDate = (dateStr?: string) => {
    if (!dateStr) return "Just now";
    try {
      const d = new Date(dateStr);
      return d.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return dateStr;
    }
  };

  return (
    <div className="flex flex-col h-full bg-card overflow-y-auto">
      {/* Header */}
      <div className="p-4 border-b border-border flex items-center justify-between sticky top-0 bg-card z-10">
        <div>
          <h3 className="font-semibold text-foreground text-sm">
            Evidence details
          </h3>
          <p className="text-xs text-muted-foreground">
            Dimension:{" "}
            <span className="font-medium text-primary">
              {column.label}
            </span>
          </p>
        </div>
        <button
          onClick={onClose}
          aria-label="Close evidence details"
          className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" strokeWidth={1.5} />
        </button>
      </div>

      <div className="p-4 space-y-5 flex-1">
        {/* Target Paper Card */}
        <div className="p-4 rounded-xl border border-border bg-surface-muted space-y-2">
          <div className="flex items-start gap-2">
            <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0">
              <FileText className="w-4 h-4" strokeWidth={1.5} />
            </div>
            <div className="min-w-0">
              <h4 className="font-medium text-xs text-foreground leading-snug">
                {row.paper_title}
              </h4>
              <p className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                {row.authors.length > 0 ? row.authors.join(", ") : "Unknown authors"}
                {row.year ? ` (${row.year})` : ""}
              </p>
              {row.venue && (
                <span className="inline-block mt-1 text-[10px] text-primary font-medium bg-primary/10 px-1.5 py-0.5 rounded border border-primary/20">
                  {row.venue}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Selected Claim */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-semibold text-foreground">
              Selected claim
            </label>
            <div className="flex items-center gap-2">
              {onAiExtractRow && (
                <button
                  type="button"
                  disabled={isAiExtractingCell}
                  onClick={async () => {
                    setIsAiExtractingCell(true);
                    try {
                      await onAiExtractRow(row.paper_id, false);
                    } finally {
                      setIsAiExtractingCell(false);
                    }
                  }}
                  className="text-xs text-primary hover:underline flex items-center gap-1 font-medium cursor-pointer disabled:opacity-50"
                >
                  <Cpu className="w-3 h-3" strokeWidth={1.5} />
                  <span>{isAiExtractingCell ? "Extracting..." : "AI Extract"}</span>
                </button>
              )}
              {!isEditing ? (
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="text-xs text-primary hover:underline flex items-center gap-1 font-medium cursor-pointer"
                >
                  <Edit3 className="w-3 h-3" strokeWidth={1.5} />
                  <span>Edit</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSave()}
                  disabled={isSaving}
                  className="text-xs text-success hover:underline flex items-center gap-1 font-medium cursor-pointer"
                >
                  <Save className="w-3 h-3" strokeWidth={1.5} />
                  <span>{isSaving ? "Saving..." : "Save"}</span>
                </button>
              )}
              {extraction?.id && onDeleteExtraction && (
                <button
                  type="button"
                  onClick={() => onDeleteExtraction(extraction)}
                  aria-label={`Delete claim for ${column.label}`}
                  className="text-xs text-destructive hover:underline flex items-center gap-1 font-medium cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" strokeWidth={1.5} />
                  <span>Delete</span>
                </button>
              )}
            </div>
          </div>

          {isEditing ? (
            <textarea
              value={value}
              onChange={(e) => setValue(e.target.value)}
              rows={4}
              className="w-full p-3 rounded-lg border border-primary bg-background text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring resize-none leading-relaxed"
              placeholder={`Enter ${column.label.toLowerCase()} claim...`}
            />
          ) : (
            <div className="p-3 rounded-lg border border-border bg-background text-xs text-foreground leading-relaxed min-h-[50px]">
              {value || (
                <span className="text-muted-foreground">
                  No claim extracted yet. Click edit to add
                </span>
              )}
            </div>
          )}
        </div>

        {/* Source in Paper */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">
              Source in paper
            </span>
            <div className="flex items-center gap-2">
              <span className="text-[11px] px-2 py-0.5 rounded-md font-mono tabular-nums bg-surface-muted text-foreground flex items-center gap-1 border border-border-subtle">
                <FileText className="w-3 h-3 text-primary" strokeWidth={1.5} />
                Page {pageNum}
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded-md font-medium tabular-nums bg-success-muted text-success border border-success/25 flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" strokeWidth={1.5} />
                {confidencePercent}% confidence
              </span>
            </div>
          </div>

          {/* Highlighted Passage Excerpt */}
          <div className="p-4 rounded-xl border border-border bg-surface-muted text-xs leading-relaxed text-foreground">
            {extraction?.source_passage ? (
              <blockquote className="border-l-2 border-primary pl-3 py-0.5">
                <mark className="bg-warning-muted text-foreground rounded px-1 font-medium">
                  {extraction.source_passage}
                </mark>
              </blockquote>
            ) : (
              <p className="text-muted-foreground">
                Extracted from the paper abstract and structural synthesis
              </p>
            )}
          </div>

          {/* Action buttons under passage */}
          <div className="space-y-2 pt-1">
            {onNavigateToPdf && (
              <Button
                variant="primary"
                onClick={() => onNavigateToPdf(row.paper_id, pageNum)}
                className="w-full flex items-center justify-center gap-2 py-2 text-xs"
              >
                <BookOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Open PDF at page <span className="tabular-nums">{pageNum}</span></span>
              </Button>
            )}

            <div className="flex items-center justify-between pt-0.5">
              <button
                onClick={() => setShowFullContext(!showFullContext)}
                className="text-[11px] text-primary hover:underline flex items-center gap-1 font-medium cursor-pointer"
              >
                <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
                <span>{showFullContext ? "Hide full context" : "View full context"}</span>
              </button>

              {onAskAiAboutClaim && value && (
                <button
                  onClick={() => onAskAiAboutClaim(value, row.paper_title)}
                  className="text-[11px] text-primary hover:underline flex items-center gap-1 font-medium cursor-pointer"
                >
                  <MessageSquare className="w-3 h-3" strokeWidth={1.5} />
                  <span>Ask AI about this claim</span>
                </button>
              )}
            </div>

            {showFullContext && (
              <div className="p-3 rounded-lg border border-border bg-background text-xs text-muted-foreground space-y-1">
                <p className="font-semibold text-foreground">
                  Surrounding context
                </p>
                <p className="text-[11px] leading-relaxed">
                  {extraction?.source_passage
                    ? extraction.source_passage
                    : "No extended context available for this extraction"}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Evidence Metadata (Collapsible) */}
        <div className="border border-border rounded-xl overflow-hidden">
          <button
            onClick={() => setIsMetadataExpanded(!isMetadataExpanded)}
            className="w-full px-4 py-2 bg-surface-muted flex items-center justify-between text-xs font-semibold text-foreground hover:bg-muted transition-colors cursor-pointer"
          >
            <span>Evidence metadata</span>
            {isMetadataExpanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-muted-foreground" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
            )}
          </button>

          {isMetadataExpanded && (
            <div className="p-4 bg-card divide-y divide-border-subtle text-xs">
              <div className="py-1.5 flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Field key</span>
                <span className="font-mono text-foreground">
                  {column.key}
                </span>
              </div>
              <div className="py-1.5 flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Confidence</span>
                <span className="font-mono tabular-nums text-foreground">
                  {extraction ? `${confidencePercent}%` : "Manual"}
                </span>
              </div>
              <div className="py-1.5 flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Claim type</span>
                <span className="font-medium text-foreground">
                  {column.label}
                </span>
              </div>
              <div className="py-1.5 flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Text span</span>
                <span className="font-mono tabular-nums text-foreground">
                  {extraction?.char_offset_start != null &&
                  extraction?.char_offset_end != null
                    ? `${extraction.char_offset_start}–${extraction.char_offset_end}`
                    : "Abstract / Passage"}
                </span>
              </div>
              <div className="py-1.5 flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Added</span>
                <span className="text-muted-foreground font-mono text-xs tabular-nums">
                  {formattedDate(extraction?.created_at)}
                </span>
              </div>
              <div className="py-1.5 flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Last edited</span>
                <span className="text-muted-foreground font-mono text-xs tabular-nums">
                  {formattedDate(extraction?.updated_at)}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Verification Controls */}
        <div className="space-y-2 pt-2">
          <span className="text-[11px] font-medium text-muted-foreground">
            Verification status
          </span>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => handleSave("user_verified")}
              disabled={isSaving}
              className={`p-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 border transition-colors cursor-pointer ${
                status === "user_verified"
                  ? "bg-success-muted border-success/25 text-success"
                  : "bg-card border-border text-foreground hover:bg-surface-muted"
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-success" strokeWidth={1.5} />
              <span>Verify Claim</span>
            </button>
            <button
              onClick={() => handleSave("flagged")}
              disabled={isSaving}
              className={`p-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 border transition-colors cursor-pointer ${
                status === "flagged"
                  ? "bg-warning-muted border-warning/25 text-warning"
                  : "bg-card border-border text-foreground hover:bg-surface-muted"
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 text-warning" strokeWidth={1.5} />
              <span>Flag Concern</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
