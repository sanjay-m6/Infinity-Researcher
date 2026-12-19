import { expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ProjectWizardModal } from "../features/projects/ProjectWizardModal";
import { discoverSessionStore } from "../features/discover/discoverSessionStore";
import * as api from "../lib/desktop-api";

vi.mock("../context/AppContext", () => ({ useApp: () => ({ showToast: vi.fn() }) }));
vi.mock("../lib/desktop-api", async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  listResearchDomains: vi.fn().mockResolvedValue([]),
  getAppSetting: vi.fn(async (key: string) =>
    key === "research_interests"
      ? '["Tamil NLP"]'
      : key === "project_idea_count"
        ? "15"
        : null
  ),
  recommendResearchTitles: vi.fn().mockResolvedValue({
    mode: "native",
    verified_source_count: 1,
    message: "Native results",
    candidates: [
      {
        id: "a",
        title: "Tamil NLP: Baselines",
        problem_statement: "Compare evaluation protocols.",
        supporting_sources: [],
      },
      {
        id: "b",
        title: "Second title",
        problem_statement: "Review the baseline methods.",
        supporting_sources: [],
      },
    ],
  }),
}));

it("keeps the wizard open and sends eligible Discover records to the native engine", async () => {
  const year = new Date().getFullYear() - 1;
  const state = vi.spyOn(discoverSessionStore, "getState").mockReturnValue({
    ...discoverSessionStore.getState(),
    submittedQuery: "Tamil NLP",
    discoveredResults: [
      {
        id: "work",
        title: "Tamil language models",
        publication_year: year,
        authors: [],
        source_name: "Test",
        source_id: "test",
        landing_url: "https://example.org/work",
        content_type: "article",
        is_open_access: false,
        subject_tags: [],
        relevance_score: 1,
      },
    ],
  });
  const close = vi.fn();
  try {
    render(<ProjectWizardModal isOpen onClose={close} onProjectCreated={vi.fn()} />);
    for (let step = 1; step < 4; step++)
      fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    fireEvent.click(screen.getByRole("button", { name: /Recommend titles/i }));
    fireEvent.click(await screen.findByRole("button", { name: "+ Tamil NLP" }));
    fireEvent.click(screen.getByLabelText(/Use existing Discover results/));
    fireEvent.click(screen.getByRole("button", { name: /Generate Suggestions/i }));
    await screen.findByText(/Compare evaluation protocols/);
    await waitFor(() =>
      expect(api.recommendResearchTitles).toHaveBeenCalledWith(
        expect.objectContaining({
          keywords: "Tamil NLP",
          result_count: 15,
          interests: ["Tamil NLP"],
          fetched_sources: [
            expect.objectContaining({ title: "Tamil language models", year }),
          ],
        })
      )
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Select" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(screen.getByLabelText(/Working Project Title/)).toHaveValue("Second title");
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    expect(screen.getByDisplayValue("Review the baseline methods.")).toBeInTheDocument();
    expect(close).not.toHaveBeenCalled();
  } finally {
    state.mockRestore();
  }
});
