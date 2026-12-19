import { useCallback, useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import {
  exportScheduleReport,
  importScheduleJson,
  type CPMProjectResult,
  type ScheduleExportFormat,
  type ScheduleExportResult,
} from "../../../../lib/desktop-api/cpm";
import { getErrorMessage, isTauriEnvironment } from "../../../../lib/tauri-bridge";

const FORMAT_META: Record<
  ScheduleExportFormat,
  { ext: string; label: string; filterName: string }
> = {
  pdf_report: { ext: "pdf", label: "Academic CPM Report (PDF)", filterName: "PDF Document" },
  gantt_pdf: { ext: "pdf", label: "Gantt Schedule Chart (PDF)", filterName: "PDF Document" },
  xlsx: { ext: "xlsx", label: "Excel Schedule Workbook (.xlsx)", filterName: "Excel Workbook" },
  csv: { ext: "csv", label: "Calculation Table (.csv)", filterName: "CSV File" },
  json: { ext: "json", label: "Versioned Schedule JSON (.json)", filterName: "JSON Schedule" },
  html_report: { ext: "html", label: "Print-Ready HTML Report", filterName: "HTML File" },
  latex_report: { ext: "tex", label: "LaTeX Source (.tex)", filterName: "LaTeX File" },
  baseline_report: { ext: "md", label: "Baseline Variance Report", filterName: "Markdown / PDF" },
  pert_report: { ext: "md", label: "PERT Risk Report", filterName: "Markdown / PDF" },
  summary_markdown: { ext: "md", label: "Research Summary (.md)", filterName: "Markdown File" },
};

export function getExportFormatOptions() {
  return Object.entries(FORMAT_META).map(([format, meta]) => ({
    format: format as ScheduleExportFormat,
    ...meta,
  }));
}

export function useCPMExport(
  projectId: string,
  projectTitle: string,
  onToast?: (msg: string, type: "success" | "error" | "info" | "warning") => void
) {
  const [exporting, setExporting] = useState(false);
  const [lastResult, setLastResult] = useState<ScheduleExportResult | null>(null);

  const runExport = useCallback(
    async (
      format: ScheduleExportFormat,
      options?: {
        baselineId?: string | null;
        includePert?: boolean;
        researcherName?: string | null;
        diagramPngBase64?: string | null;
      }
    ): Promise<ScheduleExportResult | null> => {
      const meta = FORMAT_META[format];
      const safeName = projectTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "research-schedule";
      const defaultFilename = `${safeName}-${format}.${meta.ext}`;

      setExporting(true);
      try {
        if (!isTauriEnvironment()) {
          // Graceful browser fallback notice
          onToast?.(`Desktop save dialog ready for ${defaultFilename}.`, "info");
          return null;
        }
        const selectedPath = await saveDialog({
          title: `Export ${meta.label}`,
          defaultPath: defaultFilename,
          filters: [{ name: meta.filterName, extensions: [meta.ext, "pdf"] }],
        });
        if (!selectedPath) return null;

        const result = await exportScheduleReport({
          project_id: projectId,
          format,
          destination_path: selectedPath,
          baseline_id: options?.baselineId ?? null,
          include_pert: options?.includePert ?? true,
          researcher_name: options?.researcherName ?? null,
          diagram_png_base64: options?.diagramPngBase64 ?? null,
        });
        setLastResult(result);
        onToast?.(result.message, "success");
        return result;
      } catch (err) {
        onToast?.(getErrorMessage(err, "Schedule export failed."), "error");
        return null;
      } finally {
        setExporting(false);
      }
    },
    [projectId, projectTitle, onToast]
  );

  const importFromJsonFile = useCallback(
    async (onImported: (next: CPMProjectResult) => void): Promise<boolean> => {
      setExporting(true);
      try {
        if (isTauriEnvironment()) {
          const picked = await openDialog({
            title: "Import Validated CPM Schedule JSON",
            multiple: false,
            filters: [{ name: "CPM Schedule JSON", extensions: ["json"] }],
          });
          if (!picked || typeof picked !== "string") return false;
          const rawJson = await readTextFile(picked);
          const next = await importScheduleJson(projectId, rawJson);
          onImported(next);
          onToast?.("Schedule JSON validated and imported.", "success");
          return true;
        }
        return false;
      } catch (err) {
        onToast?.(getErrorMessage(err, "Failed importing CPM JSON."), "error");
        return false;
      } finally {
        setExporting(false);
      }
    },
    [projectId, onToast]
  );

  return {
    exporting,
    lastResult,
    runExport,
    importFromJsonFile,
  };
}
