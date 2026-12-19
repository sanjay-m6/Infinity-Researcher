import React, { useState, useEffect } from "react";
import {
  FileText,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Edit3,
  Save,
} from "lucide-react";
import {
  MatrixExtraction,
  MatrixRow,
  MatrixColumnConfig,
} from "../../lib/desktop-api/types";
import { Button } from "../../components/ui/Button";
import { Drawer } from "../../components/ui/Drawer";

interface EvidenceDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  row: MatrixRow | null;
  column: MatrixColumnConfig | null;
  extraction: MatrixExtraction | null;
  onSaveExtraction: (updated: MatrixExtraction) => Promise<void>;
  onNavigateToPdf?: (paperId: string, pageNumber: number) => void;
}

export const EvidenceDrawer: React.FC<EvidenceDrawerProps> = ({
  isOpen,
  onClose,
  row,
  column,
  extraction,
  onSaveExtraction,
  onNavigateToPdf,
}) => {
  const [value, setValue] = useState("");
  const [status, setStatus] = useState<"extracted" | "user_verified" | "flagged">(
    "extracted"
  );
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (extraction) {
      setValue(extraction.extracted_value);
      setStatus(extraction.status);
    } else {
      setValue("");
      setStatus("extracted");
    }
  }, [extraction]);

  if (!isOpen || !row || !column) return null;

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
    } finally {
      setIsSaving(false);
    }
  };

  const pageNum = extraction?.page_number ?? 1;

  return (
    <Drawer
      isOpen={isOpen}
      onClose={onClose}
      title="Evidence & Claim Inspector"
      subtitle={`Dimension: ${column.label}`}
      width="md"
    >
      <div className="space-y-6">
        {/* Source Paper Banner */}
        <div className="p-4 rounded-xl border border-border bg-surface-muted space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-muted-foreground">
              Target paper
            </span>
            {row.year && (
              <span className="text-xs px-2 py-0.5 rounded-md bg-muted text-foreground font-mono tabular-nums">
                {row.year}
              </span>
            )}
          </div>
          <h4 className="font-medium text-sm text-foreground leading-snug">
            {row.paper_title}
          </h4>
          {row.authors.length > 0 && (
            <p className="text-xs text-muted-foreground line-clamp-1">
              {row.authors.join(", ")}
            </p>
          )}
        </div>

        {/* Supporting Evidence Passage */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <FileText className="w-4 h-4 text-primary" strokeWidth={1.5} />
              <span>Supporting Source Passage</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] px-2 py-0.5 rounded-md font-mono tabular-nums bg-info-muted text-info border border-info/25">
                Page {pageNum}
              </span>
              {extraction && (
                <span className="text-[11px] px-2 py-0.5 rounded-md font-medium tabular-nums bg-success-muted text-success border border-success/25">
                  {Math.round(extraction.confidence * 100)}% Match
                </span>
              )}
            </div>
          </div>

          <div className="p-4 rounded-xl border border-border bg-surface-muted text-sm leading-relaxed text-foreground">
            {extraction?.source_passage ? (
              <span>"{extraction.source_passage}"</span>
            ) : (
              <span className="text-muted-foreground">
                Extracted from abstract text and paper metadata
              </span>
            )}
          </div>

          {onNavigateToPdf && (
            <button
              onClick={() => onNavigateToPdf(row.paper_id, pageNum)}
              className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline font-medium transition-colors cursor-pointer tabular-nums"
            >
              <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
              {`Jump to Page ${pageNum} in PDF Reader`}
            </button>
          )}
        </div>

        {/* Extracted Claim Value Editor */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Edit3 className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Extracted Claim / Synthesis</span>
            </label>
            <span
              className={`text-[11px] px-2 py-0.5 rounded-md font-medium border ${
                status === "user_verified"
                  ? "bg-success-muted text-success border-success/25"
                  : status === "flagged"
                    ? "bg-warning-muted text-warning border-warning/25"
                    : "bg-surface-muted text-muted-foreground border-border"
              }`}
            >
              {status === "user_verified"
                ? "User Verified"
                : status === "flagged"
                  ? "Flagged for Review"
                  : "Automated Extraction"}
            </span>
          </div>

          <textarea
            value={value}
            onChange={(e) => setValue(e.target.value)}
            rows={5}
            className="w-full p-3 rounded-xl border border-input bg-background text-sm text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-ring focus:outline-none resize-none"
            placeholder={`Enter or edit ${column.label.toLowerCase()}...`}
          />
        </div>

        {/* Verification Status Controls */}
        <div className="space-y-2">
          <span className="text-xs font-medium text-muted-foreground">
            Review status
          </span>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant={status === "user_verified" ? "primary" : "secondary"}
              size="sm"
              onClick={() => handleSave("user_verified")}
              disabled={isSaving}
              className="flex items-center justify-center gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4 text-success" strokeWidth={1.5} />
              <span>Verify Claim</span>
            </Button>
            <Button
              variant={status === "flagged" ? "primary" : "secondary"}
              size="sm"
              onClick={() => handleSave("flagged")}
              disabled={isSaving}
              className="flex items-center justify-center gap-1.5"
            >
              <AlertTriangle className="w-4 h-4 text-warning" strokeWidth={1.5} />
              <span>Flag Concern</span>
            </Button>
          </div>
        </div>

        {/* Drawer Footer Actions */}
        <div className="pt-4 border-t border-border flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">Changes persist to local SQLite</span>
          <Button
            variant="primary"
            onClick={() => handleSave()}
            disabled={isSaving}
            className="flex items-center gap-2"
          >
            <Save className="w-4 h-4" strokeWidth={1.5} />
            <span>{isSaving ? "Saving..." : "Save Value"}</span>
          </Button>
        </div>
      </div>
    </Drawer>
  );
};
