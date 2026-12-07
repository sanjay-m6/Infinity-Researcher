import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Download, Eye, Sparkles } from "lucide-react";
import { Badge } from "../../../../components/ui/Badge";
import { Button } from "../../../../components/ui/Button";
import { readPipelineBinaryFile } from "../../../../lib/desktop-api/paperOrchestra";
import type {
  AgentReviewResult,
  ContentWorklogEntry,
  FormatWorklogEntry,
  RefinementOutcome,
  ReviewScores,
} from "../../../../types/pipeline";

interface RefinementTabProps {
  outputDir: string | null;
  reviewV0: AgentReviewResult | null;
  v0GridImages: string[];
  contentWorklog: ContentWorklogEntry[];
  formatWorklog: FormatWorklogEntry[];
  onPreviewVersionPdf: (pdfPath: string, title: string) => void;
  onDownloadVersionPdf: (sourceFileName: string) => void;
}

export const RefinementTab: React.FC<RefinementTabProps> = ({
  outputDir,
  reviewV0,
  v0GridImages,
  contentWorklog,
  formatWorklog,
  onPreviewVersionPdf,
  onDownloadVersionPdf,
}) => {
  const [expandedRound, setExpandedRound] = useState<number | null>(0);
  const [gridDataUrls, setGridDataUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!outputDir) return;
    let active = true;
    const allPaths = [
      ...v0GridImages,
      ...contentWorklog.flatMap((w) => w.grid_images),
      ...formatWorklog.flatMap((f) => f.grid_images),
    ];

    const loadGrids = async () => {
      for (const p of allPaths) {
        if (!p || gridDataUrls[p]) continue;
        try {
          const b64 = await readPipelineBinaryFile(outputDir, p);
          if (active) {
            setGridDataUrls((prev) => ({
              ...prev,
              [p]: `data:image/png;base64,${b64}`,
            }));
          }
        } catch {
          // ignore unreadable snapshot
        }
      }
    };

    loadGrids();
    return () => {
      active = false;
    };
  }, [outputDir, v0GridImages, contentWorklog, formatWorklog, gridDataUrls]);

  // Build trajectory points V0..Vn
  const trajectory = [
    ...(reviewV0
      ? [
          {
            label: "V0",
            overall: reviewV0.Overall,
            clarity: reviewV0.Clarity,
            soundness: reviewV0.Soundness,
            presentation: reviewV0.Presentation,
          },
        ]
      : []),
    ...contentWorklog.map((entry) => ({
      label: `V${entry.round}`,
      overall: entry.scores_after.Overall,
      clarity: entry.scores_after.Clarity,
      soundness: entry.scores_after.Soundness,
      presentation: entry.scores_after.Presentation,
    })),
  ];

  const chartW = 540;
  const chartH = 170;
  const padX = 36;
  const padY = 20;
  const plotW = chartW - padX * 2;
  const plotH = chartH - padY * 2;

  const toX = (idx: number, total: number) =>
    total <= 1 ? padX + plotW / 2 : padX + (idx / (total - 1)) * plotW;
  const toY = (overall: number) =>
    padY + plotH - ((Math.min(10, Math.max(1, overall)) - 1) / 9) * plotH;

  const polylinePts = trajectory
    .map((pt, i) => `${toX(i, trajectory.length)},${toY(pt.overall)}`)
    .join(" ");

  return (
    <div className="flex flex-col gap-6 p-5">
      {/* Trajectory Chart */}
      <section className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              AgentReview Score Trajectory (`V0..Vn`, Overall 1–10)
            </h3>
          </div>
          {trajectory.length > 0 && (
            <Badge size="sm" variant="primary">
              Latest Overall: {trajectory[trajectory.length - 1].overall}/10
            </Badge>
          )}
        </div>

        {trajectory.length === 0 ? (
          <p className="text-xs text-muted-foreground py-6 text-center">
            Score trajectory appears once Step 4 compiles V0 baseline and runs AgentReview.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className="w-full max-w-2xl h-44 text-foreground"
              role="img"
              aria-label="Overall review score trajectory chart"
            >
              {[2, 4, 6, 8, 10].map((tick) => {
                const y = toY(tick);
                return (
                  <g key={tick}>
                    <line
                      x1={padX}
                      x2={chartW - padX}
                      y1={y}
                      y2={y}
                      stroke="currentColor"
                      strokeOpacity={0.12}
                      strokeDasharray="3 3"
                    />
                    <text
                      x={padX - 8}
                      y={y + 4}
                      fontSize="10"
                      textAnchor="end"
                      fill="currentColor"
                      opacity={0.6}
                    >
                      {tick}
                    </text>
                  </g>
                );
              })}

              {trajectory.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#6366f1"
                  strokeWidth="2.5"
                  points={polylinePts}
                />
              )}

              {trajectory.map((pt, idx) => {
                const cx = toX(idx, trajectory.length);
                const cy = toY(pt.overall);
                return (
                  <g key={pt.label}>
                    <circle cx={cx} cy={cy} r="5" fill="#6366f1" stroke="#ffffff" strokeWidth="1.5" />
                    <text
                      x={cx}
                      y={cy - 10}
                      fontSize="11"
                      fontWeight="600"
                      textAnchor="middle"
                      fill="currentColor"
                    >
                      {pt.overall}
                    </text>
                    <text
                      x={cx}
                      y={chartH - 4}
                      fontSize="10"
                      textAnchor="middle"
                      fill="currentColor"
                      opacity={0.7}
                    >
                      {pt.label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </section>

      {/* V0 Baseline Card */}
      {reviewV0 && (
        <section className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-4 py-3 flex items-center justify-between bg-muted/30">
            <button
              type="button"
              onClick={() => setExpandedRound((p) => (p === 0 ? null : 0))}
              className="flex items-center gap-2 text-xs font-semibold cursor-pointer"
            >
              {expandedRound === 0 ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronRight className="w-4 h-4" />
              )}
              <span>Baseline Draft V0 (`initial_draft.pdf`)</span>
              <Badge size="sm" variant={reviewV0.Decision === "Accept" ? "success" : "warning"}>
                Overall {reviewV0.Overall}/10 • {reviewV0.Decision}
              </Badge>
            </button>
            <div className="flex gap-1.5">
              {outputDir && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    onPreviewVersionPdf(`${outputDir}/initial_draft.pdf`, "Baseline V0 PDF")
                  }
                >
                  <Eye className="w-3 h-3" />
                  Preview PDF
                </Button>
              )}
              <Button
                size="xs"
                variant="outline"
                onClick={() => onDownloadVersionPdf("initial_draft.pdf")}
              >
                <Download className="w-3 h-3" />
                Save
              </Button>
            </div>
          </div>
          {expandedRound === 0 && (
            <div className="p-4 space-y-3 text-xs border-t border-border">
              <p className="text-muted-foreground">{reviewV0.Summary}</p>
              <SubAxesRow
                axes={{
                  Originality: reviewV0.Originality,
                  Quality: reviewV0.Quality,
                  Clarity: reviewV0.Clarity,
                  Significance: reviewV0.Significance,
                  Soundness: reviewV0.Soundness,
                  Presentation: reviewV0.Presentation,
                  Contribution: reviewV0.Contribution,
                }}
              />
              {v0GridImages.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
                  {v0GridImages.map((gp) =>
                    gridDataUrls[gp] ? (
                      <img
                        key={gp}
                        src={gridDataUrls[gp]}
                        alt="V0 2x2 page snapshot"
                        className="rounded-lg border border-border bg-white"
                      />
                    ) : null
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* V1..Vn Refinement Iteration Cards */}
      {contentWorklog.map((entry) => {
        const isOpen = expandedRound === entry.round;
        return (
          <section
            key={entry.round}
            className="rounded-xl border border-border bg-card overflow-hidden"
          >
            <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-muted/30">
              <button
                type="button"
                onClick={() =>
                  setExpandedRound((p) => (p === entry.round ? null : entry.round))
                }
                className="flex items-center gap-2 text-xs font-semibold cursor-pointer"
              >
                {isOpen ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
                <span>Content Refinement V{entry.round}</span>
                <OutcomeBadge outcome={entry.outcome} />
                <Badge size="sm" variant="outline">
                  {entry.scores_before.Overall} → {entry.scores_after.Overall} (Gain +
                  {entry.total_gain} / Drop -{entry.total_drop})
                </Badge>
              </button>
              <div className="flex gap-1.5">
                {entry.pdf_path && (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      onPreviewVersionPdf(entry.pdf_path!, `Refined Draft V${entry.round}`)
                    }
                  >
                    <Eye className="w-3 h-3" />
                    Preview PDF
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => onDownloadVersionPdf(`refined_paper_v${entry.round}.pdf`)}
                >
                  <Download className="w-3 h-3" />
                  Save
                </Button>
              </div>
            </div>

            {isOpen && (
              <div className="p-4 space-y-3 text-xs border-t border-border">
                <SubAxesRow axes={entry.scores_after} deltas={entry.deltas} />

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-border bg-background p-3 space-y-1">
                    <div className="font-semibold">Addressed Weaknesses</div>
                    <ul className="list-disc list-inside text-muted-foreground space-y-0.5">
                      {(entry.agent_plan.addressed_weaknesses ?? []).map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-lg border border-border bg-background p-3 space-y-1">
                    <div className="font-semibold">Actions Taken</div>
                    <ul className="list-disc list-inside text-muted-foreground space-y-0.5">
                      {(entry.agent_plan.actions_taken ?? []).map((a, i) => (
                        <li key={i}>{a}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                {entry.grid_images.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {entry.grid_images.map((gp) =>
                      gridDataUrls[gp] ? (
                        <img
                          key={gp}
                          src={gridDataUrls[gp]}
                          alt={`V${entry.round} 2x2 grid`}
                          className="rounded-lg border border-border bg-white"
                        />
                      ) : null
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        );
      })}

      {/* Format Refinement Audit */}
      <section className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Visual Format Refinement Audit (`format_refinement_worklog.json`)
          </h4>
          <Badge size="sm" variant="outline">
            {formatWorklog.length} formatting rounds
          </Badge>
        </div>
        {formatWorklog.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No formatting modifications were required (or formatting loops skipped).
          </p>
        ) : (
          <div className="space-y-3">
            {formatWorklog.map((fmt) => (
              <div
                key={fmt.round}
                className="rounded-lg border border-border bg-background p-3 text-xs space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Format Candidate V{fmt.round}</span>
                  <Badge
                    size="sm"
                    variant={
                      fmt.outcome === "ACCEPTED_COMPILE_SUCCESS"
                        ? "success"
                        : "destructive"
                    }
                  >
                    {fmt.outcome}
                  </Badge>
                </div>
                <pre className="rounded bg-slate-950 text-slate-200 p-2.5 text-[11px] font-mono overflow-auto max-h-56">
                  {JSON.stringify(fmt.review, null, 2)}
                </pre>
                {fmt.compile_error && (
                  <div className="text-rose-600 dark:text-rose-400 font-mono text-[11px]">
                    {fmt.compile_error}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

const OutcomeBadge: React.FC<{ outcome: RefinementOutcome }> = ({ outcome }) => {
  const variant =
    outcome === "ACCEPTED_SCORE_INCREASE" || outcome === "ACCEPTED_NEUTRAL_IMPROVEMENT"
      ? "success"
      : "destructive";
  return (
    <Badge size="sm" variant={variant}>
      {outcome}
    </Badge>
  );
};

type SubAxisScores = Pick<
  ReviewScores,
  | "Originality"
  | "Quality"
  | "Clarity"
  | "Significance"
  | "Soundness"
  | "Presentation"
  | "Contribution"
>;

const SubAxesRow: React.FC<{
  axes: SubAxisScores;
  deltas?: Record<string, number>;
}> = ({ axes, deltas }) => {
  const keys: Array<keyof SubAxisScores> = [
    "Originality",
    "Quality",
    "Clarity",
    "Significance",
    "Soundness",
    "Presentation",
    "Contribution",
  ];
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
      {keys.map((k) => {
        const val = axes[k] ?? 0;
        const delta = deltas?.[k];
        return (
          <div
            key={k}
            className="rounded-lg border border-border bg-background px-2.5 py-1.5 flex flex-col"
          >
            <span className="text-[10px] text-muted-foreground">{k}</span>
            <div className="flex items-baseline gap-1 font-mono font-semibold text-xs">
              <span>{val}/4</span>
              {delta !== undefined && delta !== 0 && (
                <span
                  className={
                    delta > 0 ? "text-emerald-600 text-[10px]" : "text-rose-500 text-[10px]"
                  }
                >
                  {delta > 0 ? `+${delta}` : delta}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
