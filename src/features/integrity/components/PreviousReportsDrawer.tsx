import React, { useEffect, useState } from "react";
import { UnifiedIntegrityReport, IntegrityFinding } from "../types";
import { loadSavedReportsFromStorage, deleteReportFromStorage } from "../reportStore";
import {
  listSavedIntegrityReportsDb,
  deleteIntegrityReportDb,
  listScopedRecordIds,
  isTauriEnvironment,
} from "../../../lib/desktop-api";
import {
  History,
  X,
  Trash2,
  FileText,
  AlertOctagon,
  CheckCircle2,
  Clock,
} from "lucide-react";
import { Button } from "../../../components/ui/Button";

interface PreviousReportsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeProjectId?: string | null;
  onSelectReport: (report: UnifiedIntegrityReport) => void;
  onToast: (msg: string, type: "success" | "info" | "warning" | "error") => void;
}

export const PreviousReportsDrawer: React.FC<PreviousReportsDrawerProps> = ({
  isOpen,
  onClose,
  activeProjectId = null,
  onSelectReport,
  onToast,
}) => {
  const [savedReports, setSavedReports] = useState<UnifiedIntegrityReport[]>([]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void (async () => {
      if (isTauriEnvironment()) {
        try {
          const rows = await listSavedIntegrityReportsDb(1, 50);
          let filtered = rows || [];
          if (activeProjectId) {
            const scopedIds = await listScopedRecordIds("integrity_report", activeProjectId).catch(
              () => [] as string[]
            );
            const allowed = new Set(scopedIds);
            filtered = filtered.filter((r) => allowed.has(r.id));
          }
          const mapped: UnifiedIntegrityReport[] = filtered.map((r) => ({
            id: r.id,
            title: r.title,
            fileName: r.file_name,
            wordCount: r.word_count,
            analyzedAt: r.created_at,
            ethicalDisclaimer: r.ethical_disclaimer,
            dimensions: JSON.parse(r.dimensions_json || "{}"),
            findings: (r.findings || []).map((f) => ({
              id: f.id,
              dimension: f.dimension as IntegrityFinding["dimension"],
              title: f.title,
              description: f.description,
              status: f.status as IntegrityFinding["status"],
              severity: f.severity as IntegrityFinding["severity"],
              confidence: f.confidence,
              evidence: f.evidence,
              location: f.location,
              suggestedAction: f.suggested_action,
              isReviewed: f.is_reviewed,
              reviewedAt: f.reviewed_at,
              reviewerNotes: f.reviewer_notes,
            })),
          }));
          if (active) setSavedReports(mapped);
          return;
        } catch {
          // Fall back to browser storage if SQLite unavailable
        }
      }
      if (active) setSavedReports(loadSavedReportsFromStorage());
    })();
    return () => {
      active = false;
    };
  }, [isOpen, activeProjectId]);

  if (!isOpen) return null;

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    deleteReportFromStorage(id);
    if (isTauriEnvironment()) {
      await deleteIntegrityReportDb(id).catch(() => undefined);
    }
    setSavedReports((prev) => prev.filter((r) => r.id !== id));
    onToast("Audit report removed from saved storage.", "info");
  };

  const handleSelect = (report: UnifiedIntegrityReport) => {
    onSelectReport(report);
    onClose();
    onToast(`Loaded audit for "${report.fileName}"`, "success");
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-card/50 backdrop-blur-xs">
      <div className="bg-card border-l border-border w-full max-w-md h-full shadow-2xl flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-border-subtle">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-primary" />
            <h3 className="text-sm font-bold text-foreground">
              Saved Integrity Audits
            </h3>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-surface-muted"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 overflow-y-auto flex-1 space-y-3">
          {savedReports.length === 0 ? (
            <div className="text-center py-12 px-4">
              <History className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
              <p className="text-xs font-semibold text-foreground">
                No saved audit reports yet.
              </p>
              <p className="text-[11px] text-muted-foreground mt-1">
                Audits you run can be saved locally to review and track findings over
                time.
              </p>
            </div>
          ) : (
            savedReports.map((r) => {
              const concernsCount = r.findings.filter(
                (f) => f.status === "concern" && !f.isReviewed
              ).length;
              const reviewedCount = r.findings.filter((f) => f.isReviewed).length;

              return (
                <div
                  key={r.id}
                  onClick={() => handleSelect(r)}
                  className="bg-card border border-border hover:border-primary/40 rounded-xl p-3.5 transition-colors cursor-pointer shadow-xs group"
                >
                  <div className="flex items-start justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-primary shrink-0" />
                      <h4 className="text-xs font-bold text-foreground group-hover:text-primary line-clamp-1">
                        {r.fileName}
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => handleDelete(r.id, e)}
                      title="Delete saved report"
                      className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive-muted transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <p className="text-[11px] text-muted-foreground line-clamp-1 mb-2">
                    {r.title}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground pt-2 border-t border-border-subtle">
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      {new Date(r.analyzedAt).toLocaleDateString()}
                    </span>
                    <span>•</span>
                    <span>{r.findings.length} findings</span>
                    {concernsCount > 0 ? (
                      <span className="text-destructive font-semibold flex items-center gap-0.5">
                        <AlertOctagon className="w-3 h-3" />
                        {concernsCount} concerns
                      </span>
                    ) : (
                      <span className="text-success font-semibold flex items-center gap-0.5">
                        <CheckCircle2 className="w-3 h-3" />
                        Clean
                      </span>
                    )}
                    {reviewedCount > 0 && (
                      <span className="text-primary font-medium">
                        ({reviewedCount} reviewed)
                      </span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-3 border-t border-border-subtle flex justify-between items-center text-xs text-muted-foreground">
          <span>{savedReports.length} stored audit(s)</span>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
};
