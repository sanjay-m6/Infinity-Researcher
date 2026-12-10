import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { TemplateSelectorView } from "../features/paper-orchestra/components/TemplateSelectorView";
import type { EnvironmentHealth, TemplateDescriptor } from "../types/pipeline";

const BUNDLED_MINIMAL_TEMPLATES: TemplateDescriptor[] = [
  {
    id: "cvpr2025",
    label: "CVPR 2025 (IEEE/CVF)",
    category: "Computer Vision",
    column_layout: "Two-Column",
    page_limit: "8 pages + Refs",
    path: "cvpr2025",
    guidelines_preview: "Max 8 pages main body.",
  },
  {
    id: "iclr2025",
    label: "ICLR 2025 (Conference)",
    category: "Machine Learning",
    column_layout: "Single-Column",
    page_limit: "9-10 pages + Refs",
    path: "iclr2025",
    guidelines_preview: "Max 9-10 pages main body.",
  },
  {
    id: "neurips2025",
    label: "NeurIPS 2025 (Conference)",
    category: "Machine Learning",
    column_layout: "Single-Column",
    page_limit: "9 pages + Refs",
    path: "neurips2025",
    guidelines_preview: "Max 9 pages main body.",
  },
  {
    id: "icml2025",
    label: "ICML 2025 (Conference)",
    category: "Machine Learning",
    column_layout: "Two-Column",
    page_limit: "8 pages + Refs",
    path: "icml2025",
    guidelines_preview: "Max 8 pages main body.",
  },
  {
    id: "acl2025",
    label: "ACL / EMNLP 2025 (ARR)",
    category: "NLP / Computational Linguistics",
    column_layout: "Two-Column",
    page_limit: "8 pages + Limitations",
    path: "acl2025",
    guidelines_preview: "Max 8 pages + mandatory Limitations.",
  },
  {
    id: "ieee_trans",
    label: "IEEE Transactions (Journal)",
    category: "Engineering / IEEE",
    column_layout: "Two-Column",
    page_limit: "8-12 pages",
    path: "ieee_trans",
    guidelines_preview: "IEEEtran two-column journal layout.",
  },
  {
    id: "arxiv_preprint",
    label: "arXiv Preprint (Clean Article)",
    category: "General Research",
    column_layout: "Single-Column",
    page_limit: "Flexible",
    path: "arxiv_preprint",
    guidelines_preview: "Single-column preprint.",
  },
];

function makeHealth(overrides?: Partial<{ tectonic: boolean; pdflatex: boolean }>): EnvironmentHealth {
  const unavailable = {
    available: false,
    executable: null,
    version: null,
    details: "Not installed",
  };
  return {
    pdflatex: {
      ...unavailable,
      available: overrides?.pdflatex ?? false,
      executable: overrides?.pdflatex ? "pdflatex" : null,
    },
    bibtex: unavailable,
    tectonic: {
      ...unavailable,
      available: overrides?.tectonic ?? false,
      executable: overrides?.tectonic ? "tectonic" : null,
    },
    python: unavailable,
    matplotlib: unavailable,
    numpy: unavailable,
    pdfium: unavailable,
    pdftoppm: unavailable,
    gemini_configured: true,
    vertex_configured: false,
    openai_configured: false,
    semantic_scholar_configured: false,
    tavily_configured: false,
    serper_configured: false,
    smtp_configured: false,
    ready_for_full_compile: Boolean(overrides?.tectonic || overrides?.pdflatex),
  };
}

