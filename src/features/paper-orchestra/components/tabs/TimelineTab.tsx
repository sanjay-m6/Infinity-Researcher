import React, { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Eye,
  FileArchive,
  Loader2,
  SkipForward,
  Terminal,
  XCircle,
} from "lucide-react";
import { Button } from "../../../../components/ui/Button";
import { Badge } from "../../../../components/ui/Badge";
import type { PipelineStageStatus, TimeBreakdown } from "../../../../types/pipeline";

export interface StageLogLine {
  stage: string;
  level: string;
  message: string;
  timestamp: string;
}

interface TimelineTabProps {
  stageStatuses: Record<string, PipelineStageStatus>;
  logs: StageLogLine[];
  timeBreakdown: TimeBreakdown | null;
  finalPdfPath: string | null;
  latexZipPath: string | null;
  onPreviewPdf: () => void;
  onDownloadPdf: () => void;
  onDownloadZip: () => void;
}

const ORDERED_STEPS = [
  { id: "outline", label: "1. Outline Planning", sub: "outline.json" },
  {
    id: "literature",
    label: "2A. Literature Verification",
    sub: "Search + Semantic Scholar (Parallel)",
  },
  {
    id: "plotting",
    label: "2B. PaperBanana Plotting",
    sub: "Matplotlib Sandbox + Image Critic (Parallel)",
  },
  { id: "section_writing", label: "3. Multimodal Section Writing", sub: "raw_draft_paper.tex" },
  {
    id: "content_refinement",
    label: "4. Closed-Loop Peer Review & Format",
    sub: "V0..Vn AgentReview + Grid Layout",
  },
];

