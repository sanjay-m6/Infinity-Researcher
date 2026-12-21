import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { StickyNotesView } from "../features/sticky-notes/StickyNotesView";
import { STORAGE_KEY } from "../features/sticky-notes/stickyNotesStore";

const mockShowToast = vi.fn();

vi.mock("../context/AppContext", () => ({
  useApp: () => ({
    showToast: mockShowToast,
  }),
}));

describe("StickyNotesView", () => {
  beforeEach(() => {
    localStorage.clear();
    mockShowToast.mockClear();
  });

  it("creates, pins, filters, persists, and deletes sticky notes", async () => {
    const { unmount } = render(<StickyNotesView />);

    expect(screen.getByText("No sticky notes yet")).toBeInTheDocument();

    // Create first note via quick composer (hides redundant empty state while composing)
    fireEvent.click(screen.getByRole("button", { name: /New note/i }));
    expect(screen.queryByText("No sticky notes yet")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("New note title"), {
      target: { value: "Key hypothesis" },
    });
    fireEvent.change(screen.getByLabelText("New note content"), {
      target: { value: "Check ablation table on page 7." },
    });
    fireEvent.change(screen.getByLabelText("New note tag"), {
      target: { value: "ML" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Select Sky color" }));
    fireEvent.click(screen.getByRole("button", { name: "Pin new note" }));
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));

    expect(screen.getByDisplayValue("Key hypothesis")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Pinned notes" })).toBeInTheDocument();

    // Confirm persisted in localStorage and survives unmount/remount
    expect(localStorage.getItem(STORAGE_KEY)).toContain("Key hypothesis");
    unmount();

    render(<StickyNotesView />);
    expect(screen.getByDisplayValue("Key hypothesis")).toBeInTheDocument();

    // Filter by search
    fireEvent.change(screen.getByLabelText("Search sticky notes"), {
      target: { value: "nonexistent" },
    });
    expect(screen.getByText("No matching sticky notes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByDisplayValue("Key hypothesis")).toBeInTheDocument();

    // Delete non-empty note prompts confirmation
    fireEvent.click(screen.getByRole("button", { name: "Delete note" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Delete sticky note?")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete note" }));

    await waitFor(() => {
      expect(screen.getByText("No sticky notes yet")).toBeInTheDocument();
    });
  });
});
