import type { Paper } from "../../types/domain";
import type {
  ExtractedManuscriptPackage,
  ExtractedSectionBlock,
} from "../../lib/desktop-api";

export type ManuscriptScopeKey = "full" | "body" | "abstract" | "references" | string;

const KNOWN_HEADINGS = new Set([
  "abstract",
  "introduction",
  "background",
  "related work",
  "literature review",
  "preliminaries",
  "methodology",
  "methods",
  "materials and methods",
  "proposed method",
  "system architecture",
  "experimental setup",
  "experiments",
  "results",
  "evaluation",
  "results and discussion",
  "discussion",
  "limitations",
  "future work",
  "conclusion",
  "conclusions",
  "acknowledgments",
  "acknowledgements",
  "ethics statement",
  "funding",
  "conflict of interest",
  "competing interests",
  "ai disclosure",
  "data availability",
  "references",
  "bibliography",
  "works cited",
  "appendix",
]);

export function encodeArrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Splits plain-text, Markdown, or LaTeX manuscripts into navigable sections,
 * separating body prose from references and extracting title, abstract, DOI, and keywords.
 */
export function splitPlainTextManuscriptSections(rawText: string): {
  title: string | null;
  abstractText: string | null;
  keywords: string[];
  sections: ExtractedSectionBlock[];
  bodyWithoutReferences: string;
  referencesText: string;
  doi: string | null;
} {
  const mdRe = /^(#{1,6})\s+(.+?)\s*#*$/;
  const texRe = /^\\(?:sub)*section\*?\{([^}]+)\}/;
  const numRe = /^(\d+(?:\.\d+){0,3})\.?\s+([A-Z][A-Za-z0-9\s,&:/()' -]{1,90})$/;

  const lines = rawText.split(/\r?\n/);
  let title: string | null = null;
  let keywords: string[] = [];
  const sections: ExtractedSectionBlock[] = [];
  const preamble: string[] = [];
  const bodyParts: string[] = [];
  const refParts: string[] = [];
  let current: { heading: string; level: number; lines: string[] } | null = null;

  const flush = (sec: { heading: string; level: number; lines: string[] }) => {
    const text = sec.lines.join("\n").trim();
    if (!text) return;
    const hLow = sec.heading.toLowerCase();
    const isRef =
      hLow.includes("reference") || hLow.includes("bibliography") || hLow === "works cited";
    if (isRef) {
      refParts.push(`${sec.heading}\n${text}`);
    } else {
      bodyParts.push(`${sec.heading}\n${text}`);
    }
    const slug = hLow.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    sections.push({
      id: `sec_${sections.length + 1}_${slug || "section"}`,
      heading: sec.heading,
      level: sec.level,
      word_count: text.split(/\s+/).filter(Boolean).length,
      text,
    });
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (current && current.lines.length > 0 && current.lines[current.lines.length - 1] !== "") {
        current.lines.push("");
      }
      continue;
    }

    const low = trimmed.toLowerCase();
    if (
      keywords.length === 0 &&
      (low.startsWith("keywords:") ||
        low.startsWith("key words:") ||
        low.startsWith("index terms:"))
    ) {
      const idx = trimmed.indexOf(":");
      if (idx !== -1) {
        keywords = trimmed
          .slice(idx + 1)
          .split(/[;,]/)
          .map((s) => s.trim())
          .filter((s) => s.length >= 2);
        continue;
      }
    }

    let headingHit: { heading: string; level: number } | null = null;
    const mdMatch = mdRe.exec(trimmed);
    const texMatch = texRe.exec(trimmed);
    const numMatch = numRe.exec(trimmed);

    if (mdMatch) {
      const lvl = mdMatch[1].length;
      const h = mdMatch[2].trim();
      if (!title && lvl === 1 && sections.length === 0 && !current) {
        title = h;
        continue;
      }
      headingHit = { heading: h, level: lvl };
    } else if (texMatch) {
      const lvl = trimmed.startsWith("\\subsub")
        ? 3
        : trimmed.startsWith("\\sub")
          ? 2
          : 1;
      headingHit = { heading: texMatch[1].trim(), level: lvl };
    } else if (numMatch && !trimmed.endsWith(".") && trimmed.length <= 96) {
      headingHit = {
        heading: trimmed.replace(/:$/, ""),
        level: numMatch[1].split(".").length,
      };
    } else {
      const stripped = trimmed.replace(/[:.]+$/, "").toLowerCase();
      if (KNOWN_HEADINGS.has(stripped)) {
        headingHit = { heading: trimmed.replace(/:$/, ""), level: 1 };
      }
    }

    if (headingHit) {
      if (current) {
        flush(current);
      }
      current = { heading: headingHit.heading, level: headingHit.level, lines: [] };
      continue;
    }

    if (!title && sections.length === 0 && !current && trimmed.length >= 4 && trimmed.length <= 220) {
      if (!low.startsWith("abstract") && !low.startsWith("doi:")) {
        title = trimmed.replace(/^title:\s*/i, "").trim();
        continue;
      }
    }

    if (current) {
      current.lines.push(trimmed);
    } else {
      preamble.push(trimmed);
    }
  }

  if (current) {
    flush(current);
  }

  if (bodyParts.length === 0 && rawText.trim()) {
    bodyParts.push(rawText.trim());
  } else if (preamble.length > 0 && bodyParts.length > 0) {
    bodyParts.unshift(preamble.join("\n"));
  }

  const abstractSection = sections.find(
    (s) => s.heading.toLowerCase() === "abstract"
  );
  const doiMatch = /\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+\b/.exec(rawText);

  return {
    title,
    abstractText: abstractSection?.text || null,
    keywords,
    sections,
    bodyWithoutReferences: bodyParts.join("\n\n").trim(),
    referencesText: refParts.join("\n\n").trim(),
    doi: doiMatch ? doiMatch[0].replace(/[.,;]+$/, "") : null,
  };
}

export function buildPlainTextManuscriptPackage(
  fileName: string,
  rawText: string
): ExtractedManuscriptPackage {
  const ext = fileName.split(".").pop()?.toLowerCase() || "txt";
  const parsed = splitPlainTextManuscriptSections(rawText);
  const words = rawText.trim() ? rawText.trim().split(/\s+/).length : 0;

  return {
    file_name: fileName,
    file_type: ext,
    file_hash: `txt_${rawText.length}_${words}`,
    file_size_bytes: rawText.length,
    extraction_method: ext === "tex" || ext === "bib" ? "client_latex_text" : "client_plain_text",
    requires_ocr: false,
    warnings: [],
    title: parsed.title,
    abstract_text: parsed.abstractText,
    keywords: parsed.keywords,
    doi: parsed.doi,
    full_text: rawText,
    body_without_references_text: parsed.bodyWithoutReferences || rawText,
    references_text: parsed.referencesText,
    sections: parsed.sections,
    references: [],
    detected_citation_style: null,
    declarations_detected: {
      ethics: { detected: /\bIRB\b|ethics\s+(?:committee|approval)/i.test(rawText), snippet: null },
      funding: { detected: /funded\s+by|grant\s+(?:no|number|id)/i.test(rawText), snippet: null },
      conflict_of_interest: {
        detected: /conflict[s]?\s+of\s+interest|competing\s+interest/i.test(rawText),
        snippet: null,
      },
      ai_disclosure: {
        detected: /generative\s+ai|ai\s+disclosure|use\s+of\s+ai/i.test(rawText),
        snippet: null,
      },
      data_availability: {
        detected: /data\s+availability|code\s+availability/i.test(rawText),
        snippet: null,
      },
    },
    metrics: {
      word_count: words,
      char_count: rawText.length,
      abstract_word_count: parsed.abstractText
        ? parsed.abstractText.split(/\s+/).filter(Boolean).length
        : null,
      section_count: parsed.sections.length || null,
      page_count: null,
      figure_count: null,
      table_count: null,
      reference_count: null,
      file_size_bytes: rawText.length,
      detected_citation_style: null,
      page_width_in: null,
      page_height_in: null,
      margin_top_in: null,
      margin_bottom_in: null,
      margin_left_in: null,
      margin_right_in: null,
      primary_font: null,
      font_size_pt: null,
    },
    concepts: {
      research_domain: null,
      subdomains: [],
      objectives: [],
      methodology_summary: null,
      contributions: [],
      findings_summary: null,
      ai_provider_used: null,
    },
  };
}

export function buildLibraryPaperManuscriptPackage(
  paper: Paper
): ExtractedManuscriptPackage {
  const combined = `${paper.title}${paper.abstract ? `\n\nAbstract\n${paper.abstract}` : ""}`;
  const base = buildPlainTextManuscriptPackage(`${paper.title.slice(0, 32)}.txt`, combined);
  return {
    ...base,
    extraction_method: "library_paper_metadata",
    title: paper.title,
    abstract_text: paper.abstract || null,
    keywords: paper.tags || [],
    doi: paper.doi || base.doi,
    warnings: [
      "Loaded from saved Library metadata (Title & Abstract) because no local PDF/DOCX file path was attached.",
    ],
  };
}

export function resolveManuscriptScopeText(
  pkg: ExtractedManuscriptPackage | null,
  scope: ManuscriptScopeKey
): string {
  if (!pkg) return "";
  switch (scope) {
    case "full":
      return pkg.full_text;
    case "body":
      return pkg.body_without_references_text || pkg.full_text;
    case "abstract":
      return (
        pkg.abstract_text ||
        pkg.sections.find((s) => s.heading.toLowerCase() === "abstract")?.text ||
        pkg.full_text
      );
    case "references":
      if (pkg.references_text) return pkg.references_text;
      if (pkg.references.length > 0) {
        return pkg.references.map((r) => r.raw_text).join("\n");
      }
      return pkg.sections.find((s) => s.heading.toLowerCase().includes("reference"))?.text || "";
    default: {
      const sec = pkg.sections.find((s) => s.id === scope);
      return sec ? `${sec.heading}\n\n${sec.text}` : pkg.full_text;
    }
  }
}