describe("TemplateSelectorView", () => {
  it("renders all 7 templates and supports category chip and search filtering", () => {
    render(
      <TemplateSelectorView
        templates={BUNDLED_MINIMAL_TEMPLATES}
        activeTemplateId="cvpr2025"
        health={makeHealth({ tectonic: true })}
        onApplyTemplate={vi.fn()}
        onBackToStudio={vi.fn()}
      />
    );

    expect(
      screen.getByRole("heading", { name: "LaTeX Template Selector" })
    ).toBeInTheDocument();
    expect(
      screen.getByText("Target: CVPR 2025 (IEEE/CVF) (Two-Column)")
    ).toBeInTheDocument();
    expect(screen.getByTestId("template-count-badge")).toHaveTextContent("7");
    expect(screen.getByText("Built-in TeX Ready")).toBeInTheDocument();

    const list = screen.getByTestId("template-list");
    for (const tpl of BUNDLED_MINIMAL_TEMPLATES) {
      expect(within(list).getByText(tpl.label)).toBeInTheDocument();
    }

    // Category filter: Machine Learning -> 3 templates (ICLR, NeurIPS, ICML)
    fireEvent.click(screen.getByRole("button", { name: "Machine Learning" }));
    expect(screen.getByTestId("template-count-badge")).toHaveTextContent("3");
    expect(within(list).getByText("ICLR 2025 (Conference)")).toBeInTheDocument();
    expect(within(list).getByText("NeurIPS 2025 (Conference)")).toBeInTheDocument();
    expect(within(list).getByText("ICML 2025 (Conference)")).toBeInTheDocument();
    expect(within(list).queryByText("CVPR 2025 (IEEE/CVF)")).not.toBeInTheDocument();

    // Category filter: NLP -> ACL 2025
    fireEvent.click(screen.getByRole("button", { name: "NLP" }));
    expect(screen.getByTestId("template-count-badge")).toHaveTextContent("1");
    expect(within(list).getByText("ACL / EMNLP 2025 (ARR)")).toBeInTheDocument();

    // Category filter: Journal / Preprint -> IEEE Transactions + arXiv Preprint
    fireEvent.click(screen.getByRole("button", { name: "Journal / Preprint" }));
    expect(screen.getByTestId("template-count-badge")).toHaveTextContent("2");
    expect(within(list).getByText("IEEE Transactions (Journal)")).toBeInTheDocument();
    expect(within(list).getByText("arXiv Preprint (Clean Article)")).toBeInTheDocument();

    // Reset to All (7) and filter via search input by column, ID, and venue
    fireEvent.click(screen.getByRole("button", { name: "All (7)" }));
    const searchInput = screen.getByPlaceholderText(
      "Search templates by venue, column, or ID..."
    );

    fireEvent.change(searchInput, { target: { value: "Single-Column" } });
    expect(screen.getByTestId("template-count-badge")).toHaveTextContent("3");
    expect(within(list).getByText("ICLR 2025 (Conference)")).toBeInTheDocument();
    expect(within(list).getByText("NeurIPS 2025 (Conference)")).toBeInTheDocument();
    expect(within(list).getByText("arXiv Preprint (Clean Article)")).toBeInTheDocument();

    fireEvent.change(searchInput, { target: { value: "neurips2025" } });
    expect(screen.getByTestId("template-count-badge")).toHaveTextContent("1");
    expect(within(list).getByText("NeurIPS 2025 (Conference)")).toBeInTheDocument();

    // Empty search state and reset
    fireEvent.change(searchInput, { target: { value: "nonexistent_venue" } });
    expect(screen.getByTestId("template-count-badge")).toHaveTextContent("0");
    fireEvent.click(screen.getByRole("button", { name: "Reset Filters" }));
    expect(screen.getByTestId("template-count-badge")).toHaveTextContent("7");
  });

  it("updates schematic preview, explanation, and 3 metric cards live on hover and click", () => {
    render(
      <TemplateSelectorView
        templates={BUNDLED_MINIMAL_TEMPLATES}
        activeTemplateId="cvpr2025"
        health={makeHealth({ pdflatex: true })}
        onApplyTemplate={vi.fn()}
        onBackToStudio={vi.fn()}
      />
    );

    expect(screen.getByText("System pdflatex Ready")).toBeInTheDocument();

    // Initial CVPR 2025 Two-Column schematic
    expect(screen.getByTestId("sheet-column-badge")).toHaveTextContent("2-COL");
    expect(screen.getByTestId("two-column-body")).toBeInTheDocument();
    expect(screen.queryByTestId("single-column-body")).not.toBeInTheDocument();
    expect(screen.getByTestId("metric-column-layout")).toHaveTextContent("Two-Column");
    expect(screen.getByTestId("metric-page-limit")).toHaveTextContent("8 pages + Refs");
    expect(screen.getByTestId("metric-citation-font")).toHaveTextContent("10pt Times");
    expect(
      screen.getByRole("button", { name: /Apply CVPR 2025 Template/i })
    ).toBeInTheDocument();

    // Hover ICLR 2025 -> immediate live preview switch to Single-Column
    const list = screen.getByTestId("template-list");
    const iclrCard = within(list)
      .getByText("ICLR 2025 (Conference)")
      .closest("button") as HTMLButtonElement;
    fireEvent.mouseEnter(iclrCard);

    expect(screen.getByTestId("sheet-column-badge")).toHaveTextContent("1-COL");
    expect(screen.getByTestId("single-column-body")).toBeInTheDocument();
    expect(screen.queryByTestId("two-column-body")).not.toBeInTheDocument();
    expect(
      screen.getByText(/spacious 5\.5-inch single-column layout allowing 9–10 pages/i)
    ).toBeInTheDocument();
    expect(screen.getByTestId("metric-column-layout")).toHaveTextContent("Single-Column");
    expect(screen.getByTestId("metric-column-layout")).toHaveTextContent("5.5 in body");
    expect(screen.getByTestId("metric-page-limit")).toHaveTextContent("9-10 pages + Refs");
    expect(screen.getByTestId("metric-citation-font")).toHaveTextContent(
      "Author-Year (iclr2025_conference / natbib)"
    );
    expect(
      screen.getByRole("button", { name: /Apply ICLR 2025 Template/i })
    ).toBeInTheDocument();

    // Click ACL 2025 -> marks card selected and updates preview to Two-Column A4
    const aclCard = within(list)
      .getByText("ACL / EMNLP 2025 (ARR)")
      .closest("button") as HTMLButtonElement;
    fireEvent.click(aclCard);
    expect(aclCard).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("sheet-column-badge")).toHaveTextContent("2-COL");
    expect(screen.getByTestId("metric-page-limit")).toHaveTextContent("A4 (210 × 297 mm)");
    expect(screen.getByTestId("metric-citation-font")).toHaveTextContent("11pt Times");
  });

  it("toggles Margin Rulers and switches between Page 1, End-Matter & Limits, and LaTeX Source tabs", () => {
    render(
      <TemplateSelectorView
        templates={BUNDLED_MINIMAL_TEMPLATES}
        activeTemplateId="acl2025"
        health={makeHealth()}
        onApplyTemplate={vi.fn()}
        onBackToStudio={vi.fn()}
      />
    );

    // Margin Rulers default On
    const rulerToggle = screen.getByRole("button", { name: "Margin Rulers: On" });
    expect(rulerToggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("margin-ruler-bar")).toHaveTextContent("A4 (210 × 297 mm)");
    expect(screen.getByTestId("margin-guides")).toBeInTheDocument();

    // Toggle Off -> hides ruler bar and dashed margin guides
    fireEvent.click(rulerToggle);
    expect(
      screen.getByRole("button", { name: "Margin Rulers: Off" })
    ).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("margin-ruler-bar")).not.toBeInTheDocument();
    expect(screen.queryByTestId("margin-guides")).not.toBeInTheDocument();

    // Switch to End-Matter & Limits tab
    fireEvent.click(screen.getByRole("tab", { name: /End-Matter & Limits/i }));
    const endMatterSeq = screen.getByTestId("endmatter-sequence");
    expect(within(endMatterSeq).getByText("Main Manuscript Body")).toBeInTheDocument();
    expect(within(endMatterSeq).getByText("Limitations")).toBeInTheDocument();
    expect(within(endMatterSeq).getByText("References (Excluded)")).toBeInTheDocument();
    expect(within(endMatterSeq).getByText("Appendix & Supplementary")).toBeInTheDocument();

    // Click Limitations block to inspect its LaTeX command hint
    fireEvent.click(within(endMatterSeq).getByText("Limitations"));
    expect(within(endMatterSeq).getByText("\\section*{Limitations}")).toBeInTheDocument();

    // Switch to LaTeX Source tab
    fireEvent.click(screen.getByRole("tab", { name: /LaTeX Source/i }));
    const sourceSheet = screen.getByTestId("latex-source-sheet");
    expect(within(sourceSheet).getByText("templates/acl2025/template.tex")).toBeInTheDocument();
    expect(within(sourceSheet).getByText(/\\usepackage\[review\]\{acl\}/)).toBeInTheDocument();
  });

  it("invokes onApplyTemplate, onBackToStudio, onBrowseCustomFolder, and onInstallBuiltinTex callbacks", () => {
    const onApplyTemplate = vi.fn();
    const onBackToStudio = vi.fn();
    const onBrowseCustomFolder = vi.fn();
    const onInstallBuiltinTex = vi.fn();

    render(
      <TemplateSelectorView
        templates={BUNDLED_MINIMAL_TEMPLATES}
        activeTemplateId="cvpr2025"
        health={makeHealth({ tectonic: false, pdflatex: false })}
        onApplyTemplate={onApplyTemplate}
        onBrowseCustomFolder={onBrowseCustomFolder}
        onInstallBuiltinTex={onInstallBuiltinTex}
        onBackToStudio={onBackToStudio}
      />
    );

    // Click Install TeX Engine button when unavailable
    fireEvent.click(screen.getByRole("button", { name: /Install TeX Engine/i }));
    expect(onInstallBuiltinTex).toHaveBeenCalledTimes(1);

    // Click Custom Folder button
    fireEvent.click(screen.getByRole("button", { name: /Custom Folder/i }));
    expect(onBrowseCustomFolder).toHaveBeenCalledTimes(1);

    // Click Back to Input Studio
    fireEvent.click(screen.getByRole("button", { name: /Back to Input Studio/i }));
    expect(onBackToStudio).toHaveBeenCalledTimes(1);

    // Select NeurIPS 2025 and click Apply
    const list = screen.getByTestId("template-list");
    fireEvent.click(within(list).getByText("NeurIPS 2025 (Conference)"));
    fireEvent.click(screen.getByRole("button", { name: /Apply NeurIPS 2025 Template/i }));
    expect(onApplyTemplate).toHaveBeenCalledWith("neurips2025");
  });

  it("prefers enriched metadata fields passed on TemplateDescriptor over built-in fallbacks", () => {
    const customEnriched: TemplateDescriptor[] = [
      {
        ...BUNDLED_MINIMAL_TEMPLATES[0],
        margins_summary: "Custom Backend Margins 0.9in",
        venue_explanation: "Custom backend explanation from paper_orchestra.rs",
        tex_preview: "% Custom backend LaTeX source snippet",
        end_matter_rules: ["Custom Backend Rule 1"],
      },
    ];

    render(
      <TemplateSelectorView
        templates={customEnriched}
        activeTemplateId="cvpr2025"
        health={makeHealth({ tectonic: true })}
        onApplyTemplate={vi.fn()}
        onBackToStudio={vi.fn()}
      />
    );

    expect(screen.getByTestId("margin-ruler-bar")).toHaveTextContent(
      "Custom Backend Margins 0.9in"
    );
    expect(
      screen.getByText("Custom backend explanation from paper_orchestra.rs")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /End-Matter & Limits/i }));
    expect(screen.getByText("Custom Backend Rule 1")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /LaTeX Source/i }));
    expect(
      screen.getByText(/% Custom backend LaTeX source snippet/)
    ).toBeInTheDocument();
  });
});
