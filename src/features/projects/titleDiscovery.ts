import {
  startWebsiteSearchStream,
  startPythonSearchStream,
  cancelWebsiteSearch,
  cancelPythonSearch,
  type DiscoveredSearchResult,
  type TopicSupportingSource,
} from "../../lib/desktop-api";
import { createSearchPlan } from "../../lib/search/searchPlanner";
import { discoverSessionStore } from "../discover/discoverSessionStore";

export function titleWindow(now = new Date()) {
  const year = now.getFullYear() - 3;
  const month = now.getMonth();
  const day = Math.min(now.getDate(), new Date(year, month + 1, 0).getDate());
  const date = (y: number, d: number) =>
    [y, String(month + 1).padStart(2, "0"), String(d).padStart(2, "0")].join("-");
  return { from: date(year, day), to: date(year + 3, now.getDate()) };
}

const words = (s: string) =>
  s.normalize("NFC").match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*/gu) ?? [];
const key = (s: string) => words(s).join(" ").toLowerCase();
export function keywordList(raw: string) {
  const seen = new Set<string>();
  return raw
    .split(/[,;\n]+/)
    .map((value) => value.trim().replace(/\s+/g, " "))
    .filter((value) => {
      const id = value.normalize("NFC").toLowerCase();
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
}

export function exportKeywords(raw: string) {
  const blob = new Blob([keywordList(raw).join("\n")], {
    type: "text/plain;charset=utf-8",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "research-keywords.txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function recentSources(papers: DiscoveredSearchResult[], now = new Date()) {
  const { from, to } = titleWindow(now);
  const unique = new Map<string, TopicSupportingSource>();
  let uncertain = 0;
  for (const p of [...papers].sort((a, b) => b.relevance_score - a.relevance_score)) {
    if (!p.title?.trim() || p.id.startsWith("mock_")) continue;
    const raw = p.publication_date?.trim() ?? "";
    const date = raw.match(/^\d{4}-\d{2}-\d{2}(?=$|T|\s)/)?.[0];
    const year = Number(raw.match(/^\d{4}/)?.[0] ?? p.publication_year);
    if (
      date &&
      Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date
    ) {
      if (date < from || date > to) continue;
    } else {
      if (!year || year === +from.slice(0, 4) || year === +to.slice(0, 4)) {
        uncertain++;
        continue;
      }
      if (year < +from.slice(0, 4) || year > +to.slice(0, 4)) continue;
    }
    const doi = p.canonical_doi
      ?.trim()
      .toLowerCase()
      .replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/, "");
    const id = doi || [key(p.title), year, p.authors?.[0]].join("|");
    if (!unique.has(id))
      unique.set(id, {
        title: p.title.trim(),
        year,
        doi: doi || null,
        source: p.source_name,
        venue: p.venue,
        url: p.landing_url,
      });
  }
  return { sources: Array.from(unique.values()).slice(0, 20), uncertain };
}

export function searchTitlePapers(
  query: string,
  signal: AbortSignal,
  progress: (count: number) => void
) {
  const session = discoverSessionStore.getState();
  const { from, to } = titleWindow();
  const plan = createSearchPlan(query, session.selectedSources, {
    yearStart: +from.slice(0, 4),
    yearEnd: +to.slice(0, 4),
  });
  const python = session.activeEngine === "python";
  const start = python ? startPythonSearchStream : startWebsiteSearchStream;
  const cancel = python ? cancelPythonSearch : cancelWebsiteSearch;
  const id = "titles_" + crypto.randomUUID();
  const records = new Map<string, DiscoveredSearchResult>();
  return new Promise<ReturnType<typeof recentSources> & { partial: boolean }>(
    (resolve, reject) => {
      let done = false,
        partial = false;
      let unlisten: (() => void) | undefined;
      const finish = (error?: unknown) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        unlisten?.();
        if (error) reject(error);
        else resolve({ ...recentSources([...records.values()]), partial });
      };
      const abort = () => {
        finish(new DOMException("Cancelled", "AbortError"));
        void cancel(id).catch(() => {});
      };
      const timer = setTimeout(() => {
        partial = true;
        finish();
        void cancel(id).catch(() => {});
      }, 60000);
      if (signal.aborted) {
        abort();
        return;
      }
      signal.addEventListener("abort", abort);
      if (!plan.targetSources.length) {
        finish(new Error("Select a supported source in Discover."));
        return;
      }
      void start(
        {
          query: plan.sourceQuery || query,
          sources: plan.targetSources,
          year_start: plan.sourceFilters.year_start ?? +from.slice(0, 4),
          year_end: plan.sourceFilters.year_end ?? +to.slice(0, 4),
          content_type: plan.sourceFilters.content_type || null,
          author: plan.sourceFilters.author || null,
          open_access_only: false,
          limit_per_source: Math.min(20, session.limitPerSource || 10),
        },
        (event) => {
          if (done || event.session_id !== id) return;
          switch (event.type) {
            case "paper_found":
            case "paper_updated":
              records.set(event.paper.id, event.paper);
              progress(records.size);
              break;
            case "source_failed":
              partial = true;
              break;
            case "search_error":
              if (event.source_id) partial = true;
              else finish(new Error(event.message));
              break;
            case "search_failed":
              finish(new Error(event.error));
              break;
            case "search_completed_with_errors":
            case "search_timed_out":
            case "search_cancelled":
              partial = true;
              finish();
              break;
            case "search_completed":
            case "search_no_results":
              finish();
              break;
          }
        },
        id
      )
        .then((stop) => {
          if (done) stop();
          else unlisten = stop;
        })
        .catch(finish);
    }
  );
}
