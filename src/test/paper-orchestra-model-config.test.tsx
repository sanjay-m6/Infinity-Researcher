import { useState } from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  OrchestratorSidebar,
  type OrchestratorConfigState,
} from "../features/paper-orchestra/components/OrchestratorSidebar";
import * as desktopApi from "../lib/desktop-api";

const INITIAL_CONFIG: OrchestratorConfigState = {
  writerModel: "gemini-3.1-pro-preview",
  reflectionModel: "gemini-3.1-pro-preview",
  plottingModel: "gemini-3.1-pro-preview",
  imageModel: "gemini-3-pro-image-preview",
  writerProviderId: "gemini_api",
  reflectionProviderId: "gemini_api",
  plottingProviderId: "gemini_api",
  imageProviderId: "gemini_api",
  templateDirOrId: "cvpr2025",
  researchCutoff: "2026-12",
  usePlotting: true,
  plottingMaxCriticRounds: 3,
  maxReflections: 3,
  maxFormattingLoops: 1,
  recipientEmail: "",
};

function SidebarHarness({ initial = INITIAL_CONFIG }: { initial?: OrchestratorConfigState }) {
  const [config, setConfig] = useState<OrchestratorConfigState>(initial);
  return (
    <div>
      <div data-testid="writer-summary">
        {config.writerProviderId}:{config.writerModel}
      </div>
      <div data-testid="reflection-summary">
        {config.reflectionProviderId}:{config.reflectionModel}
      </div>
      <div data-testid="plotting-summary">
        {config.plottingProviderId}:{config.plottingModel}
      </div>
      <OrchestratorSidebar
        config={config}
        onChange={setConfig}
        templates={[]}
        examples={[]}
        selectedExampleId="cvpr_example"
        onSelectExampleId={vi.fn()}
        health={null}
        settings={null}
        isLoadingExample={false}
        isCheckingHealth={false}
        isInstallingTex={false}
        texInstallProgress={null}
        isRunning={false}
        onLoadExample={vi.fn()}
        onRefreshHealth={vi.fn()}
        onInstallBuiltinTex={vi.fn()}
        onSaveSettings={vi.fn(async () => {})}
      />
    </div>
  );
}

describe("Paper Synthesis Multi-Model Configurator", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(desktopApi, "listAiProviders").mockResolvedValue(desktopApi.DEFAULT_AI_PROVIDERS);
  });

  it("renders Multi-Model Configurator with separate provider and model selectors for all 4 roles", async () => {
    render(<SidebarHarness />);

    expect(screen.getByText(/Multi-Model Configurator/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Writer Model Provider")).toBeInTheDocument();
    expect(screen.getByLabelText("Writer Model")).toBeInTheDocument();
    expect(screen.getByLabelText("Reflection / Review Model Provider")).toBeInTheDocument();
    expect(screen.getByLabelText("Reflection / Review Model")).toBeInTheDocument();
    expect(screen.getByLabelText("Plotting Model Provider")).toBeInTheDocument();
    expect(screen.getByLabelText("Plotting Model")).toBeInTheDocument();
    expect(screen.getByLabelText("Diagram Image Model Provider")).toBeInTheDocument();
    expect(screen.getByLabelText("Diagram Image Model")).toBeInTheDocument();

    await waitFor(() => {
      expect(desktopApi.listAiProviders).toHaveBeenCalledTimes(1);
    });
  });

  it("lets each role choose a different provider/model and supports Quick Sync + Custom Model ID", async () => {
    const user = userEvent.setup();
    render(<SidebarHarness />);

    await waitFor(() => {
      expect(desktopApi.listAiProviders).toHaveBeenCalled();
    });

    // Switch Writer to local Ollama provider
    const writerProvSelect = screen.getByLabelText("Writer Model Provider");
    await user.selectOptions(writerProvSelect, "ollama_local");
    expect(screen.getByTestId("writer-summary")).toHaveTextContent("ollama_local:llama3.2:latest");

    // Switch Reflection separately to GroqCloud
    const reflectionProvSelect = screen.getByLabelText("Reflection / Review Model Provider");
    await user.selectOptions(reflectionProvSelect, "groq_cloud");
    expect(screen.getByTestId("reflection-summary")).toHaveTextContent(
      "groq_cloud:llama-3.3-70b-versatile"
    );

    // Quick Sync applies one provider across writing/reflection/plotting roles
    const syncSelect = screen.getByLabelText("Apply Provider to All Roles");
    await user.selectOptions(syncSelect, "nvidia_nim");
    expect(screen.getByTestId("writer-summary")).toHaveTextContent(
      "nvidia_nim:nvidia/nemotron-3-ultra-550b-a55b"
    );
    expect(screen.getByTestId("reflection-summary")).toHaveTextContent(
      "nvidia_nim:nvidia/nemotron-3-ultra-550b-a55b"
    );
    expect(screen.getByTestId("plotting-summary")).toHaveTextContent(
      "nvidia_nim:nvidia/nemotron-3-ultra-550b-a55b"
    );

    // Enter custom model ID for Plotting role
    const plottingModelSelect = screen.getByLabelText("Plotting Model");
    await user.selectOptions(plottingModelSelect, "__custom__");
    const customInput = screen.getByLabelText("Plotting Model Custom ID");
    await user.clear(customInput);
    await user.type(customInput, "meta/llama-3.1-405b-instruct");
    expect(screen.getByTestId("plotting-summary")).toHaveTextContent(
      "nvidia_nim:meta/llama-3.1-405b-instruct"
    );
  });
});
