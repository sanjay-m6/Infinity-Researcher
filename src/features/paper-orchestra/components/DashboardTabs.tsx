import React, { useState } from "react";
import { ArrowLeft, OctagonX } from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { Badge } from "../../../components/ui/Badge";
import type {
  AgentReviewResult,
  CitationMapEntry,
  ContentWorklogEntry,
  FigureInfo,
  FormatWorklogEntry,
  Outline,
  PipelineStageStatus,
  PlottingResult,
  TimeBreakdown,
  UploadedFigureInput,
} from "../../../types/pipeline";
import { TimelineTab, type StageLogLine } from "./tabs/TimelineTab";
import { InputsTab } from "./tabs/InputsTab";
import { GalleryTab } from "./tabs/GalleryTab";
import { OutlineTab } from "./tabs/OutlineTab";
import { CitationMapTab } from "./tabs/CitationMapTab";
import { RefinementTab } from "./tabs/RefinementTab";
import { AutoratersTab } from "./tabs/AutoratersTab";

type TabId =
  | "timeline"
  | "inputs"
  | "gallery"
  | "outline"
  | "citations"
  | "refinement"
  | "autoraters";

interface DashboardTabsProps {
  runId: string | null;
  outputDir: string | null;
  isRunning: boolean;
  defaultModel: string;
  stageStatuses: Record<string, PipelineStageStatus>;
  logs: StageLogLine[];
  ideaMarkdown: string;
  experimentalLogMarkdown: string;
  uploadedFigures: UploadedFigureInput[];
  outline: Outline | null;
  outlineV1: Outline | null;
  citationMap: CitationMapEntry[];
  referencesBib: string;
  plottingResults: PlottingResult[];
  figuresInfo: FigureInfo[];
  reviewV0: AgentReviewResult | null;
  v0GridImages: string[];
  contentWorklog: ContentWorklogEntry[];
  formatWorklog: FormatWorklogEntry[];
  timeBreakdown: TimeBreakdown | null;
  finalPdfPath: string | null;
  latexZipPath: string | null;
  onCancelRun: () => void;
  onSwitchToInputStudio: () => void;
  onPreviewPdf: (pdfPath: string, title: string) => void;
  onDownloadPdf: (sourceFileName?: string) => void;
  onDownloadZip: () => void;
}

const TAB_ITEMS: Array<{ id: TabId; label: string }> = [
  { id: "timeline", label: "Progress Timeline" },
  { id: "inputs", label: "Inputs" },
  { id: "gallery", label: "Figures Gallery" },
  { id: "outline", label: "Outline" },
  { id: "citations", label: "Citation Map & BibTeX" },
  { id: "refinement", label: "Refinement Progress" },
  { id: "autoraters", label: "Autoraters Lab" },
];

export const DashboardTabs: React.FC<DashboardTabsProps> = ({
  runId,
  outputDir,
  isRunning,
  defaultModel,
  stageStatuses,
  logs,
  ideaMarkdown,
  experimentalLogMarkdown,
  uploadedFigures,
  outline,
  outlineV1,
  citationMap,
  referencesBib,
  plottingResults,
  figuresInfo,
  reviewV0,
  v0GridImages,
  contentWorklog,
  formatWorklog,
  timeBreakdown,
  finalPdfPath,
  latexZipPath,
  onCancelRun,
  onSwitchToInputStudio,
  onPreviewPdf,
  onDownloadPdf,
  onDownloadZip,
}) => {
  const [activeTab, setActiveTab] = useState<TabId>("timeline");

  return (
    <div className="flex flex-col h-full w-full min-h-0">
      {/* Top Run Bar */}
      <div className="px-5 py-3 border-b border-border bg-card/80 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <Button
            size="xs"
            variant="ghost"
            disabled={isRunning}
            onClick={onSwitchToInputStudio}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Input Studio
          </Button>
          <div className="text-xs font-mono font-semibold">
            Run: {runId ?? "preview"}
          </div>
          <Badge size="sm" variant={isRunning ? "running" : finalPdfPath ? "success" : "outline"}>
            {isRunning ? "Running" : finalPdfPath ? "Completed" : "Idle"}
          </Badge>
        </div>

        <div className="flex items-center gap-2">
          {isRunning && (
            <Button size="sm" variant="destructive" onClick={onCancelRun}>
              <OctagonX className="w-3.5 h-3.5" />
              Cancel Run
            </Button>
          )}
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="px-5 border-b border-border bg-background flex items-center gap-1 overflow-x-auto shrink-0">
        {TAB_ITEMS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab Body */}
      <div className="flex-1 min-h-0 overflow-y-auto">
        {activeTab === "timeline" && (
          <TimelineTab
            stageStatuses={stageStatuses}
            logs={logs}
            timeBreakdown={timeBreakdown}
            finalPdfPath={finalPdfPath}
            latexZipPath={latexZipPath}
            onPreviewPdf={() =>
              finalPdfPath && onPreviewPdf(finalPdfPath, "Final Compiled Paper")
            }
            onDownloadPdf={() => onDownloadPdf("final_paper.pdf")}
            onDownloadZip={onDownloadZip}
          />
        )}
        {activeTab === "inputs" && (
          <InputsTab
            ideaMarkdown={ideaMarkdown}
            experimentalLogMarkdown={experimentalLogMarkdown}
          />
        )}
        {activeTab === "gallery" && (
          <GalleryTab
            outputDir={outputDir}
            uploadedFigures={uploadedFigures}
            plottingResults={plottingResults}
            figuresInfo={figuresInfo}
          />
        )}
        {activeTab === "outline" && (
          <OutlineTab outline={outline} outlineV1={outlineV1} />
        )}
        {activeTab === "citations" && (
          <CitationMapTab citationMap={citationMap} referencesBib={referencesBib} />
        )}
        {activeTab === "refinement" && (
          <RefinementTab
            outputDir={outputDir}
            reviewV0={reviewV0}
            v0GridImages={v0GridImages}
            contentWorklog={contentWorklog}
            formatWorklog={formatWorklog}
            onPreviewVersionPdf={onPreviewPdf}
            onDownloadVersionPdf={(name) => onDownloadPdf(name)}
          />
        )}
        {activeTab === "autoraters" && (
          <AutoratersTab
            defaultModel={defaultModel}
            activeFinalPdfPath={finalPdfPath}
          />
        )}
      </div>
    </div>
  );
};
