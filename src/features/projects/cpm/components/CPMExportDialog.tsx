import React, { useEffect, useState } from "react";
import { Download, FileSpreadsheet, FileText, Image as ImageIcon } from "lucide-react";
import { Modal } from "../../../../components/ui";
import {
  listScheduleBaselines,
  type ScheduleBaseline,
  type ScheduleExportFormat,
} from "../../../../lib/desktop-api/cpm";
import { getExportFormatOptions } from "../hooks/useCPMExport";

interface CPMExportDialogProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  exporting: boolean;
  onExport: (
    format: ScheduleExportFormat,
    opts?: {
      baselineId?: string | null;
      includePert?: boolean;
      researcherName?: string | null;
    }
  ) => Promise<void>;
  onExportNetworkSvg?: () => void;
  onExportNetworkPng?: () => void;
}

export const CPMExportDialog: React.FC<CPMExportDialogProps> = ({
  isOpen,
  onClose,
  projectId,
  exporting,
  onExport,
  onExportNetworkSvg,
  onExportNetworkPng,
}) => {
  const [selectedFormat, setSelectedFormat] = useState<ScheduleExportFormat>("pdf_report");
  const [baselines, setBaselines] = useState<ScheduleBaseline[]>([]);
  const [baselineId, setBaselineId] = useState<string>("");
  const [includePert, setIncludePert] = useState(true);
  const [researcherName, setResearcherName] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    void listScheduleBaselines(projectId)
      .then((list) => {
        setBaselines(list);
        if (list.length > 0) setBaselineId(list[0].id);
      })
      .catch(() => {});
  }, [isOpen, projectId]);

  const formats = getExportFormatOptions();

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Export Academic Schedule Report"
      maxWidth="2xl"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border bg-background px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
          >
            Close
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={async () => {
              await onExport(selectedFormat, {
                baselineId: baselineId || null,
                includePert,
                researcherName: researcherName.trim() || null,
              });
              onClose();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting ? "Generating..." : "Choose File & Export"}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        <div className="space-y-2">
          <label className="block font-semibold text-foreground">Report / Data Format</label>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 max-h-56 overflow-y-auto pr-1">
            {formats.map((f) => (
              <button
                key={f.format}
                type="button"
                onClick={() => setSelectedFormat(f.format)}
                className={`flex items-center gap-2 rounded-lg border p-2.5 text-left transition-colors ${
                  selectedFormat === f.format
                    ? "border-primary bg-primary/10 text-foreground"
                    : "border-border bg-card hover:bg-muted text-muted-foreground"
                }`}
              >
                {f.format === "xlsx" || f.format === "csv" ? (
                  <FileSpreadsheet className="h-4 w-4 text-emerald-500 shrink-0" />
                ) : (
                  <FileText className="h-4 w-4 text-primary shrink-0" />
                )}
                <span className="font-medium text-foreground">{f.label}</span>
              </button>
            ))}
          </div>
        </div>

        {(onExportNetworkSvg || onExportNetworkPng) && (
          <div className="rounded-lg border border-border bg-muted/30 p-3 flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-foreground flex items-center gap-1.5">
              <ImageIcon className="h-4 w-4 text-primary" />
              Network Diagram Vector / Raster
            </span>
            <div className="flex items-center gap-2">
              {onExportNetworkSvg && (
                <button
                  type="button"
                  onClick={onExportNetworkSvg}
                  className="rounded-md border border-border bg-background px-2.5 py-1 font-medium hover:bg-accent"
                >
                  Save SVG
                </button>
              )}
              {onExportNetworkPng && (
                <button
                  type="button"
                  onClick={onExportNetworkPng}
                  className="rounded-md border border-border bg-background px-2.5 py-1 font-medium hover:bg-accent"
                >
                  Save PNG
                </button>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="block font-medium text-foreground mb-1">
              Researcher Name (for PDF/LaTeX cover)
            </label>
            <input
              value={researcherName}
              onChange={(e) => setResearcherName(e.target.value)}
              placeholder="Optional"
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            />
          </div>
          <div>
            <label className="block font-medium text-foreground mb-1">
              Include Baseline Comparison
            </label>
            <select
              value={baselineId}
              onChange={(e) => setBaselineId(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-foreground"
            >
              <option value="">None</option>
              {baselines.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={includePert}
            onChange={(e) => setIncludePert(e.target.checked)}
          />
          <span className="text-foreground">
            Include PERT 3-point risk analysis section when estimates exist
          </span>
        </label>

      </div>
    </Modal>
  );
};