export const TimelineTab: React.FC<TimelineTabProps> = ({
  stageStatuses,
  logs,
  timeBreakdown,
  finalPdfPath,
  latexZipPath,
  onPreviewPdf,
  onDownloadPdf,
  onDownloadZip,
}) => {
  const [expandedStage, setExpandedStage] = useState<string | null>("all");

  const filteredLogs =
    expandedStage === "all" || !expandedStage
      ? logs
      : logs.filter((l) => l.stage === expandedStage);

  const timingBars = timeBreakdown
    ? [
        { label: "Outline", secs: timeBreakdown.outline_secs, color: "#6366f1" },
        { label: "Literature", secs: timeBreakdown.literature_secs, color: "#0ea5e9" },
        { label: "Plotting", secs: timeBreakdown.plotting_secs, color: "#14b8a6" },
        { label: "Section Writing", secs: timeBreakdown.section_writing_secs, color: "#f59e0b" },
        {
          label: "Refinement",
          secs: timeBreakdown.content_refinement_secs + timeBreakdown.format_refinement_secs,
          color: "#ec4899",
        },
      ]
    : [];
  const maxSecs = Math.max(1, ...timingBars.map((b) => b.secs));

  return (
    <div className="flex flex-col gap-5 p-5">
      {/* Export Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
        <div>
          <h3 className="text-sm font-semibold">Pipeline Artifacts &amp; Export</h3>
          <p className="text-xs text-muted-foreground">
            {finalPdfPath
              ? `Final compiled paper ready: ${finalPdfPath}`
              : "Live outputs become downloadable once Step 4 compiles final_paper.pdf."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {finalPdfPath && (
            <Button size="sm" variant="outline" onClick={onPreviewPdf}>
              <Eye className="w-3.5 h-3.5" />
              Preview Final PDF
            </Button>
          )}
          <Button
            size="sm"
            variant="primary"
            disabled={!finalPdfPath}
            onClick={onDownloadPdf}
          >
            <Download className="w-3.5 h-3.5" />
            Download Final PDF
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={!latexZipPath}
            onClick={onDownloadZip}
          >
            <FileArchive className="w-3.5 h-3.5" />
            Download LaTeX Source (.zip)
          </Button>
        </div>
      </div>

      {/* 5-Step Progress Stepper */}
      <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
        {ORDERED_STEPS.map((step) => {
          const st = stageStatuses[step.id] ?? "pending";
          return (
            <button
              key={step.id}
              type="button"
              onClick={() =>
                setExpandedStage((prev) => (prev === step.id ? "all" : step.id))
              }
              className={`rounded-xl border p-3 text-left transition-colors cursor-pointer ${
                st === "running"
                  ? "border-primary bg-primary/5"
                  : st === "completed"
                  ? "border-emerald-500/40 bg-emerald-500/5"
                  : st === "failed"
                  ? "border-rose-500/40 bg-rose-500/5"
                  : "border-border bg-card"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <StageIcon status={st} />
                <Badge
                  size="sm"
                  variant={
                    st === "completed"
                      ? "success"
                      : st === "running"
                      ? "running"
                      : st === "failed"
                      ? "destructive"
                      : "outline"
                  }
                >
                  {st}
                </Badge>
              </div>
              <div className="text-xs font-semibold">{step.label}</div>
              <div className="text-[11px] text-muted-foreground mt-0.5">{step.sub}</div>
            </button>
          );
        })}
      </div>

      {/* Stage Timing Chart */}
      {timeBreakdown && (
        <div className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Stage Timing Breakdown (`time_breakdown.json`)
            </h4>
            <span className="text-xs font-mono font-medium">
              Total: {timeBreakdown.total_secs.toFixed(1)}s (retries:{" "}
              {timeBreakdown.retry_attempts})
            </span>
          </div>
          <div className="flex flex-col gap-2">
            {timingBars.map((bar) => (
              <div key={bar.label} className="grid grid-cols-12 items-center gap-2 text-xs">
                <span className="col-span-3 sm:col-span-2 text-muted-foreground">
                  {bar.label}
                </span>
                <div className="col-span-7 sm:col-span-9 h-3 rounded bg-muted overflow-hidden">
                  <div
                    className="h-full rounded transition-all"
                    style={{
                      width: `${Math.max(2, (bar.secs / maxSecs) * 100)}%`,
                      backgroundColor: bar.color,
                    }}
                  />
                </div>
                <span className="col-span-2 sm:col-span-1 text-right font-mono text-[11px]">
                  {bar.secs.toFixed(1)}s
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Live Logs Console */}
      <div className="rounded-xl border border-border bg-card overflow-hidden flex flex-col">
        <div className="px-4 py-2.5 border-b border-border flex items-center justify-between bg-muted/30">
          <button
            type="button"
            onClick={() => setExpandedStage((prev) => (prev ? null : "all"))}
            className="flex items-center gap-2 text-xs font-semibold cursor-pointer"
          >
            {expandedStage ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
            <Terminal className="w-3.5 h-3.5 text-primary" />
            <span>
              Live Execution Logs (
              {expandedStage && expandedStage !== "all" ? expandedStage : "All Stages"} •{" "}
              {filteredLogs.length})
            </span>
          </button>
          {expandedStage !== "all" && (
            <Button size="xs" variant="ghost" onClick={() => setExpandedStage("all")}>
              Show All
            </Button>
          )}
        </div>
        {expandedStage !== null && (
          <div className="max-h-80 overflow-y-auto p-3 font-mono text-[11px] bg-slate-950 text-slate-200 space-y-1">
            {filteredLogs.length === 0 ? (
              <div className="text-slate-500">Waiting for pipeline log events...</div>
            ) : (
              filteredLogs.map((entry, idx) => (
                <div key={idx} className="flex gap-2 leading-relaxed">
                  <span className="text-slate-500 shrink-0">
                    {entry.timestamp.slice(11, 19)}
                  </span>
                  <span className="text-sky-400 shrink-0">[{entry.stage}]</span>
                  <span
                    className={
                      entry.level === "error"
                        ? "text-rose-400"
                        : entry.level === "warn"
                        ? "text-amber-300"
                        : "text-slate-200"
                    }
                  >
                    {entry.message}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};

const StageIcon: React.FC<{ status: PipelineStageStatus }> = ({ status }) => {
  switch (status) {
    case "completed":
      return <CheckCircle2 className="w-4 h-4 text-emerald-500" />;
    case "running":
      return <Loader2 className="w-4 h-4 text-primary animate-spin" />;
    case "failed":
    case "cancelled":
      return <XCircle className="w-4 h-4 text-rose-500" />;
    case "skipped":
      return <SkipForward className="w-4 h-4 text-amber-500" />;
    default:
      return <Clock className="w-4 h-4 text-muted-foreground" />;
  }
};
