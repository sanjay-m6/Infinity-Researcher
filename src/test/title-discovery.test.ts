import { describe, expect, it, vi } from "vitest";
import {
  keywordList,
  recentSources,
  searchTitlePapers,
  titleWindow,
} from "../features/projects/titleDiscovery";
import * as api from "../lib/desktop-api";
import { discoverSessionStore } from "../features/discover/discoverSessionStore";

vi.mock("../lib/desktop-api", () => ({
  startWebsiteSearchStream: vi.fn(),
  startPythonSearchStream: vi.fn(),
  cancelPythonSearch: vi.fn().mockResolvedValue(undefined),
  cancelWebsiteSearch: vi.fn().mockResolvedValue(undefined),
}));

const paper = (id: string, date: string, doi?: string) =>
  ({
    id,
    title: "Tamil text classification " + id,
    publication_date: date,
    canonical_doi: doi,
    source_name: "Test",
    relevance_score: 1,
  }) as api.DiscoveredSearchResult;

describe("Discover title recommendations", () => {
  it("clamps leap years and checks both publication boundaries", () => {
    expect(titleWindow(new Date(2024, 1, 29)).from).toBe("2021-02-28");
    const result = recentSources(
      ["2023-12-18", "2023-12-19", "2026-12-19", "2026-12-20", "2026", "2025", ""].map(
        (d) => paper(d, d)
      ),
      new Date(2026, 11, 19)
    );
    expect(result.sources).toHaveLength(3);
    expect(result.uncertain).toBe(2);
  });
  it("merges DOI mirrors and exports unique keywords only", () => {
    const { sources } = recentSources(
      [
        paper("1", "2025", "doi:10.1/X"),
        paper("2", "2025", "https://doi.org/10.1/x"),
        paper("3", "2025"),
      ],
      new Date(2026, 11, 19)
    );
    expect(sources).toHaveLength(2);
    expect(keywordList(" Tamil NLP, tamil NLP ;  classification\n")).toEqual([
      "Tamil NLP",
      "classification",
    ]);
  });
  it("uses an isolated Rust stream and cleans up early completion", async () => {
    const stop = vi.fn();
    const year = String(new Date().getFullYear() - 1);
    vi.mocked(api.startWebsiteSearchStream).mockImplementationOnce(
      async (_, emit, id = "") => {
        for (const session_id of ["stale", id])
          emit({
            type: "paper_found",
            session_id,
            source_id: "arxiv",
            paper: paper(session_id, year),
          });
        emit({
          type: "search_completed",
          session_id: id,
          total_unique: 1,
          duration_ms: 1,
        });
        return stop;
      }
    );
    const result = await searchTitlePapers(
      "Tamil",
      new AbortController().signal,
      vi.fn()
    );
    expect(result.sources).toHaveLength(1);
    expect(stop).toHaveBeenCalledOnce();
  });
  it("cancels only the title session when the Python listener is still starting", async () => {
    const state = vi
      .spyOn(discoverSessionStore, "getState")
      .mockReturnValue({ ...discoverSessionStore.getState(), activeEngine: "python" });
    const stop = vi.fn();
    vi.mocked(api.startPythonSearchStream).mockResolvedValueOnce(stop);
    const c = new AbortController();
    const run = searchTitlePapers("Tamil", c.signal, vi.fn());
    c.abort();
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
    expect(api.cancelPythonSearch).toHaveBeenCalledWith(
      expect.stringMatching(/^titles_/)
    );
    expect(stop).toHaveBeenCalledOnce();
    state.mockRestore();
  });
});
