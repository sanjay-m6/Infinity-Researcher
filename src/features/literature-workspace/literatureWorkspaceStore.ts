import { LiteraturePaper } from "./types";

export const LITERATURE_WORKSPACE_PAPERS_KEY = "lit_workspace_papers";

type WorkspaceListener = (papers: LiteraturePaper[]) => void;

const listeners = new Set<WorkspaceListener>();

function normalizeTitle(title: string | null | undefined): string {
  return (title || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeDoi(doi: string | null | undefined): string {
  return (doi || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, "")
    .replace(/^doi:\s*/i, "");
}

export function getLiteratureWorkspacePapers(): LiteraturePaper[] {
  try {
    const raw = localStorage.getItem(LITERATURE_WORKSPACE_PAPERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLiteratureWorkspacePapers(papers: LiteraturePaper[]): void {
  const serialized = JSON.stringify(papers);
  try {
    if (localStorage.getItem(LITERATURE_WORKSPACE_PAPERS_KEY) === serialized) {
      return;
    }
    localStorage.setItem(LITERATURE_WORKSPACE_PAPERS_KEY, serialized);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  listeners.forEach((listener) => {
    try {
      listener(papers);
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function isPaperInLiteratureWorkspace(
  papers: LiteraturePaper[],
  candidate: {
    id?: string | null;
    paper_id?: string | null;
    title?: string | null;
    canonical_doi?: string | null;
    doi?: string | null;
    documentHash?: string | null;
  }
): boolean {
  const candidateIds = new Set(
    [candidate.id, candidate.paper_id].filter(
      (value): value is string => Boolean(value && value.trim())
    )
  );
  const candDoi = normalizeDoi(candidate.canonical_doi ?? candidate.doi);
  const candTitle = normalizeTitle(candidate.title);
  const candHash = candidate.documentHash?.trim();

  return papers.some((existing) => {
    if (candidateIds.has(existing.id)) return true;
    if (candHash && existing.documentHash === candHash) return true;
    const existingDoi = normalizeDoi(existing.doi);
    if (candDoi && existingDoi && candDoi === existingDoi) return true;
    const existingTitle = normalizeTitle(existing.title);
    return Boolean(candTitle && existingTitle && candTitle === existingTitle);
  });
}

export function addPaperToLiteratureWorkspace(paper: LiteraturePaper): {
  added: boolean;
  papers: LiteraturePaper[];
} {
  const current = getLiteratureWorkspacePapers();
  if (
    isPaperInLiteratureWorkspace(current, {
      id: paper.id,
      title: paper.title,
      doi: paper.doi,
      documentHash: paper.documentHash,
    })
  ) {
    // Update localPdfPath if the newly saved offline record provides one
    let updated = false;
    const next = current.map((existing) => {
      if (
        existing.id === paper.id ||
        normalizeTitle(existing.title) === normalizeTitle(paper.title)
      ) {
        if (paper.localPdfPath && !existing.localPdfPath) {
          updated = true;
          return {
            ...existing,
            localPdfPath: paper.localPdfPath,
            hasFullText: true,
          };
        }
      }
      return existing;
    });
    if (updated) {
      saveLiteratureWorkspacePapers(next);
      return { added: false, papers: next };
    }
    return { added: false, papers: current };
  }

  const next = [paper, ...current];
  saveLiteratureWorkspacePapers(next);
  return { added: true, papers: next };
}

export function subscribeLiteratureWorkspacePapers(
  listener: WorkspaceListener
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
