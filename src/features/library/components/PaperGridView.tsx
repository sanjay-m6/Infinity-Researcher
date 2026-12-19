import React from "react";
import { Paper } from "../../../types/domain";
import { SourceBadge } from "../../../components/ui/SourceBadge";
import {
  BookOpen,
  CheckSquare,
  Square,
  ExternalLink,
  Edit2,
  Trash2,
  FolderPlus,
} from "lucide-react";
import { getSemanticTagColor, READING_STATUS_CONFIG, ReadingStatus } from "../types";

interface PaperGridViewProps {
  papers: Paper[];
  selectedPaperIds: string[];
  onToggleSelect: (id: string, e: React.MouseEvent) => void;
  onOpenPdf: (paper: Paper) => void;
  onEditPaper: (paper: Paper) => void;
  onDeletePaper: (id: string) => void;
  onAddToCollection: (paper: Paper) => void;
  onUpdateReadingStatus: (id: string, status: ReadingStatus) => void;
}

export const PaperGridView: React.FC<PaperGridViewProps> = ({
  papers,
  selectedPaperIds,
  onToggleSelect,
  onOpenPdf,
  onEditPaper,
  onDeletePaper,
  onAddToCollection,
  onUpdateReadingStatus,
}) => {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {papers.map((paper) => {
        const isSelected = selectedPaperIds.includes(paper.id);
        const status = (paper.readingStatus || "unread") as ReadingStatus;
        const statusConfig =
          READING_STATUS_CONFIG[status] || READING_STATUS_CONFIG.unread;
        const readingProgress = paper.readingProgress ?? 0;

        return (
          <div
            key={paper.id}
            className={`group relative flex flex-col justify-between rounded-xl border p-4 transition-colors bg-card ${
              isSelected
                ? "border-primary ring-1 ring-primary/20 bg-primary/5"
                : "border-border hover:border-foreground/25"
            }`}
          >
            {/* Header: Select Checkbox, Status & Source */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => onToggleSelect(paper.id, e)}
                    className="text-muted-foreground hover:text-primary focus:outline-hidden cursor-pointer"
                    aria-label={`Select paper ${paper.title}`}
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
                    className={`text-[11px] font-medium px-2 py-0.5 rounded-full border cursor-pointer focus:outline-hidden focus:ring-1 focus:ring-ring ${statusConfig.badgeClass}`}
                    title="Change reading status"
                  >
                    <option value="unread">Unread</option>
                    <option value="in_progress">In Progress</option>
                    <option value="read">Read</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>

                <div className="flex items-center gap-1">
                  <SourceBadge sourceName={paper.sourceName || "Library"} size="sm" />
                </div>
              </div>

              {/* Title */}
              <h3
                className="text-sm font-semibold text-foreground line-clamp-2 leading-snug cursor-pointer group-hover:text-primary transition-colors mb-1"
                onClick={() => onOpenPdf(paper)}
                title={paper.title}
              >
                {paper.title}
              </h3>

              {/* Authors & Metadata */}
              <p className="text-xs text-muted-foreground line-clamp-1 mb-2 font-normal">
                {paper.authors.length > 0 ? paper.authors.join(", ") : "Unknown author"}
              </p>

              <div className="flex items-center flex-wrap gap-2 text-[11px] text-muted-foreground mb-3">
                <span className="font-medium text-foreground/85 tabular-nums">
                  {paper.year || "Year unknown"}
                </span>
                {paper.venue && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate max-w-[160px]" title={paper.venue}>
                      {paper.venue}
                    </span>
                  </>
                )}
                {paper.citationCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{paper.citationCount.toLocaleString()} cit.</span>
                  </>
                )}
              </div>

              {/* Abstract snippet */}
              <p className="text-xs text-muted-foreground line-clamp-3 mb-3 leading-relaxed">
                {paper.abstract}
              </p>

              {/* Tags */}
              {paper.tags && paper.tags.length > 0 && (
                <div className="flex flex-wrap gap-1 mb-3">
                  {paper.tags.slice(0, 4).map((tag) => {
                    const color = getSemanticTagColor(tag);
                    return (
                      <span
                        key={tag}
                        className={`text-[11px] font-medium px-2 py-0.5 rounded-md border flex items-center gap-1 ${color.badgeClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${color.dotClass}`} />
                        {tag}
                      </span>
                    );
                  })}
                  {paper.tags.length > 4 && (
                    <span className="text-[11px] text-muted-foreground self-center tabular-nums">
                      +{paper.tags.length - 4}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Reading progress & Footer Actions */}
            <div>
              {readingProgress > 0 && (
                <div className="w-full bg-muted rounded-full h-1.5 mb-3 overflow-hidden">
                  <div
                    className="bg-primary h-1.5 rounded-full transition-[width] duration-300"
                    style={{ width: `${Math.min(100, readingProgress)}%` }}
                  />
                </div>
              )}

              <div className="pt-3 border-t border-border-subtle flex items-center justify-between text-xs">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenPdf(paper)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-primary/10 text-primary hover:bg-primary/15 font-medium transition-colors text-xs cursor-pointer"
                    title="Open in PDF reader"
                  >
                    <BookOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>Read</span>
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
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onAddToCollection(paper)}
                    className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
                    title="Add to collection"
                  >
                    <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>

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
                    title="Remove from library"
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};
