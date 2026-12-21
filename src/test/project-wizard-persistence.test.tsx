import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ProjectWizardModal } from "../features/projects/ProjectWizardModal";
import { resetProjectsUiSessionStore } from "../features/projects/projectWizardDraftStore";

vi.mock("../context/AppContext", () => ({
  useApp: () => ({
    showToast: vi.fn(),
    setActiveSection: vi.fn(),
    executeGlobalSearch: vi.fn(),
  }),
}));

vi.mock("../lib/desktop-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/desktop-api")>()),
  listResearchDomains: vi.fn().mockResolvedValue([]),
  getAppSetting: vi.fn().mockResolvedValue(null),
}));

describe("ProjectWizardModal draft persistence", () => {
  beforeEach(() => {
    resetProjectsUiSessionStore();
  });

  it("preserves step and entered fields when unmounted and remounted across tab switches", () => {
    const onClose = vi.fn();
    const { unmount } = render(
      <ProjectWizardModal isOpen={true} onClose={onClose} onProjectCreated={vi.fn()} />
    );

    fireEvent.click(screen.getByRole("button", { name: /Experimental \/ ML Study/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

    const titleInput = screen.getByLabelText(/Working Project Title/i);
    fireEvent.change(titleInput, { target: { value: "Persistent Draft Study" } });

    // Simulate navigating to another sidebar tab (unmounts ProjectsView & modal)
    unmount();

    // Simulate coming back to Projects
    render(
      <ProjectWizardModal isOpen={true} onClose={onClose} onProjectCreated={vi.fn()} />
    );

    expect(screen.getByText(/Step 4 of 7/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Working Project Title/i)).toHaveValue(
      "Persistent Draft Study"
    );
  });

  it("clears the saved draft when explicitly discarded", () => {
    const onClose = vi.fn();
    const { unmount } = render(
      <ProjectWizardModal isOpen={true} onClose={onClose} onProjectCreated={vi.fn()} />
    );

    fireEvent.click(screen.getByRole("button", { name: /Use my own title/i }));
    fireEvent.change(screen.getByLabelText(/Working Project Title/i), {
      target: { value: "Discard Me" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    unmount();

    render(
      <ProjectWizardModal isOpen={true} onClose={onClose} onProjectCreated={vi.fn()} />
    );

    expect(screen.getByText(/Step 1 of 7/i)).toBeInTheDocument();
  });
});
