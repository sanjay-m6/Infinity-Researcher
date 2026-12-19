import React from "react";
import { Paper } from "../../../types/domain";
import { CheckSquare, Square, BookOpen, Edit2, Trash2, ExternalLink } from "lucide-react";
import { getSemanticTagColor, READING_STATUS_CONFIG, ReadingStatus } from "../types";

interface PaperCompactViewProps {
  papers: Paper[];
  selectedPaperIds: string[];
  onToggleSelect: (id: string, e: React.MouseEvent) => void;
  onOpenPdf: (paper: Paper) => void;
  onEditPaper: (paper: Paper) => void;
  onDeletePaper: (id: string) => void;
  onUpdateReadingStatus: (id: string, status: ReadingStatus) => void;
}

export const PaperCompactView: React.FC<PaperCompactViewProps> = ({
  papers,
  selectedPaperIds,
  onToggleSelect,
  onOpenPdf,
  onEditPaper,
  onDeletePaper,
  onUpdateReadingStatus,
}) => {
  return (
    <div className="rounded-xl border border-border bg-card divide-y divide-border-subtle overflow-hidden">
      {papers.map((paper) => {
        const isSelected = selectedPaperIds.includes(paper.id);
        const status = (paper.readingStatus || "unread") as ReadingStatus;
        const statusConfig =
          READING_STATUS_CONFIG[status] || READING_STATUS_CONFIG.unread;

        return (
          <div
            key={paper.id}
            className={`group flex items-center justify-between gap-3 px-4 py-2 transition-colors ${
              isSelected ? "bg-primary/5" : "hover:bg-muted/50"
            }`}
          >
            {/* Left: Checkbox + Status + Title & Primary details */}
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={(e) => onToggleSelect(paper.id, e)}
                className="text-muted-foreground hover:text-primary focus:outline-hidden shrink-0 cursor-pointer"
                aria-label={`Select ${paper.title}`}
              >
                {isSelected ? (
                  <CheckSquare className="w-4 h-4 text-primary" strokeWidth={1.5} />
                ) : (
                  <Square className="w-4 h-4" strokeWidth={1.5} />
                )}
              </button>

              <select
                value={status}
                onChange={(e) =>
                  onUpdateReadingStatus(paper.id, e.target.value as ReadingStatus)
                }
                className={`text-[11px] font-medium px-2 py-0.5 rounded-full border cursor-pointer shrink-0 focus:outline-hidden ${statusConfig.badgeClass}`}
                title="Change status"
              >
                <option value="unread">Unread</option>
                <option value="in_progress">In Progress</option>
                <option value="read">Read</option>
                <option value="archived">Archived</option>
              </select>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h4
                    onClick={() => onOpenPdf(paper)}
                    className="text-xs font-medium text-foreground truncate cursor-pointer hover:text-primary transition-colors"
                    title={paper.title}
                  >
                    {paper.title}
                  </h4>
                  {paper.year && (
                    <span className="text-[11px] text-muted-foreground shrink-0 tabular-nums">
                      ({paper.year})
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground truncate">
                  {paper.authors.length > 0 ? paper.authors.join(", ") : "Unknown author"}
                  {paper.venue ? ` · ${paper.venue}` : ""}
                </p>
              </div>
            </div>

            {/* Middle: Tags preview (compact) */}
            <div className="hidden lg:flex items-center gap-1 shrink-0 max-w-[200px] overflow-hidden">
              {paper.tags &&
                paper.tags.slice(0, 2).map((t) => {
                  const color = getSemanticTagColor(t);
                  return (
                    <span
                      key={t}
                      className={`text-[11px] px-1.5 py-0.5 rounded-md border truncate ${color.badgeClass}`}
                    >
                      {t}
                    </span>
                  );
                })}
              {paper.tags && paper.tags.length > 2 && (
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  +{paper.tags.length - 2}
                </span>
              )}
            </div>

            {/* Right: Quick Actions */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onOpenPdf(paper)}
                className="px-2 py-1 rounded-md bg-primary/10 text-primary hover:bg-primary/15 text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer"
                title="Read in PDF reader"
              >
                <BookOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span className="hidden sm:inline">Open</span>
              </button>

              {paper.doi && (
                <a
                  href={`https://doi.org/${paper.doi}`}
                  target="_blank"
                  rel="noreferrer"
                  className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                  title={`Open DOI: ${paper.doi}`}
                >
                  <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
                </a>
              )}

              <button
                type="button"
                onClick={() => onEditPaper(paper)}
                className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                title="Edit metadata"
              >
                <Edit2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>

              <button
                type="button"
                onClick={() => onDeletePaper(paper.id)}
                className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive-muted transition-colors cursor-pointer"
                title="Remove paper"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};
