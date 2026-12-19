import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AppProvider } from "../context/AppContext";
import { ProjectsView } from "../features/projects/ProjectsView";
import { ProjectWizardModal } from "../features/projects/ProjectWizardModal";
import * as desktopApi from "../lib/desktop-api";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: vi.fn().mockResolvedValue(null),
  open: vi.fn().mockResolvedValue(null),
}));

vi.mock("../lib/desktop-api", async () => {
  const actual = await vi.importActual<typeof import("../lib/desktop-api")>(
    "../lib/desktop-api"
  );
  return {
    ...actual,
    listResearchProjects: vi.fn(),
    listResearchDomains: vi.fn().mockResolvedValue([]),
    createResearchProject: vi.fn(),
    upsertProjectResearchProfile: vi.fn().mockResolvedValue({}),
    recommendResearchTitles: vi.fn(),
    saveTopicCandidate: vi.fn().mockResolvedValue({}),
    getAppSetting: vi.fn().mockResolvedValue(null),
    setAppSetting: vi.fn().mockResolvedValue(undefined),
  };
});

describe("Phase 2 Project Isolation, Wizard & Published Badge Gating", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("gates the Published badge strictly on has_published_submission evidence", async () => {
    vi.mocked(desktopApi.listResearchProjects).mockResolvedValue([
      {
        project: {
          id: "proj_a",
          title: "Tamil text classification",
          status: "completed",
          priority: "high",
          progress_percent: 100,
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-10T00:00:00Z",
          tags_json: "[]",
        } as desktopApi.ResearchProject,
        primary_domain_name: "Computer Science",
        total_tasks: 4,
        completed_tasks: 4,
        linked_papers_count: 3,
        has_published_submission: false,
      } as desktopApi.ProjectWithDetails,
      {
        project: {
          id: "proj_b",
          title: "Review of learning analytics",
          status: "completed",
          priority: "medium",
          progress_percent: 100,
          created_at: "2026-12-02T00:00:00Z",
          updated_at: "2026-12-12T00:00:00Z",
          tags_json: "[]",
        } as desktopApi.ResearchProject,
        primary_domain_name: "Computer Science",
        total_tasks: 2,
        completed_tasks: 2,
        linked_papers_count: 5,
        has_published_submission: true,
      } as desktopApi.ProjectWithDetails,
    ]);

    render(
      <AppProvider initialSection="projects">
        <ProjectsView />
      </AppProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("Tamil text classification")).toBeInTheDocument();
      expect(screen.getByText("Review of learning analytics")).toBeInTheDocument();
    });

    // Exactly ONE Published badge should render (for Project B which has evidence)
    const publishedBadges = screen.getAllByText("Published");
    expect(publishedBadges).toHaveLength(1);
  });

  it("shows honest offline fallback in Step 4 and persists Step 3 profile on create", async () => {
    vi.mocked(desktopApi.recommendResearchTitles).mockResolvedValue({
      mode: "offline_fallback",
      message: "No AI provider configured; enter your own title or explore Discover.",
      suggested_keywords: ["tamil", "nlp"],
      verified_source_count: 0,
      candidates: [],
    });
    vi.mocked(desktopApi.createResearchProject).mockResolvedValue({
      id: "proj_new_1",
      title: "Tamil text classification",
      status: "active",
      priority: "medium",
      progress_percent: 0,
      created_at: "2026-12-19T00:00:00Z",
      updated_at: "2026-12-19T00:00:00Z",
      tags_json: "[]",
    } as desktopApi.ResearchProject);

    const onCreated = vi.fn();
    render(
      <AppProvider initialSection="projects">
        <ProjectWizardModal
          isOpen={true}
          onClose={vi.fn()}
          onProjectCreated={onCreated}
        />
      </AppProvider>
    );

    // Step 1 -> Step 2 -> Step 3
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

    // Fill Step 3 research profile constraint
    fireEvent.change(screen.getByLabelText(/Experience level/i), {
      target: { value: "Undergraduate" },
    });
    fireEvent.change(screen.getByLabelText(/Hardware access/i), {
      target: { value: "CPU laptop only" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

    // Step 4: switch to native title recommendations and verify honest fallback
    fireEvent.click(screen.getByRole("button", { name: /Recommend titles \(Rust\)/i }));
    fireEvent.change(screen.getByLabelText(/Topic recommendation keywords/i), {
      target: { value: "tamil text classification" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Generate Suggestions/i }));

    await waitFor(() => {
      expect(screen.getByText(/Offline \/ Manual fallback/i)).toBeInTheDocument();
    });

    // Enter manual title and finish Steps 5 -> 6 -> 7
    fireEvent.change(screen.getByLabelText(/Working Project Title/i), {
      target: { value: "Tamil text classification" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    fireEvent.click(screen.getByRole("button", { name: /Create project/i }));

    await waitFor(() => {
      expect(desktopApi.createResearchProject).toHaveBeenCalledTimes(1);
      expect(desktopApi.upsertProjectResearchProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          project_id: "proj_new_1",
          experience_level: "Undergraduate",
          available_hardware: "CPU laptop only",
        })
      );
      expect(onCreated).toHaveBeenCalledTimes(1);
    });
  });
});
