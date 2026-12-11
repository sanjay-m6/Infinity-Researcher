import React, { useState, useEffect, useCallback, useRef } from "react";
import { X, Search, Plus, BookOpen, Check, Loader2 } from "lucide-react";
import { DbPaper } from "../../lib/desktop-api/types";
import * as desktopApi from "../../lib/desktop-api";
import { Button } from "../../components/ui/Button";
import { PaperCardSkeleton } from "../../components/ui/Skeleton";

interface AddPapersModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingPaperIds: Set<string>;
  onAddPaper: (paperId: string) => Promise<void>;
}

export const AddPapersModal: React.FC<AddPapersModalProps> = ({
  isOpen,
  onClose,
  existingPaperIds,
  onAddPaper,
}) => {
  const [libraryPapers, setLibraryPapers] = useState<DbPaper[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const loadLibrary = useCallback(async () => {
    setIsLoading(true);
    try {
      const page = await desktopApi.listPapers({ page: 1, page_size: 100 });
      setLibraryPapers(page.items);
    } catch (err) {
      console.warn("Could not load library papers:", err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      void loadLibrary();
    }
  }, [isOpen, loadLibrary]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen) {
      if (!dialog.open) {
        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "");
        }
      }
    } else if (dialog.open || dialog.hasAttribute("open")) {
      if (typeof dialog.close === "function") {
        dialog.close();
      } else {
        dialog.removeAttribute("open");
      }
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const filteredPapers = libraryPapers.filter((p) => {
    const q = searchQuery.toLowerCase();
    return (
      p.title.toLowerCase().includes(q) ||
      (p.abstract_text && p.abstract_text.toLowerCase().includes(q)) ||
      (p.venue && p.venue.toLowerCase().includes(q))
    );
  });

  const handleAdd = async (paperId: string) => {
    setAddingId(paperId);
    try {
      await onAddPaper(paperId);
    } finally {
      setAddingId(null);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="add-papers-modal-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      className="w-[calc(100vw-2rem)] max-w-2xl rounded-xl shadow-2xl overflow-hidden"
    >
      <div className="w-full bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden max-h-[82vh] select-text">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-primary" />
            <div>
              <h1
                id="add-papers-modal-title"
                className="font-semibold text-slate-900 dark:text-white text-base"
              >
                Add Papers to Literature Review Matrix
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pick papers from your saved Research Library to extract and compare
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close add papers dialog"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search Bar */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3.5 top-3 text-slate-400" />
            <label htmlFor="add-papers-search-input" className="sr-only">
              Search saved library papers
            </label>
            <input
              id="add-papers-search-input"
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search library by paper title, abstract, or venue..."
              className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-primary/30 focus:outline-none"
            />
          </div>
        </div>

        {/* Paper List */}
        <div className="p-4 overflow-y-auto flex-1 space-y-2.5">
          {isLoading ? (
            <PaperCardSkeleton count={3} />
          ) : filteredPapers.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 space-y-1">
              <p className="font-medium text-slate-700 dark:text-slate-300">
                No matching papers found
              </p>
              <p className="text-xs text-slate-400">
                Discover and save papers from Search or import PDFs into your Library.
              </p>
            </div>
          ) : (
            filteredPapers.map((paper) => {
              const isAlreadyAdded = existingPaperIds.has(paper.id);
              const isProcessing = addingId === paper.id;

              return (
                <div
                  key={paper.id}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 hover:border-slate-300 dark:hover:border-slate-700 flex items-center justify-between gap-4 transition-colors"
                >
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {paper.title}
                      </h2>
                      {paper.publication_year && (
                        <span className="text-xs px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 font-mono tabular-nums shrink-0">
                          {paper.publication_year}
                        </span>
                      )}
                    </div>
                    {paper.abstract_text && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {paper.abstract_text}
                      </p>
                    )}
                  </div>

                  <div className="shrink-0">
                    {isAlreadyAdded ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 px-2.5 py-1 rounded-md bg-emerald-50 dark:bg-emerald-950 border border-emerald-200 dark:border-emerald-800">
                        <Check className="w-3.5 h-3.5" />
                        <span>In Matrix</span>
                      </span>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => handleAdd(paper.id)}
                        disabled={isProcessing}
                        className="flex items-center gap-1.5"
                      >
                        {isProcessing ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                        <span>{isProcessing ? "Extracting..." : "Add & Extract"}</span>
                      </Button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 flex justify-end">
          <Button type="button" variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </dialog>
  );
};
