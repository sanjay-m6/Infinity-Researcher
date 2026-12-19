import React, { useCallback, useEffect, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { useApp } from "../../context/AppContext";
import { getErrorMessage, isTauriEnvironment } from "../../lib/tauri-bridge";
import {
  cancelPaperPipeline,
  checkPaperOrchestraHealth,
  exportLatexZip,
  getPaperOrchestraSettings,
  getPipelineRunArtifacts,
  installBuiltinTexEngine,
  listAvailableExamples,
  listAvailableTemplates,
  loadExampleById,
  runUpstreamResearch,
  savePaperOrchestraSettings,
  savePipelinePdfToPath,
  startPaperPipeline,
  subscribePipelineEvents,
  subscribeTexInstallProgress,
} from "../../lib/desktop-api/paperOrchestra";
import type {
  AgentReviewResult,
  CitationMapEntry,
  ContentWorklogEntry,
  EnvironmentHealth,
  ExampleDescriptor,
  FigureInfo,
  FormatWorklogEntry,
  MaskedOrchestratorSettings,
  Outline,
  PipelineEvent,
  PipelineStageStatus,
  PlottingResult,
  SaveOrchestratorSettingsRequest,
  TemplateDescriptor,
  TexInstallProgress,
  TimeBreakdown,
  UploadedFigureInput,
} from "../../types/pipeline";
import {
  OrchestratorSidebar,
  type OrchestratorConfigState,
} from "./components/OrchestratorSidebar";
import { InputStudio } from "./components/InputStudio";
import { TemplateSelectorView } from "./components/TemplateSelectorView";
import { DashboardTabs } from "./components/DashboardTabs";
import { PdfCanvasModal } from "./components/PdfCanvasModal";
import type { StageLogLine } from "./components/tabs/TimelineTab";

function getCurrentMonthCutoff(): string {
  const d = new Date();
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

const MODEL_CONFIG_STORAGE_KEY = "po_orchestra_model_config_v1";

function loadInitialModelConfig(): Pick<
  OrchestratorConfigState,
  | "writerModel"
  | "reflectionModel"
  | "plottingModel"
  | "imageModel"
  | "writerProviderId"
  | "reflectionProviderId"
  | "plottingProviderId"
  | "imageProviderId"
> {
  const defaults = {
    writerModel: "gemini-3.1-pro-preview",
    reflectionModel: "gemini-3.1-pro-preview",
    plottingModel: "gemini-3.1-pro-preview",
    imageModel: "gemini-3-pro-image-preview",
    writerProviderId: "gemini_api",
    reflectionProviderId: "gemini_api",
    plottingProviderId: "gemini_api",
    imageProviderId: "gemini_api",
  };
  try {
    const raw = localStorage.getItem(MODEL_CONFIG_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<typeof defaults>;
    return {
      writerModel: parsed.writerModel || defaults.writerModel,
      reflectionModel: parsed.reflectionModel || defaults.reflectionModel,
      plottingModel: parsed.plottingModel || defaults.plottingModel,
      imageModel: parsed.imageModel || defaults.imageModel,
      writerProviderId: parsed.writerProviderId || defaults.writerProviderId,
      reflectionProviderId: parsed.reflectionProviderId || defaults.reflectionProviderId,
      plottingProviderId: parsed.plottingProviderId || defaults.plottingProviderId,
      imageProviderId: parsed.imageProviderId || defaults.imageProviderId,
    };
  } catch {
    return defaults;
  }
}

export const PaperOrchestraView: React.FC = () => {
  const { showToast, papers } = useApp();
  const [phase, setPhase] = useState<"studio" | "template-selector" | "dashboard">("studio");

  // Config & environment state
  const [config, setConfig] = useState<OrchestratorConfigState>(() => ({
    ...loadInitialModelConfig(),
    templateDirOrId: "cvpr2025",
    researchCutoff: getCurrentMonthCutoff(),
    usePlotting: true,
    plottingMaxCriticRounds: 3,
    maxReflections: 3,
    maxFormattingLoops: 1,
    recipientEmail: "",
  }));

  useEffect(() => {
    try {
      localStorage.setItem(
        MODEL_CONFIG_STORAGE_KEY,
        JSON.stringify({
          writerModel: config.writerModel,
          reflectionModel: config.reflectionModel,
          plottingModel: config.plottingModel,
          imageModel: config.imageModel,
          writerProviderId: config.writerProviderId,
          reflectionProviderId: config.reflectionProviderId,
          plottingProviderId: config.plottingProviderId,
          imageProviderId: config.imageProviderId,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [
    config.writerModel,
    config.reflectionModel,
    config.plottingModel,
    config.imageModel,
    config.writerProviderId,
    config.reflectionProviderId,
    config.plottingProviderId,
    config.imageProviderId,
  ]);
  const [templates, setTemplates] = useState<TemplateDescriptor[]>([]);
  const [examples, setExamples] = useState<ExampleDescriptor[]>([]);
  const [selectedExampleId, setSelectedExampleId] = useState("cvpr_example");
  const [health, setHealth] = useState<EnvironmentHealth | null>(null);
  const [settings, setSettings] = useState<MaskedOrchestratorSettings | null>(null);
  const [isLoadingExample, setIsLoadingExample] = useState(false);
  const [isCheckingHealth, setIsCheckingHealth] = useState(false);
  const [isInstallingTex, setIsInstallingTex] = useState(false);
  const [texInstallProgress, setTexInstallProgress] = useState<TexInstallProgress | null>(null);

  // Phase 1 inputs
  const [ideaMarkdown, setIdeaMarkdown] = useState("");
  const [experimentalLogMarkdown, setExperimentalLogMarkdown] = useState("");
  const [uploadedFigures, setUploadedFigures] = useState<UploadedFigureInput[]>([]);
  const [isRunningUpstream, setIsRunningUpstream] = useState(false);
  const [isStartingPipeline, setIsStartingPipeline] = useState(false);

  // Phase 2 run state & artifacts
  const [runId, setRunId] = useState<string | null>(null);
  const [outputDir, setOutputDir] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [stageStatuses, setStageStatuses] = useState<Record<string, PipelineStageStatus>>({});
  const [logs, setLogs] = useState<StageLogLine[]>([]);
  const [outline, setOutline] = useState<Outline | null>(null);
  const [outlineV1, setOutlineV1] = useState<Outline | null>(null);
  const [citationMap, setCitationMap] = useState<CitationMapEntry[]>([]);
  const [referencesBib, setReferencesBib] = useState("");
  const [plottingResults, setPlottingResults] = useState<PlottingResult[]>([]);
  const [figuresInfo, setFiguresInfo] = useState<FigureInfo[]>([]);
  const [reviewV0, setReviewV0] = useState<AgentReviewResult | null>(null);
  const [v0GridImages, setV0GridImages] = useState<string[]>([]);
  const [contentWorklog, setContentWorklog] = useState<ContentWorklogEntry[]>([]);
  const [formatWorklog, setFormatWorklog] = useState<FormatWorklogEntry[]>([]);
  const [timeBreakdown, setTimeBreakdown] = useState<TimeBreakdown | null>(null);
  const [finalPdfPath, setFinalPdfPath] = useState<string | null>(null);
  const [latexZipPath, setLatexZipPath] = useState<string | null>(null);

  // Offline PDF canvas modal
  const [pdfPreviewTarget, setPdfPreviewTarget] = useState<{
    path: string;
    title: string;
  } | null>(null);

  const refreshHealthAndSettings = useCallback(async () => {
    setIsCheckingHealth(true);
    try {
      const [h, s, tpls, exs] = await Promise.all([
        checkPaperOrchestraHealth(),
        getPaperOrchestraSettings(),
        listAvailableTemplates(),
        listAvailableExamples(),
      ]);
      setHealth(h);
      setSettings(s);
      setTemplates(tpls);
      setExamples(exs);
    } catch (err) {
      showToast(getErrorMessage(err, "Failed checking PaperOrchestra health."), "error");
    } finally {
      setIsCheckingHealth(false);
    }
  }, [showToast]);

  useEffect(() => {
    refreshHealthAndSettings();
  }, [refreshHealthAndSettings]);

  // Accept incoming Research Proposal handoffs from Paper Comparison Studio
  useEffect(() => {
    const applyProposalHandoff = (payload: { title?: string; markdown?: string } | null) => {
      const md = payload?.markdown?.trim();
      if (!md) return;
      setIdeaMarkdown((prev) => {
        if (!prev.trim()) return md;
        if (prev.includes(md)) return prev;
        return `${prev.trim()}\n\n---\n\n${md}`;
      });
      setPhase("studio");
      try {
        localStorage.removeItem("paper_orchestra_proposal_handoff_v1");
      } catch {
        // ignore
      }
    };

    try {
      const raw = localStorage.getItem("paper_orchestra_proposal_handoff_v1");
      if (raw) {
        applyProposalHandoff(JSON.parse(raw) as { title?: string; markdown?: string });
      }
    } catch {
      // ignore invalid JSON
    }

    const onLoadProposal = (evt: Event) => {
      const custom = evt as CustomEvent<{ title?: string; markdown?: string }>;
      if (custom.detail) {
        applyProposalHandoff(custom.detail);
      }
    };

    window.addEventListener("paper-orchestra:load-proposal", onLoadProposal);
    return () => {
      window.removeEventListener("paper-orchestra:load-proposal", onLoadProposal);
    };
  }, []);

  const hydrateRunSnapshot = useCallback(async (dir: string) => {
    if (!isTauriEnvironment()) return;
    try {
      const snap = await getPipelineRunArtifacts(dir);
      setOutline(snap.outline);
      setOutlineV1(snap.outline_v1);
      setCitationMap(snap.citation_map);
      setReferencesBib(snap.references_bib);
      if (snap.plotting_results.length > 0) setPlottingResults(snap.plotting_results);
      if (snap.figures_info.length > 0) setFiguresInfo(snap.figures_info);
      if (snap.review_v0) setReviewV0(snap.review_v0);
      if (snap.v0_grid_images.length > 0) setV0GridImages(snap.v0_grid_images);
      if (snap.content_worklog.length > 0) setContentWorklog(snap.content_worklog);
      if (snap.format_worklog.length > 0) setFormatWorklog(snap.format_worklog);
      if (snap.time_breakdown) setTimeBreakdown(snap.time_breakdown);
      if (snap.final_pdf_path) setFinalPdfPath(snap.final_pdf_path);
      if (snap.latex_zip_path) setLatexZipPath(snap.latex_zip_path);
    } catch {
      // Ignore partial snapshot races while files are still writing
    }
  }, []);

  // Keep refs in sync so event listener never unsubscribes mid-run or leaks foreign events when runId is null
  const activeRunIdRef = React.useRef<string | null>(runId);
  const activeOutputDirRef = React.useRef<string | null>(outputDir);
  useEffect(() => {
    activeRunIdRef.current = runId;
  }, [runId]);
  useEffect(() => {
    activeOutputDirRef.current = outputDir;
  }, [outputDir]);

  // Subscribe to Tauri PaperOrchestra event channels (single stable subscription)
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let mounted = true;
    const setup = async () => {
      const fn = await subscribePipelineEvents((ev: PipelineEvent) => {
        const expectedRunId = activeRunIdRef.current;
        if (ev.run_id !== "upstream") {
          if (!expectedRunId || ev.run_id !== expectedRunId) return;
        }
        const currOut = activeOutputDirRef.current;
        if (ev.type === "log") {
          setLogs((prev) => [
            ...prev.slice(-400),
            {
              stage: ev.stage,
              level: ev.level,
              message: ev.message,
              timestamp: ev.timestamp,
            },
          ]);
        } else if (ev.type === "step") {
          setStageStatuses((prev) => ({ ...prev, [ev.stage]: ev.status }));
          if (ev.status === "completed" && currOut) {
            hydrateRunSnapshot(currOut);
          }
        } else if (ev.type === "figure") {
          setPlottingResults((prev) => [
            ...prev.filter((p) => p.figure_id !== ev.result.figure_id),
            ev.result,
          ]);
        } else if (ev.type === "review") {
          if (ev.version === 0) {
            setReviewV0(ev.review);
          } else if (ev.entry) {
            setContentWorklog((prev) => [
              ...prev.filter((w) => w.round !== ev.entry!.round),
              ev.entry!,
            ]);
          }
        } else if (ev.type === "complete") {
          setFinalPdfPath(ev.final_pdf_path);
          setLatexZipPath(ev.latex_zip_path);
          setTimeBreakdown(ev.time_breakdown);
          setIsRunning(false);
          if (currOut) hydrateRunSnapshot(currOut);
          showToast("PaperOrchestra run completed successfully!", "success");
        } else if (ev.type === "error") {
          setIsRunning(false);
          showToast(
            ev.cancelled ? "PaperOrchestra run cancelled." : `Pipeline failed: ${ev.error}`,
            ev.cancelled ? "info" : "error"
          );
        }
      });
      if (mounted) {
        unlisten = fn;
      } else {
        fn();
      }
    };
    void setup();
    return () => {
      mounted = false;
      unlisten?.();
    };
  }, [hydrateRunSnapshot, showToast]);

  const handleLoadExample = async (exampleId: string) => {
    setIsLoadingExample(true);
    try {
      const ex = await loadExampleById(exampleId);
      setIdeaMarkdown(ex.idea_markdown);
      setExperimentalLogMarkdown(ex.experimental_log_markdown);
      setUploadedFigures(ex.figures);
      setConfig((prev) => ({
        ...prev,
        templateDirOrId: ex.template_id,
        researchCutoff: ex.research_cutoff,
      }));
      setPhase("studio");
      showToast(`Loaded example: ${ex.name}`, "success");
    } catch (err) {
      showToast(getErrorMessage(err, "Failed loading example."), "error");
    } finally {
      setIsLoadingExample(false);
    }
  };

  const handleInstallBuiltinTex = async () => {
    setIsInstallingTex(true);
    setTexInstallProgress({
      stage: "starting",
      downloaded_bytes: 0,
      total_bytes: null,
      percent: 0,
      message: "Starting Built-in Tectonic installation...",
    });
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await subscribeTexInstallProgress((prog) => {
        setTexInstallProgress(prog);
      });
      await installBuiltinTexEngine();
      await refreshHealthAndSettings();
      showToast("Built-in TeX compiler (Tectonic) installed and ready!", "success");
    } catch (err) {
      showToast(getErrorMessage(err, "Failed installing built-in TeX engine."), "error");
    } finally {
      unlisten?.();
      setIsInstallingTex(false);
    }
  };

  const handleSaveSettings = async (req: SaveOrchestratorSettingsRequest) => {
    const updated = await savePaperOrchestraSettings(req);
    setSettings(updated);
    const updatedHealth = await checkPaperOrchestraHealth();
    setHealth(updatedHealth);
    showToast("PaperOrchestra configuration saved.", "success");
  };

  const handleRunUpstream = async (params: {
    topic: string;
    seedContext: string;
    modelName: string;
    maxIterations: number;
    runExperiments: boolean;
  }) => {
    setIsRunningUpstream(true);
    try {
      const res = await runUpstreamResearch({
        topic: params.topic,
        seed_context: params.seedContext,
        model_name: params.modelName,
        max_iterations: params.maxIterations,
        run_experiments: params.runExperiments,
      });
      setIdeaMarkdown(res.idea_markdown);
      setExperimentalLogMarkdown(res.experimental_log_markdown);
      if (res.generated_figures.length > 0) {
        setUploadedFigures((prev) => [...prev, ...res.generated_figures]);
      }
      showToast(
        `Upstream research finished (${res.scripts.length} iterations) and populated Input Studio!`,
        "success"
      );
    } catch (err) {
      showToast(getErrorMessage(err, "Upstream research execution failed."), "error");
    } finally {
      setIsRunningUpstream(false);
    }
  };

  const handleBeginWriting = async () => {
    setIsStartingPipeline(true);
    try {
      setStageStatuses({});
      setLogs([]);
      setOutline(null);
      setOutlineV1(null);
      setCitationMap([]);
      setReferencesBib("");
      setPlottingResults([]);
      setFiguresInfo([]);
      setReviewV0(null);
      setV0GridImages([]);
      setContentWorklog([]);
      setFormatWorklog([]);
      setTimeBreakdown(null);
      setFinalPdfPath(null);
      setLatexZipPath(null);

      const started = await startPaperPipeline({
        idea_markdown: ideaMarkdown,
        experimental_log_markdown: experimentalLogMarkdown,
        uploaded_figures: uploadedFigures,
        template_dir_or_id: config.templateDirOrId,
        writer_model_name: config.writerModel,
        reflection_model_name: config.reflectionModel,
        plotting_model_name: config.plottingModel,
        image_model_name: config.imageModel,
        writer_provider_id: config.writerProviderId,
        reflection_provider_id: config.reflectionProviderId,
        plotting_provider_id: config.plottingProviderId,
        image_provider_id: config.imageProviderId,
        research_cutoff: config.researchCutoff,
        use_plotting: config.usePlotting,
        plotting_max_critic_rounds: config.plottingMaxCriticRounds,
        max_reflections: config.maxReflections,
        max_formatting_loops: config.maxFormattingLoops,
        recipient_email: config.recipientEmail.trim() || undefined,
      });

      setRunId(started.run_id);
      setOutputDir(started.output_dir);
      setIsRunning(true);
      setPhase("dashboard");
    } catch (err) {
      showToast(getErrorMessage(err, "Failed starting paper pipeline."), "error");
    } finally {
      setIsStartingPipeline(false);
    }
  };

  const handleCancelRun = async () => {
    if (!runId) return;
    await cancelPaperPipeline(runId);
    showToast("Cancellation requested — halting active subprocesses...", "info");
  };

  const handleBrowseCustomTemplateFolder = async () => {
    if (!isTauriEnvironment()) {
      showToast("Custom template folder selection requires the desktop app.", "info");
      return;
    }
    try {
      const picked = await open({ directory: true, multiple: false });
      if (typeof picked === "string" && picked.trim().length > 0) {
        setConfig((prev) => ({ ...prev, templateDirOrId: picked }));
        setPhase("studio");
        showToast(`Applied custom template: ${picked}`, "success");
      }
    } catch (err) {
      showToast(getErrorMessage(err, "Failed applying custom template folder."), "error");
    }
  };

  const handleDownloadPdf = async (sourceName = "final_paper.pdf") => {
    if (!outputDir || !isTauriEnvironment()) return;
    const dest = await save({
      defaultPath: sourceName,
      filters: [{ name: "PDF Document", extensions: ["pdf"] }],
    });
    if (dest) {
      await savePipelinePdfToPath(outputDir, dest, sourceName);
      showToast(`Saved PDF to ${dest}`, "success");
    }
  };

  const handleDownloadZip = async () => {
    if (!outputDir || !isTauriEnvironment()) return;
    const dest = await save({
      defaultPath: "latex_source.zip",
      filters: [{ name: "Zip Archive", extensions: ["zip"] }],
    });
    if (dest) {
      await exportLatexZip(outputDir, dest);
      showToast(`Exported LaTeX source bundle to ${dest}`, "success");
    }
  };

  return (
    <div className="flex h-full w-full min-h-0 bg-background text-foreground overflow-hidden">
      <OrchestratorSidebar
        config={config}
        onChange={setConfig}
        templates={templates}
        examples={examples}
        selectedExampleId={selectedExampleId}
        onSelectExampleId={setSelectedExampleId}
        health={health}
        settings={settings}
        isLoadingExample={isLoadingExample}
        isCheckingHealth={isCheckingHealth}
        isInstallingTex={isInstallingTex}
        texInstallProgress={texInstallProgress}
        isRunning={isRunning}
        onLoadExample={handleLoadExample}
        onRefreshHealth={refreshHealthAndSettings}
        onInstallBuiltinTex={handleInstallBuiltinTex}
        onSaveSettings={handleSaveSettings}
        onOpenTemplateSelector={() => setPhase("template-selector")}
      />

      <div className="flex-1 min-w-0 h-full overflow-y-auto flex flex-col">
        {phase === "studio" ? (
          <InputStudio
            ideaMarkdown={ideaMarkdown}
            experimentalLogMarkdown={experimentalLogMarkdown}
            uploadedFigures={uploadedFigures}
            libraryPapers={papers}
            activeTemplate={
              templates.find(
                (t) =>
                  t.id === config.templateDirOrId ||
                  t.path === config.templateDirOrId
              ) ?? null
            }
            defaultModel={config.writerModel}
            isRunningUpstream={isRunningUpstream}
            isStartingPipeline={isStartingPipeline}
            onIdeaChange={setIdeaMarkdown}
            onExperimentalLogChange={setExperimentalLogMarkdown}
            onFiguresChange={setUploadedFigures}
            onRunUpstream={handleRunUpstream}
            onBeginWriting={handleBeginWriting}
            onOpenTemplateSelector={() => setPhase("template-selector")}
          />
        ) : phase === "template-selector" ? (
          <TemplateSelectorView
            templates={templates}
            activeTemplateId={config.templateDirOrId}
            health={health}
            isInstallingTex={isInstallingTex}
            onApplyTemplate={(tplId) => {
              setConfig((prev) => ({ ...prev, templateDirOrId: tplId }));
              setPhase("studio");
              showToast(`Applied template: ${tplId}`, "success");
            }}
            onBrowseCustomFolder={handleBrowseCustomTemplateFolder}
            onInstallBuiltinTex={handleInstallBuiltinTex}
            onBackToStudio={() => setPhase("studio")}
          />
        ) : (
          <DashboardTabs
            runId={runId}
            outputDir={outputDir}
            isRunning={isRunning}
            defaultModel={config.reflectionModel}
            stageStatuses={stageStatuses}
            logs={logs}
            ideaMarkdown={ideaMarkdown}
            experimentalLogMarkdown={experimentalLogMarkdown}
            uploadedFigures={uploadedFigures}
            outline={outline}
            outlineV1={outlineV1}
            citationMap={citationMap}
            referencesBib={referencesBib}
            plottingResults={plottingResults}
            figuresInfo={figuresInfo}
            reviewV0={reviewV0}
            v0GridImages={v0GridImages}
            contentWorklog={contentWorklog}
            formatWorklog={formatWorklog}
            timeBreakdown={timeBreakdown}
            finalPdfPath={finalPdfPath}
            latexZipPath={latexZipPath}
            onCancelRun={handleCancelRun}
            onSwitchToInputStudio={() => setPhase("studio")}
            onPreviewPdf={(path, title) => setPdfPreviewTarget({ path, title })}
            onDownloadPdf={handleDownloadPdf}
            onDownloadZip={handleDownloadZip}
          />
        )}
      </div>

      {outputDir && pdfPreviewTarget && (
        <PdfCanvasModal
          isOpen={true}
          onClose={() => setPdfPreviewTarget(null)}
          title={pdfPreviewTarget.title}
          outputDir={outputDir}
          pdfPath={pdfPreviewTarget.path}
          onDownload={() =>
            handleDownloadPdf(pdfPreviewTarget.path.split(/[\\/]/).pop())
          }
        />
      )}
    </div>
  );
};
