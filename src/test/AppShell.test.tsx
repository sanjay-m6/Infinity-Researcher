import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../app/App";
import { INITIAL_DEMO_PAPERS, INITIAL_DEMO_COLLECTIONS } from "../data/demo-data";

describe("AppShell Integration Tests", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = "";
  });

  it("renders the application shell with product title and navigation items", () => {
    render(<App />);

    expect(screen.getAllByText("Infinity Researcher").length).toBeGreaterThan(0);

    const nav = screen.getByRole("navigation", { name: "Main Navigation" });
    expect(within(nav).getByRole("button", { name: /Discover/i })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: /Library/i })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: /Assistant/i })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: /Comparison/i })).toBeInTheDocument();
    expect(within(nav).queryByRole("button", { name: /IEEE Open Access/i })).not.toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: /Publish Guide/i })).toBeInTheDocument();
  });

  it("navigates across main sections via sidebar", { timeout: 30000 }, async () => {
    const user = userEvent.setup();
    render(<App />);

    // Default is Dashboard
    expect(
      screen.getByRole("heading", { name: "Scholarly Workspace", level: 1 })
    ).toBeInTheDocument();

    const nav = screen.getByRole("navigation", { name: "Main Navigation" });

    // Navigate to Discover
    await user.click(within(nav).getByRole("button", { name: /Discover/i }));
    expect(
      await screen.findByRole("heading", { name: "Discover Research Papers", level: 1 }, { timeout: 10000 })
    ).toBeInTheDocument();

    // Navigate to Library
    await user.click(within(nav).getByRole("button", { name: /Library/i }));
    expect(
      screen.getByRole("heading", { name: "Saved Paper Library", level: 1 })
    ).toBeInTheDocument();

    // Switch to Workspace rail
    await user.click(screen.getByTitle(/Workspace \(Click to open\)/i));

    // Navigate to Collections
    await user.click(within(nav).getByRole("button", { name: /Collections/i }));
    expect(
      screen.getAllByRole("heading", { name: "Research Collections", level: 1 })[0]
    ).toBeInTheDocument();

    // Navigate to History / Downloads
    await user.click(within(nav).getByRole("button", { name: /History/i }));
    expect(
      screen.getByRole("heading", { name: /Download.*Retrieval/i, level: 1 })
    ).toBeInTheDocument();

    // Switch to System rail
    await user.click(screen.getByTitle(/System \(Click to open\)/i));

    // Navigate to Sources
    await user.click(within(nav).getByRole("button", { name: /Sources/i }));
    expect(
      screen.getByRole("heading", {
        name: "Website Sources & Scraper Profiles",
        level: 1,
      })
    ).toBeInTheDocument();

    // Navigate to Settings
    await user.click(within(nav).getByRole("button", { name: /Settings/i }));
    expect(
      await screen.findByRole("heading", { name: "Settings & Diagnostics", level: 1 }, { timeout: 10000 })
    ).toBeInTheDocument();
  });

  it("toggles light, dark, and system themes", async () => {
    const user = userEvent.setup();
    render(<App />);

    const darkButton = screen.getByRole("button", { name: "Dark mode" });
    await user.click(darkButton);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("rps_theme")).toBe("dark");

    const lightButton = screen.getByRole("button", { name: "Light mode" });
    await user.click(lightButton);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(localStorage.getItem("rps_theme")).toBe("light");
  });

  it("opens the Paper Details drawer when clicking a paper row", async () => {
    const user = userEvent.setup();
    render(<App initialPapers={INITIAL_DEMO_PAPERS} />);

    // Click on the first recent paper on Dashboard
    const paperTitle = screen.getByText("Attention Is All You Need");
    await user.click(paperTitle);

    // Verify drawer appears with full metadata
    expect(screen.getByText("Research Paper Details")).toBeInTheDocument();
    expect(screen.getByText("Open Source Page")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copy BibTeX/i })).toBeInTheDocument();

    // Close drawer
    const closeButton = screen.getByRole("button", { name: "Close details" });
    await user.click(closeButton);
    await waitFor(() => {
      expect(screen.queryByText("Research Paper Details")).not.toBeInTheDocument();
    });
  });

  it("validates and prevents duplicate collection creation", async () => {
    const user = userEvent.setup();
    render(<App initialCollections={INITIAL_DEMO_COLLECTIONS} />);

    const nav = screen.getByRole("navigation", { name: "Main Navigation" });

    // Switch to Workspace rail
    await user.click(screen.getByTitle(/Workspace \(Click to open\)/i));

    // Go to Collections screen
    await user.click(within(nav).getByRole("button", { name: /Collections/i }));

    // Open create modal
    await user.click(screen.getByRole("button", { name: /New Collection/i }));
    expect(screen.getByText("Create New Research Collection")).toBeInTheDocument();

    // Try submitting empty
    const createSubmitButton = screen.getByRole("button", { name: "Create Collection" });
    await user.click(createSubmitButton);
    expect(screen.getByText("Collection name cannot be blank.")).toBeInTheDocument();

    // Try submitting duplicate name
    const input = screen.getByLabelText("Collection Name");
    await user.type(input, "Machine Learning Foundations");
    await user.click(createSubmitButton);
    expect(
      screen.getByText(
        'A collection named "Machine Learning Foundations" already exists.'
      )
    ).toBeInTheDocument();

    // Submit valid new name
    await user.clear(input);
    await user.type(input, "Biochemical Modeling");
    await user.click(createSubmitButton);

    // Verify modal closes and new collection appears
    await waitFor(() => {
      expect(screen.getByText("Biochemical Modeling")).toBeInTheDocument();
    });
  });

  it("opens the command palette with keyboard shortcut or button", async () => {
    render(<App />);

    const cmdButton = screen.getByRole("button", { name: "Open command palette" });
    fireEvent.click(cmdButton);

    expect(screen.getByRole("dialog", { name: "Command Palette" })).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText("Type a screen name or search papers...")
    ).toBeInTheDocument();

    // Press Escape to close
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Command Palette" })
      ).not.toBeInTheDocument();
    });
  });

  it("keeps My Library sidebar badge synchronized with saved papers count when unsaved stubs exist", async () => {
    const user = userEvent.setup();
    const savedPaper = {
      ...INITIAL_DEMO_PAPERS[0],
      id: "saved-paper-1",
      title: "Saved Benchmark Paper",
      isSaved: true,
    };
    const unsavedStub1 = {
      ...INITIAL_DEMO_PAPERS[1],
      id: "websearch_stub_1",
      title: "Unsaved AI RAG Stub One",
      isSaved: false,
    };
    const unsavedStub2 = {
      ...INITIAL_DEMO_PAPERS[2],
      id: "websearch_stub_2",
      title: "Unsaved AI RAG Stub Two",
      isSaved: false,
    };

    const { unmount } = render(
      <App initialPapers={[savedPaper, unsavedStub1, unsavedStub2]} />
    );

    const nav = screen.getByRole("navigation", { name: "Main Navigation" });
    const libraryNavBtn = within(nav).getByRole("button", { name: /My Library/i });
    expect(within(libraryNavBtn).getByText("1")).toBeInTheDocument();
    expect(within(libraryNavBtn).queryByText("3")).not.toBeInTheDocument();

    await user.click(libraryNavBtn);
    const libraryHeading = screen.getByRole("heading", {
      name: "Saved Paper Library",
      level: 1,
    });
    const libraryRoot = libraryHeading.closest(".space-y-6") as HTMLElement;
    expect(libraryRoot).toBeTruthy();
    expect(within(libraryRoot).getByText("Library Papers (1)")).toBeInTheDocument();
    expect(within(libraryRoot).getByText("Saved Benchmark Paper")).toBeInTheDocument();
    expect(within(libraryRoot).queryByText("Unsaved AI RAG Stub One")).not.toBeInTheDocument();
    unmount();

    // When only unsaved FK stubs exist, Sidebar shows no badge and Library shows 0 / empty
    render(<App initialPapers={[unsavedStub1, unsavedStub2]} />);
    const emptyNav = screen.getByRole("navigation", { name: "Main Navigation" });
    const emptyLibraryBtn = within(emptyNav).getByRole("button", { name: /My Library/i });
    expect(within(emptyLibraryBtn).queryByText("2")).not.toBeInTheDocument();

    await user.click(emptyLibraryBtn);
    const emptyHeading = screen.getByRole("heading", {
      name: "Saved Paper Library",
      level: 1,
    });
    const emptyRoot = emptyHeading.closest(".space-y-6") as HTMLElement;
    expect(emptyRoot).toBeTruthy();
    expect(within(emptyRoot).getByText("Library Papers (0)")).toBeInTheDocument();
    expect(within(emptyRoot).getByText("Your library is empty")).toBeInTheDocument();
  });
});
