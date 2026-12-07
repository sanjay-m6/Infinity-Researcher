import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { InputStudio } from "../features/paper-orchestra/components/InputStudio";
import { DashboardTabs } from "../features/paper-orchestra/components/DashboardTabs";
import { AutoratersTab } from "../features/paper-orchestra/components/tabs/AutoratersTab";
import { PaperOrchestraView } from "../features/paper-orchestra/PaperOrchestraView";
import { AppProvider } from "../context/AppContext";
import { Sidebar } from "../components/layout/Sidebar";

describe("PaperOrchestra & Infinity Research UI", () => {
  it("exposes Paper Synthesis in the Research sidebar", () => {
    render(
      <AppProvider>
        <Sidebar />
      </AppProvider>
    );
    expect(screen.getByText("Paper Synthesis")).toBeInTheDocument();
  });

  it("supports InputStudio markdown editing, upstream research toggle, and Begin Writing", () => {
    const onIdea = vi.fn();
    const onLog = vi.fn();
    const onFigs = vi.fn();
    const onUpstream = vi.fn().mockResolvedValue(undefined);
    const onBegin = vi.fn();

    render(
      <InputStudio
        ideaMarkdown="# TSAM Idea"
        experimentalLogMarkdown="# Log 81.6%"
        uploadedFigures={[
          {
            filename: "arch.png",
            caption: "System overview",
            base64_data: null,
          },
        ]}
        libraryPapers={[
          {
            id: "p_lib_1",
            title: "Sparse Attention Architectures in Practice",
            authors: ["Alice Researcher"],
            abstract: "We evaluate sparse block masks on long videos.",
            publicationDate: "2024-04-01",
            year: 2024,
            venue: "CVPR",
            doi: null,
            sourceId: "openalex",
            sourceName: "OpenAlex",
            landingUrl: "https://example.org/p1",
            pdfUrl: null,
            accessStatus: "open_access",
            documentStatus: "not_downloaded",
            tags: [],
            collectionIds: [],
            citationCount: 15,
            addedAt: "2026-12-07T00:00:00Z",
            isSaved: true,
          },
        ]}
        defaultModel="gemini-3.1-pro-preview"
        isRunningUpstream={false}
        isStartingPipeline={false}
        onIdeaChange={onIdea}
        onExperimentalLogChange={onLog}
        onFiguresChange={onFigs}
        onRunUpstream={onUpstream}
        onBeginWriting={onBegin}
      />
    );

    expect(screen.getByDisplayValue("# TSAM Idea")).toBeInTheDocument();
    expect(screen.getByDisplayValue("System overview")).toBeInTheDocument();

    fireEvent.click(
      screen.getByText(/Select Source Papers \(Software Library/i)
    );
    expect(
      screen.getByText("Sparse Attention Architectures in Practice")
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByText("Sparse Attention Architectures in Practice")
    );
    fireEvent.click(screen.getByRole("button", { name: /Append 1 to idea\.md/i }));
    expect(onIdea).toHaveBeenCalledWith(
      expect.stringContaining("Sparse Attention Architectures in Practice")
    );

    fireEvent.click(
      screen.getByText(/Upstream “Infinity Research” Hypothesis/i)
    );
    expect(screen.getByPlaceholderText(/Adaptive Token Pruning/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Begin Writing/i }));
    expect(onBegin).toHaveBeenCalledTimes(1);
  });

  it("renders all 7 DashboardTabs and visualizes refinement trajectories & citations", () => {
    const noop = vi.fn();
    render(
      <DashboardTabs
        runId="run_tsam_01"
        outputDir="C:\\runs\\run_tsam_01\\output"
        isRunning={false}
        defaultModel="gemini-3.1-pro-preview"
        stageStatuses={{
          outline: "completed",
          literature: "completed",
          plotting: "completed",
          section_writing: "completed",
          content_refinement: "completed",
        }}
        logs={[
          {
            stage: "outline",
            level: "info",
            message: "Generated outline.json",
            timestamp: "2026-12-05T10:00:00Z",
          },
        ]}
        ideaMarkdown="# Locked Idea"
        experimentalLogMarkdown="# Locked Log"
        uploadedFigures={[]}
        outline={null}
        outlineV1={null}
        citationMap={[
          {
            citation_key: "Tong2022VideoMAEMasked",
            title: "VideoMAE",
            authors: ["Zhan Tong"],
            venue: "NeurIPS",
            year: 2022,
            abstract_text: "Self-supervised video pretraining.",
            citation_count: 1420,
            found_in_section: "Introduction",
          },
        ]}
        referencesBib="@inproceedings{Tong2022VideoMAEMasked, title={VideoMAE}}"
        plottingResults={[]}
        figuresInfo={[{ name: "ablation.jpg", caption: "Ablation plot" }]}
        reviewV0={{
          Summary: "Good draft",
          Strengths: ["Clear"],
          Weaknesses: ["Minor"],
          Originality: 3,
          Quality: 3,
          Clarity: 3,
          Significance: 3,
          Questions: [],
          Limitations: [],
          "Ethical Concerns": false,
          Soundness: 3,
          Presentation: 3,
          Contribution: 3,
          Overall: 6,
          Confidence: 4,
          Decision: "Accept",
        }}
        v0GridImages={[]}
        contentWorklog={[
          {
            round: 1,
            agent_plan: {
              addressed_weaknesses: ["Expanded ablation"],
              integrated_answers: [],
              actions_taken: ["Refined Table 1"],
            },
            scores_before: {
              Originality: 3,
              Quality: 3,
              Clarity: 3,
              Significance: 3,
              Soundness: 3,
              Presentation: 3,
              Contribution: 3,
              Overall: 6,
              Confidence: 4,
            },
            scores_after: {
              Originality: 3,
              Quality: 4,
              Clarity: 4,
              Significance: 3,
              Soundness: 4,
              Presentation: 4,
              Contribution: 3,
              Overall: 8,
              Confidence: 4,
            },
            deltas: { Quality: 1, Clarity: 1, Soundness: 1, Presentation: 1, Overall: 2 },
            total_gain: 4,
            total_drop: 0,
            outcome: "ACCEPTED_SCORE_INCREASE",
            pdf_path: null,
            tex_path: null,
            grid_images: [],
          },
        ]}
        formatWorklog={[]}
        timeBreakdown={{
          outline_secs: 4.2,
          literature_secs: 18.5,
          plotting_secs: 16.0,
          section_writing_secs: 12.0,
          content_refinement_secs: 25.0,
          format_refinement_secs: 3.0,
          total_secs: 78.7,
          retry_attempts: 0,
        }}
        finalPdfPath="C:\\runs\\run_tsam_01\\output\\final_paper.pdf"
        latexZipPath="C:\\runs\\run_tsam_01\\output\\latex_source.zip"
        onCancelRun={noop}
        onSwitchToInputStudio={noop}
        onPreviewPdf={noop}
        onDownloadPdf={noop}
        onDownloadZip={noop}
      />
    );

    expect(screen.getByText(/Generated outline\.json/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Citation Map & BibTeX" }));
    expect(screen.getByText("Tong2022VideoMAEMasked")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Refinement Progress" }));
    expect(screen.getByText("ACCEPTED_SCORE_INCREASE")).toBeInTheDocument();
  });

  it("renders AutoratersTab evaluator selector and modes", () => {
    render(
      <AutoratersTab
        defaultModel="gemini-3.1-pro-preview"
        activeFinalPdfPath="C:\\paper\\final_paper.pdf"
      />
    );
    expect(screen.getByText("AgentReview Ensemble")).toBeInTheDocument();
    expect(screen.getByText("Citation F1 (P0/P1)")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Side-by-Side (Debiased)"));
    expect(screen.getByText("Comparison Mode")).toBeInTheDocument();
  });

  it("mounts PaperOrchestraView cleanly with Sidebar and InputStudio", async () => {
    render(
      <AppProvider>
        <PaperOrchestraView />
      </AppProvider>
    );
    expect(
      await screen.findByText(/Input Studio — Source Manuscript Specification/i)
    ).toBeInTheDocument();
    expect(await screen.findByText("Load Selected Example")).toBeInTheDocument();
    expect(await screen.findByLabelText("Example Preset")).toBeInTheDocument();
    expect(await screen.findByLabelText("LaTeX Template")).toBeInTheDocument();
    expect(await screen.findByText(/NeurIPS 2025/i)).toBeInTheDocument();
    expect(await screen.findByText("Built-in TeX")).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: /Install Built-in TeX Compiler/i })
    ).toBeInTheDocument();
  });
});
