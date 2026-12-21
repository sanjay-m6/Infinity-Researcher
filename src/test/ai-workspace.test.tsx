import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AppProvider } from "../context/AppContext";
import { AiHubView } from "../features/ai-hub/AiHubView";
import * as desktopApi from "../lib/desktop-api";

describe("AI & Local Configuration View", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("renders only AI Config and Local Config tabs without removed workspace features", () => {
    render(
      <AppProvider>
        <AiHubView />
      </AppProvider>
    );

    expect(screen.getByText("AI & Local Configuration")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /AI Config/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Local Config/i })).toBeInTheDocument();

    // Removed tabs must not appear
    expect(
      screen.queryByRole("button", { name: /Reading Assistant & Chat/i })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Paper Understanding")).not.toBeInTheDocument();
    expect(screen.queryByText("Multi-Paper & Gaps")).not.toBeInTheDocument();
    expect(screen.queryByText("Fine-Tuning Lab")).not.toBeInTheDocument();
    expect(screen.queryByText("Evaluations & Quality")).not.toBeInTheDocument();
    expect(screen.queryByText("Library Indexing (RAG)")).not.toBeInTheDocument();
  });

  it("shows cloud providers, routing rules, and privacy boundaries under AI Config", () => {
    render(
      <AppProvider>
        <AiHubView />
      </AppProvider>
    );

    expect(screen.getByText("Cloud AI Providers")).toBeInTheDocument();
    expect(screen.getByText("Task-to-Model Routing Rules")).toBeInTheDocument();
    expect(screen.getByText("Backend-Enforced Privacy Boundaries")).toBeInTheDocument();
    expect(screen.getByText("Local-Only Mode")).toBeInTheDocument();
    expect(screen.getByText("Never Use Paid APIs")).toBeInTheDocument();
    expect(screen.getByText("Cloud Paper Context Sharing")).toBeInTheDocument();
  });

  it("uses container-query responsive grid and consistent 24px outer padding without overflow-x-hidden", () => {
    const { container } = render(
      <AppProvider>
        <AiHubView />
      </AppProvider>
    );

    const scrollRoot = container.firstElementChild as HTMLElement;
    expect(scrollRoot.className).toContain("@container");
    expect(scrollRoot.className).toContain("p-6");
    expect(scrollRoot.className).toContain("overflow-y-auto");
    expect(scrollRoot.className).not.toContain("overflow-x-hidden");

    const cloudSection = screen.getByRole("region", { name: "Cloud AI providers" });
    const grid = cloudSection.querySelector(".grid") as HTMLElement;
    expect(grid.className).toContain("grid-cols-1");
    expect(grid.className).toContain("@[620px]:grid-cols-2");
    expect(grid.className).toContain("@[920px]:grid-cols-3");
  });

  it("differentiates Not Configured, Connected, Untested, and Failed provider states accurately", async () => {
    const base = desktopApi.DEFAULT_AI_PROVIDERS[0];
    vi.spyOn(desktopApi, "listAiProviders").mockResolvedValue([
      {
        ...base,
        id: "cloud_missing_key",
        display_name: "Missing Key Provider",
        is_local: false,
        auth_type: "api_key",
        credential_ref: null,
        is_enabled: true,
        last_health_status: "connected", // stale status should still show Not Configured
      },
      {
        ...base,
        id: "cloud_connected",
        display_name: "Connected Cloud Provider",
        is_local: false,
        auth_type: "api_key",
        credential_ref: "vault:ok",
        is_enabled: true,
        last_health_status: "connected",
      },
      {
        ...base,
        id: "cloud_untested",
        display_name: "Untested Cloud Provider",
        is_local: false,
        auth_type: "api_key",
        credential_ref: "vault:untested",
        is_enabled: true,
        last_health_status: "untested",
      },
      {
        ...base,
        id: "cloud_failed",
        display_name: "Failed Cloud Provider",
        is_local: false,
        auth_type: "api_key",
        credential_ref: "vault:bad",
        is_enabled: true,
        last_health_status: "disconnected",
        last_health_message: "Invalid API key",
      },
    ]);

    render(
      <AppProvider>
        <AiHubView />
      </AppProvider>
    );

    expect(await screen.findByText("Missing Key Provider")).toBeInTheDocument();
    expect(screen.getAllByText("Not Configured").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Connected").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Untested").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("Failed").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Invalid API key")).toBeInTheDocument();
  });

  it("provides copy controls and full-value tooltips for models and endpoints", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(
      <AppProvider>
        <AiHubView />
      </AppProvider>
    );

    const copyModelButtons = screen.getAllByRole("button", {
      name: /Copy model identifier/i,
    });
    const copyEndpointButtons = screen.getAllByRole("button", {
      name: /Copy endpoint URL/i,
    });
    expect(copyModelButtons.length).toBeGreaterThan(0);
    expect(copyEndpointButtons.length).toBeGreaterThan(0);

    fireEvent.click(copyModelButtons[0]);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
  });

  it("switches to Local Config and exposes offline runtimes and hardware snapshot", () => {
    render(
      <AppProvider>
        <AiHubView />
      </AppProvider>
    );

    fireEvent.click(screen.getByRole("tab", { name: /Local Config/i }));

    expect(screen.getByText("Local Runtimes & Offline Models")).toBeInTheDocument();
    expect(screen.getByText("Local Hardware Snapshot")).toBeInTheDocument();
  });

  it("deep-links cleanly via ai-hub:select-tab custom events", async () => {
    render(
      <AppProvider>
        <AiHubView />
      </AppProvider>
    );

    fireEvent(window, new CustomEvent("ai-hub:select-tab", { detail: "local" }));
    expect(
      await screen.findByText("Local Runtimes & Offline Models")
    ).toBeInTheDocument();

    fireEvent(window, new CustomEvent("ai-hub:select-tab", { detail: "privacy" }));
    expect(
      await screen.findByText("Backend-Enforced Privacy Boundaries")
    ).toBeInTheDocument();
  });
});
