import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { AppProvider } from "../context/AppContext";
import { PaperImportModal } from "../features/discover/PaperImportModal";

describe("PaperImportModal", () => {
  it("renders PaperImportModal in local OA mode with zero-copy and metadata extraction", async () => {
    render(
      <AppProvider>
        <PaperImportModal
          isOpen={true}
          onClose={() => {}}
          initialMode="local"
        />
      </AppProvider>
    );

    expect(
      screen.getByRole("heading", { name: /Import Open Access PDF/i })
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: /Auto-Extract Metadata/i })
    ).toBeInTheDocument();

    expect(screen.getByText(/Link in Place \(Zero Copy\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Copy to Library \(Save Offline\)/i)).toBeInTheDocument();

    expect(screen.getByText(/I confirm this paper is Open Access/i)).toBeInTheDocument();
  });
});
