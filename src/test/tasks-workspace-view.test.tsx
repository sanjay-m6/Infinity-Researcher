import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { TasksWorkspaceView } from "../features/tasks/TasksWorkspaceView";

const mockShowToast = vi.fn();
const mockSetActiveSection = vi.fn();
const mockListProjectTasks = vi.fn();
const mockListResearchProjects = vi.fn();
const mockCreateProjectTask = vi.fn();
const mockUpdateProjectTaskStatus = vi.fn();
const mockDeleteProjectTask = vi.fn();

vi.mock("../context/AppContext", () => ({
  useApp: () => ({
    showToast: mockShowToast,
    setActiveSection: mockSetActiveSection,
  }),
}));

vi.mock("../lib/desktop-api", () => ({
  listProjectTasks: (...args: unknown[]) => mockListProjectTasks(...args),
  listResearchProjects: () => mockListResearchProjects(),
  createProjectTask: (input: unknown) => mockCreateProjectTask(input),
  updateProjectTaskStatus: (...args: unknown[]) => mockUpdateProjectTaskStatus(...args),
  deleteProjectTask: (...args: unknown[]) => mockDeleteProjectTask(...args),
}));

describe("TasksWorkspaceView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListProjectTasks.mockResolvedValue([]);
    mockListResearchProjects.mockResolvedValue([]);
    mockCreateProjectTask.mockResolvedValue({});
  });

  it("shows empty checklist state and opens a pre-filled starter task modal", async () => {
    render(<TasksWorkspaceView />);

    await waitFor(() => {
      expect(screen.getByText("No tasks yet")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Draft methods" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByDisplayValue("Draft methodology and evaluation protocol")
    ).toBeInTheDocument();
  });

  it("distinguishes filtered empty state from zero tasks", async () => {
    render(<TasksWorkspaceView />);

    await waitFor(() => {
      expect(screen.getByText("No tasks yet")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("Search tasks"), {
      target: { value: "ablation" },
    });

    await waitFor(() => {
      expect(screen.getByText("No matching tasks")).toBeInTheDocument();
    });
  });
});
