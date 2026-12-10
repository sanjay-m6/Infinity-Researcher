import { describe, it, expect } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AppProvider } from "../context/AppContext";
import { DiscoverView } from "../features/discover/DiscoverView";

describe("Website-Driven Research Paper Discovery View (No-API Engine)", () => {
  it("renders website-driven discovery tab without the removed Advanced Inspect Permitted Website panel", () => {
    render(
      <AppProvider>
        <DiscoverView />
      </AppProvider>
    );

    // Verify main heading
    expect(
      screen.getByRole("heading", { name: /Discover Research Papers/i })
    ).toBeInTheDocument();

    // Verify Website-Driven tab is present and active
    expect(screen.getByText(/Website-Driven Discovery \(No-API\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Academic API Connectors/i)).toBeInTheDocument();

    // Verify removed website inspector & crawl controls are absent
    expect(screen.queryByText(/Advanced: Inspect Permitted Website/i)).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Enter seed URL/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Inspect Page/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Start Crawl/i })).not.toBeInTheDocument();
  });

  it("switches to Academic API Connectors tab and displays No-API policy warning", async () => {
    render(
      <AppProvider>
        <DiscoverView />
      </AppProvider>
    );

    const academicTabBtn = screen.getByRole("button", {
      name: /Academic API Connectors/i,
    });
    fireEvent.click(academicTabBtn);

    await waitFor(() => {
      expect(screen.getByText(/Academic Provider APIs Inactive/i)).toBeInTheDocument();
      expect(
        screen.getByText(/Under the strict No-API Website-Driven scraper specification/i)
      ).toBeInTheDocument();
    });
  });
});
