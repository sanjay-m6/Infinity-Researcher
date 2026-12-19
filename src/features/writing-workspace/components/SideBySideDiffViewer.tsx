import React, { useState, useMemo } from "react";
import { Columns, GitCompare, ListFilter, Check, X, Copy, Wand2 } from "lucide-react";
import { computeWordDiff, computeTextStatistics } from "../writingEngine";
import { Button } from "../../../components/ui/Button";

interface SideBySideDiffViewerProps {
  originalText: string;
  revisedText: string;
  onOriginalChange: (val: string) => void;
  onRevisedChange: (val: string) => void;
  onAcceptParagraph?: (index: number) => void;
  onRejectParagraph?: (index: number) => void;
  isProcessing: boolean;
  onCopyRevised: () => void;
  hasCopied: boolean;
}

export type DiffViewMode = "split" | "diff" | "paragraph";

export const SideBySideDiffViewer: React.FC<SideBySideDiffViewerProps> = ({
  originalText,
  revisedText,
  onOriginalChange,
  onRevisedChange,
  isProcessing,
  onCopyRevised,
  hasCopied,
}) => {
  const [viewMode, setViewMode] = useState<DiffViewMode>("split");

  const origStats = useMemo(() => computeTextStatistics(originalText), [originalText]);
  const revStats = useMemo(() => computeTextStatistics(revisedText), [revisedText]);

  // Word-level diff segments
  const diffSegments = useMemo(() => {
    if (!originalText || !revisedText) return [];
    return computeWordDiff(originalText, revisedText);
  }, [originalText, revisedText]);

  // Paragraph-by-paragraph breakdown
  const paragraphPairs = useMemo(() => {
    const origParas = originalText.split(/\n\s*\n/).filter((p) => p.trim().length > 0);
    const revParas = revisedText.split(/\n\s*\n/).filter((p) => p.trim().length > 0);
    const maxLen = Math.max(origParas.length, revParas.length);

    const pairs = [];
    for (let i = 0; i < maxLen; i++) {
      pairs.push({
        index: i,
        orig: origParas[i] || "",
        rev: revParas[i] || "",
      });
    }
    return pairs;
  }, [originalText, revisedText]);

  return (
    <div className="flex flex-col space-y-3">
      {/* View Mode Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-muted/80 p-2 rounded-xl border border-border text-xs">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setViewMode("split")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
              viewMode === "split"
                ? "bg-muted text-primary shadow-2xs font-bold"
                : "text-foreground hover:text-foreground"
            }`}
          >
            <Columns className="w-3.5 h-3.5" />
            <span>Side-by-Side</span>
          </button>

          <button
            type="button"
            onClick={() => setViewMode("diff")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
              viewMode === "diff"
                ? "bg-muted text-primary shadow-2xs font-bold"
                : "text-foreground hover:text-foreground"
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" />
            <span>Visual Diff</span>
          </button>

          <button
            type="button"
            onClick={() => setViewMode("paragraph")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
              viewMode === "paragraph"
                ? "bg-muted text-primary shadow-2xs font-bold"
                : "text-foreground hover:text-foreground"
            }`}
          >
            <ListFilter className="w-3.5 h-3.5" />
            <span>Paragraph Review</span>
          </button>
        </div>

        <div className="flex items-center gap-3 text-muted-foreground">
          <span>
            Original:{" "}
            <strong className="text-foreground">
              {origStats.wordCount}
            </strong>{" "}
            words
          </span>
          <span>·</span>
          <span>
            Revised:{" "}
            <strong className="text-foreground">
              {revStats.wordCount}
            </strong>{" "}
            words
            {revStats.wordCount > 0 && (
              <span
                className={`ml-1 text-[11px] font-semibold ${
                  revStats.wordCount >= origStats.wordCount
                    ? "text-success"
                    : "text-warning"
                }`}
              >
                ({revStats.wordCount >= origStats.wordCount ? "+" : ""}
                {revStats.wordCount - origStats.wordCount})
              </span>
            )}
          </span>
        </div>
      </div>

      {/* VIEW 1: SIDE-BY-SIDE SPLIT EDITORS */}
      {viewMode === "split" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Left: Original Editor */}
          <div className="flex flex-col bg-card rounded-2xl border border-border shadow-xs overflow-hidden">
            <div className="px-4 py-2.5 bg-background border-b border-border flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-surface-muted" />
                <span className="font-bold text-foreground">
                  Original Source Manuscript
                </span>
                <span className="text-muted-foreground font-medium">· Protected</span>
              </div>
              <span className="text-muted-foreground font-mono">
                {origStats.wordCount} words · {origStats.charCount} chars
              </span>
            </div>

            <textarea
              value={originalText}
              onChange={(e) => onOriginalChange(e.target.value)}
              placeholder="Paste or type your draft manuscript, abstract, or methodology here..."
              rows={14}
              className="w-full flex-1 p-4 bg-transparent text-foreground placeholder:text-muted-foreground text-sm leading-relaxed font-sans resize-y focus:outline-hidden"
            />
          </div>

          {/* Right: Revised Editor */}
          <div className="flex flex-col bg-card rounded-2xl border border-border shadow-xs overflow-hidden">
            <div className="px-4 py-2.5 bg-primary/10 border-b border-border flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <Wand2 className="w-3.5 h-3.5 text-primary" />
                <span className="font-bold text-foreground">
                  Revised Scholarly Prose
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-muted-foreground font-mono">
                  {revStats.wordCount} words · {revStats.charCount} chars
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={onCopyRevised}
                  disabled={!revisedText}
                  className="h-7 text-xs"
                >
                  {hasCopied ? (
                    <Check className="w-3 h-3 text-success mr-1" />
                  ) : (
                    <Copy className="w-3 h-3 mr-1" />
                  )}
                  <span>{hasCopied ? "Copied" : "Copy"}</span>
                </Button>
              </div>
            </div>

            <div className="relative flex-1">
              <textarea
                value={revisedText}
                onChange={(e) => onRevisedChange(e.target.value)}
                placeholder="Click 'Run Rewriter' to generate the academic revision. The revised text will appear here."
                rows={14}
                disabled={isProcessing}
                className="w-full h-full p-4 bg-transparent text-foreground placeholder:text-muted-foreground text-sm leading-relaxed font-sans resize-y focus:outline-hidden"
              />

              {isProcessing && (
                <div className="absolute inset-0 bg-card backdrop-blur-xs flex items-center justify-center">
                  <div className="flex items-center gap-3 px-4 py-2 rounded-xl bg-surface-muted shadow-md border border-border">
                    <span className="animate-spin w-4 h-4 border-2 border-primary/40 border-t-transparent rounded-full" />
                    <span className="text-xs font-semibold text-foreground">
                      Transforming scholarly text...
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: VISUAL WORD DIFF */}
      {viewMode === "diff" && (
        <div className="bg-card rounded-2xl border border-border p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between text-xs pb-3 border-b border-border-subtle">
            <span className="font-bold text-foreground">
              Token & Phrase Level Differences
            </span>
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1.5 text-destructive">
                <span className="w-2.5 h-2.5 rounded-xs bg-destructive-muted border border-destructive/25" />
                <span>Removed / Replaced</span>
              </span>
              <span className="flex items-center gap-1.5 text-success">
                <span className="w-2.5 h-2.5 rounded-xs bg-success-muted border border-success/25" />
                <span>Added / Refined</span>
              </span>
            </div>
          </div>

          {!originalText || !revisedText ? (
            <p className="text-xs text-muted-foreground italic py-6 text-center">
              Provide original text and generate a revision to view word-level diff
              highlights.
            </p>
          ) : (
            <div className="text-sm leading-relaxed font-sans p-4 rounded-xl bg-background/50 border border-border whitespace-pre-wrap select-text">
              {diffSegments.map((segment, idx) => {
                if (segment.type === "added") {
                  return (
                    <mark
                      key={idx}
                      className="bg-success-muted text-success px-1 py-0.5 rounded-xs underline decoration-success/50 font-medium"
                    >
                      {segment.value}
                    </mark>
                  );
                }
                if (segment.type === "removed") {
                  return (
                    <del
                      key={idx}
                      className="bg-destructive-muted text-destructive px-1 py-0.5 rounded-xs line-through opacity-75 mr-0.5"
                    >
                      {segment.value}
                    </del>
                  );
                }
                return <span key={idx}>{segment.value}</span>;
              })}
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: PARAGRAPH-BY-PARAGRAPH REVIEW */}
      {viewMode === "paragraph" && (
        <div className="bg-card rounded-2xl border border-border p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between text-xs pb-3 border-b border-border-subtle">
            <span className="font-bold text-foreground">
              Section & Paragraph Granular Review
            </span>
            <span className="text-muted-foreground">
              {paragraphPairs.length} paragraph block(s) detected
            </span>
          </div>

          <div className="space-y-4">
            {paragraphPairs.map((pair) => (
              <div
                key={pair.index}
                className="p-4 rounded-xl border border-border bg-background/40 space-y-3"
              >
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-mono font-semibold">
                    Paragraph {pair.index + 1}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        // Accept this revised paragraph: replace original paragraph with revised
                        const origParas = originalText
                          .split(/\n\s*\n/)
                          .filter((p) => p.trim().length > 0);
                        origParas[pair.index] = pair.rev;
                        onOriginalChange(origParas.join("\n\n"));
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-success-muted hover:bg-success-muted text-success text-[11px] font-semibold border border-success/25 cursor-pointer transition-colors"
                    >
                      <Check className="w-3 h-3" />
                      <span>Accept Revision</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        // Reject this revised paragraph: keep original
                        const revParas = revisedText
                          .split(/\n\s*\n/)
                          .filter((p) => p.trim().length > 0);
                        revParas[pair.index] = pair.orig;
                        onRevisedChange(revParas.join("\n\n"));
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-destructive-muted hover:bg-destructive-muted text-destructive text-[11px] font-semibold border border-destructive/25 cursor-pointer transition-colors"
                    >
                      <X className="w-3 h-3" />
                      <span>Keep Original</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs leading-relaxed">
                  <div className="p-3 rounded-lg bg-card border border-border">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground block mb-1">
                      Original
                    </span>
                    <p className="text-foreground">
                      {pair.orig || "—"}
                    </p>
                  </div>

                  <div className="p-3 rounded-lg bg-primary/10 border border-primary/25">
                    <span className="text-[10px] uppercase font-bold text-primary block mb-1">
                      Revised
                    </span>
                    <p className="text-foreground font-medium">
                      {pair.rev || "—"}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
