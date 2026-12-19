import React, { useState } from "react";
import { Modal } from "../../../components/ui/Modal";
import { Button } from "../../../components/ui/Button";
import { Search, FileText, BookOpen, Clock } from "lucide-react";
import { DbNote, searchNotes } from "../../../lib/desktop-api";
import { Paper } from "../../../types/domain";

interface NotesSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  papers: Paper[];
  onOpenPaper: (paper: Paper) => void;
}

export const NotesSearchModal: React.FC<NotesSearchModalProps> = ({
  isOpen,
  onClose,
  papers,
  onOpenPaper,
}) => {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DbNote[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const paperMap = new Map<string, Paper>(papers.map((p) => [p.id, p]));

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setIsSearching(true);
    setHasSearched(true);
    try {
      const res = await searchNotes(query.trim());
      setResults(res);
    } catch {
      // In web preview fallback, handle gracefully
      setResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Global Research Notes Search"
      maxWidth="lg"
    >
      <div className="space-y-4">
        <p className="text-xs text-muted-foreground">
          Query across all annotations, thoughts, and extracted quotes anchored to your
          research papers
        </p>

        <form onSubmit={handleSearch} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search note contents, keywords, quotes..."
              className="w-full text-xs pl-9 pr-3 py-2 rounded-lg border border-input bg-background text-foreground focus:outline-hidden focus:ring-1 focus:ring-ring"
              autoFocus
            />
          </div>
          <Button size="sm" type="submit" disabled={isSearching || !query.trim()}>
            {isSearching ? "Searching..." : "Search Notes"}
          </Button>
        </form>

        {/* Results */}
        {hasSearched && results.length === 0 && (
          <div className="py-8 text-center text-muted-foreground">
            <FileText className="w-8 h-8 mx-auto mb-2 opacity-50" strokeWidth={1.5} />
            <p className="text-xs">No research notes matched &quot;{query}&quot;</p>
          </div>
        )}

        {results.length > 0 && (
          <div className="max-h-96 overflow-y-auto space-y-3 pr-1">
            {results.map((note) => {
              const matchedPaper = paperMap.get(note.paper_id);

              return (
                <div
                  key={note.id}
                  className="p-4 rounded-lg border border-border bg-surface-muted hover:border-foreground/25 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2 mb-1">
                    <h4 className="text-xs font-semibold text-foreground">
                      {note.title || "Untitled research note"}
                    </h4>
                    {note.page_number && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-primary/10 text-primary border border-primary/20 shrink-0 tabular-nums">
                        Page {note.page_number}
                      </span>
                    )}
                  </div>

                  {matchedPaper && (
                    <p className="text-[11px] text-muted-foreground mb-2 truncate">
                      Paper:{" "}
                      <span className="font-medium text-foreground/85">
                        {matchedPaper.title}
                      </span>
                    </p>
                  )}

                  {note.highlighted_text && (
                    <blockquote className="text-[11px] text-muted-foreground pl-3 border-l-2 border-primary/50 my-2 line-clamp-2">
                      &ldquo;{note.highlighted_text}&rdquo;
                    </blockquote>
                  )}

                  <p className="text-xs text-foreground/90 whitespace-pre-wrap line-clamp-4 leading-relaxed mb-3">
                    {note.content_markdown}
                  </p>

                  <div className="flex items-center justify-between pt-2 border-t border-border-subtle text-[11px] text-muted-foreground">
                    <span className="flex items-center gap-1 tabular-nums">
                      <Clock className="w-3 h-3" strokeWidth={1.5} />
                      Updated {new Date(note.updated_at).toLocaleDateString()}
                    </span>

                    {matchedPaper && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenPaper(matchedPaper);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
                        <span>Open paper</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex justify-end pt-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
};
