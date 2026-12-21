import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { AppProvider } from "../context/AppContext";
import { CollectionsView } from "../features/collections/CollectionsView";
import { INITIAL_DEMO_COLLECTIONS } from "../data/demo-data";

describe("CollectionsView", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders the empty state stack and opens a pre-filled template modal", () => {
    render(
      <AppProvider initialCollections={[]}>
        <CollectionsView />
      </AppProvider>
    );

    expect(screen.getByText("No collections created yet")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Literature review" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByDisplayValue("Literature Review")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Create collection" }));
    expect(screen.getByText("Literature Review")).toBeInTheDocument();
  });

  it("filters, sorts, and deletes collections cleanly", () => {
    render(
      <AppProvider initialCollections={INITIAL_DEMO_COLLECTIONS}>
        <CollectionsView />
      </AppProvider>
    );

    fireEvent.change(screen.getByLabelText("Search collections"), {
      target: { value: "nonexistent-topic" },
    });
    expect(screen.getByText("No matching collections")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    fireEvent.click(screen.getByRole("button", { name: "Name" }));

    const firstDelete = screen.getAllByRole("button", { name: "Delete collection" })[0];
    fireEvent.click(firstDelete);
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete Collection" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
