import React, { useState } from "react";
import { X, ExternalLink, Copy, Check } from "lucide-react";
import { ParsedReference, CitationStyleType, InTextCitation } from "../types";
import { formatReferenceInStyle } from "../styleFormatters";
import { openExternalSafeUrl } from "../../../lib/desktop-api";
import { Button } from "../../../components/ui/Button";

interface ReferenceInspectorDrawerProps {
  reference: ParsedReference | null;
  onClose: () => void;
  inTextCitations: InTextCitation[];
}

export const ReferenceInspectorDrawer: React.FC<ReferenceInspectorDrawerProps> = ({
  reference,
  onClose,
  inTextCitations,
}) => {
  const [selectedStyle, setSelectedStyle] = useState<CitationStyleType>("ieee");
  const [hasCopied, setHasCopied] = useState(false);

  if (!reference) return null;

  const reformatted = formatReferenceInStyle(reference, selectedStyle);

  const matchedCitations = inTextCitations.filter((c) =>
    c.matchedReferenceIds.includes(reference.id)
  );

  const handleCopy = () => {
    navigator.clipboard.writeText(reformatted);
    setHasCopied(true);
    setTimeout(() => setHasCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-background/40 backdrop-blur-xs flex justify-end motion-enter-backdrop">
      <div className="w-full max-w-lg bg-card border-l border-border h-full flex flex-col shadow-2xl motion-enter-drawer-right">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-primary/10 border border-primary/25 flex items-center justify-center font-bold text-xs text-primary">
              {reference.key}
            </div>
            <div>
              <h3 className="text-sm font-bold text-foreground">
                Reference Inspector
              </h3>
              <span className="text-[11px] text-muted-foreground font-medium">
                {reference.inTextCitationCount} citation instance(s) in body text
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-surface-muted transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs">
          {/* Raw Text Card */}
          <div className="p-3.5 rounded-xl bg-background border border-border space-y-1.5">
            <span className="text-[10px] font-bold text-muted-foreground block">
              Manuscript Raw Entry
            </span>
            <p className="text-foreground font-sans leading-relaxed">
              {reference.rawText}
            </p>
          </div>

          {/* Parsed Metadata Breakdown */}
          <div className="p-3.5 rounded-xl border border-border bg-card space-y-2.5">
            <span className="text-[10px] font-bold text-muted-foreground block">
              Bibliographic Fields
            </span>

            <div className="grid grid-cols-2 gap-2.5 text-[11px]">
              <div>
                <span className="text-muted-foreground block">Title</span>
                <span className="font-semibold text-foreground">
                  {reference.title || (
                    <span className="text-warning italic">Missing Title</span>
                  )}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">Publication Year</span>
                <span className="font-semibold text-foreground">
                  {reference.year || (
                    <span className="text-destructive italic">Missing Year</span>
                  )}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">Venue / Journal</span>
                <span className="font-semibold text-foreground">
                  {reference.venue || (
                    <span className="text-warning italic">Missing Venue</span>
                  )}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block">Authors</span>
                <span className="font-semibold text-foreground">
                  {reference.authors.length > 0 ? (
                    reference.authors.join(", ")
                  ) : (
                    <span className="text-destructive italic">Missing Authors</span>
                  )}
                </span>
              </div>
            </div>
          </div>

          {/* DOI Syntax & Verification Status */}
          <div
            className={`p-3.5 rounded-xl border space-y-2 ${
              reference.doiStatus.syntaxValid && reference.doiStatus.resolved
                ? "bg-success-muted border-success/25"
                : !reference.doiStatus.syntaxValid && reference.doi
                  ? "bg-destructive-muted border-destructive/25"
                  : "bg-background border-border"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-muted-foreground">
                DOI & Registry Status
              </span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  reference.doiStatus.syntaxValid && reference.doiStatus.resolved
                    ? "bg-success-muted text-success"
                    : !reference.doiStatus.syntaxValid && reference.doi
                      ? "bg-destructive-muted text-destructive"
                      : "bg-muted text-foreground"
                }`}
              >
                {reference.doiStatus.resolutionStatusLabel}
              </span>
            </div>

            {reference.doi ? (
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] font-semibold text-primary">
                    {reference.doi}
                  </span>
                  {reference.doiStatus.canonicalDoi && (
                    <button
                      type="button"
                      onClick={() =>
                        void openExternalSafeUrl(
                          `https://doi.org/${reference.doiStatus.canonicalDoi}`
                        )
                      }
                      aria-label={`Open DOI ${reference.doiStatus.canonicalDoi}`}
                      className="text-muted-foreground hover:text-primary inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {reference.doiStatus.syntaxErrorNote && (
                  <p className="text-[11px] text-destructive font-medium">
                    {reference.doiStatus.syntaxErrorNote}
                  </p>
                )}

                {reference.doiStatus.verifiedMetadata && (
                  <div className="mt-2 pt-2 border-t border-success/25 text-[11px] text-success space-y-1">
                    <span className="font-bold block">Canonical Registry Record:</span>
                    <div>Title: {reference.doiStatus.verifiedMetadata.title}</div>
                    <div>
                      Year: {reference.doiStatus.verifiedMetadata.year} · Venue:{" "}
                      {reference.doiStatus.verifiedMetadata.venue}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground text-[11px] italic">
                No DOI attached to this reference. Adding a canonical DOI improves
                citation indexability.
              </p>
            )}
          </div>

          {/* In-Text Occurrence Sentences */}
          <div className="space-y-2">
            <span className="text-[10px] font-bold text-muted-foreground block">
              In-Text Mentions ({matchedCitations.length})
            </span>

            {matchedCitations.length === 0 ? (
              <div className="p-3 rounded-xl bg-warning-muted border border-warning/25 text-warning text-[11px]">
                This reference is never cited in the body of the manuscript.
              </div>
            ) : (
              matchedCitations.map((c) => (
                <div
                  key={c.id}
                  className="p-3 rounded-xl bg-background border border-border text-[11px] leading-relaxed"
                >
                  <span className="text-primary font-bold mr-1">
                    {c.raw}:
                  </span>
                  <span>"{c.contextSentence}"</span>
                </div>
              ))
            )}
          </div>

          {/* Modular Re-Formatter */}
          <div className="p-3.5 rounded-xl border border-border bg-card space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold text-muted-foreground">
                Reformat in Standard Styles
              </span>
              <div className="flex items-center gap-1">
                {(
                  [
                    "ieee",
                    "apa",
                    "mla",
                    "chicago",
                    "harvard",
                    "bibtex",
                  ] as CitationStyleType[]
                ).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setSelectedStyle(st)}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase cursor-pointer ${
                      selectedStyle === st
                        ? "bg-primary text-primary-foreground"
                        : "bg-surface-muted text-foreground"
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-background border border-border font-mono text-[11px] leading-relaxed break-words whitespace-pre-wrap select-text">
              {reformatted}
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={handleCopy}
              className="w-full text-xs h-8"
            >
              {hasCopied ? (
                <Check className="w-3.5 h-3.5 text-success mr-1" />
              ) : (
                <Copy className="w-3.5 h-3.5 mr-1" />
              )}
              <span>
                {hasCopied
                  ? "Copied Reformatted Citation"
                  : `Copy as ${selectedStyle.toUpperCase()}`}
              </span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
