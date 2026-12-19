import React, { useState, useEffect } from "react";
import { useApp } from "../../context/AppContext";
import { Drawer } from "../../components/ui/Drawer";
import { Button } from "../../components/ui/Button";
import { Badge } from "../../components/ui/Badge";
import { SourceBadge } from "../../components/ui/SourceBadge";
import {
  Bookmark,
  BookmarkCheck,
  ExternalLink,
  Copy,
  FolderPlus,
  BookOpen,
  Calendar,
  Check,
  Download,
  RefreshCw,
  ScanText,
  Loader2,
} from "lucide-react";
import {
  getPaperPdfInfo,
  resolvePaperPdf,
  enqueuePdfDownload,
  ocrRunPaper,
  getErrorMessage,
} from "../../lib/desktop-api";
import { PaperPdfInfo } from "../../lib/desktop-api/types";

export const PaperDetailDrawer: React.FC = () => {
  const {
    selectedPaperId,
    setSelectedPaperId,
    setReadingPaper,
    papers,
    collections,
    toggleSavePaper,
    addPaperToCollection,
    removePaperFromCollection,
    runGlobalPaperOcr,
    showToast,
  } = useApp();

  const [isAbstractExpanded, setIsAbstractExpanded] = useState(false);
  const [copiedFormat, setCopiedFormat] = useState<string | null>(null);
  const [pdfInfo, setPdfInfo] = useState<PaperPdfInfo | null>(null);
  const [isResolving, setIsResolving] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isRunningOcr, setIsRunningOcr] = useState(false);

  useEffect(() => {
    if (!selectedPaperId) {
      setPdfInfo(null);
      return;
    }
    getPaperPdfInfo(selectedPaperId)
      .then(setPdfInfo)
      .catch(() => setPdfInfo(null));
  }, [selectedPaperId]);

  const paper = papers.find((p) => p.id === selectedPaperId);

  if (!paper) {
    return null;
  }

  const handleCopyDoi = () => {
    if (!paper.doi) return;
    navigator.clipboard.writeText(paper.doi);
    setCopiedFormat("doi");
    showToast("DOI copied to clipboard.", "info");
    setTimeout(() => setCopiedFormat(null), 2000);
  };

  const handleCopyBibtex = () => {
    const bibtex = `@article{${paper.authors[0]?.split(" ").pop()?.toLowerCase() || "paper"}${paper.year},
  title = {${paper.title}},
  author = {${paper.authors.join(" and ")}},
  year = {${paper.year}},
  journal = {${paper.venue}},
  doi = {${paper.doi || ""}}
}`;
    navigator.clipboard.writeText(bibtex);
    setCopiedFormat("bibtex");
    showToast("BibTeX citation copied.", "info");
    setTimeout(() => setCopiedFormat(null), 2000);
  };

  const isLongAbstract = paper.abstract.length > 280;

  const handleResolvePdf = async () => {
    if (!paper) return;
    setIsResolving(true);
    try {
      const res = await resolvePaperPdf(paper.id);
      showToast(`PDF Resolution: ${res.status.replace(/_/g, " ")}`, "info");
      const updated = await getPaperPdfInfo(paper.id);
      setPdfInfo(updated);
    } catch (e: unknown) {
      const msg = getErrorMessage(e, "Failed to resolve PDF candidates");
      showToast(msg, "error");
    } finally {
      setIsResolving(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!paper) return;
    const targetUrl = pdfInfo?.download_url || paper.pdfUrl;
    if (!targetUrl) {
      showToast(
        "No download URL available. Try finding open-access PDF first.",
        "warning"
      );
      return;
    }
    setIsDownloading(true);
    try {
      await enqueuePdfDownload({
        paper_id: paper.id,
        paper_title: paper.title,
        url: targetUrl,
        source_id: paper.sourceId || "manual",
      });
      showToast("PDF download started in background queue", "success");
      const updated = await getPaperPdfInfo(paper.id);
      setPdfInfo(updated);
    } catch (e: unknown) {
      const msg = getErrorMessage(e, "Failed to enqueue PDF download");
      showToast(msg, "error");
    } finally {
      setIsDownloading(false);
    }
  };

  const hasLocalPdf = Boolean(
    pdfInfo?.has_local_file || paper.documentStatus === "available"
  );

  const handleRunOcr = async () => {
    if (!paper) return;
    setIsRunningOcr(true);
    try {
      const res = runGlobalPaperOcr
        ? await runGlobalPaperOcr(paper.id)
        : await ocrRunPaper({ paperId: paper.id });
      if (res && !runGlobalPaperOcr) {
        showToast(
          `OCR extracted ${res.ocr_pages_count} page(s) (${res.rag_chunks_indexed} RAG chunks indexed).`,
          "success"
        );
      }
    } catch (e: unknown) {
      showToast(getErrorMessage(e, "Failed to run PDF OCR"), "error");
    } finally {
      setIsRunningOcr(false);
    }
  };

  return (
    <Drawer
      isOpen={Boolean(selectedPaperId)}
      onClose={() => setSelectedPaperId(null)}
      title="Research Paper Details"
      subtitle={`${paper.sourceName} • ${paper.year}`}
      width="lg"
    >
      <div className="space-y-6">
        {/* Title & Save Header */}
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-3">
            <h1 className="text-lg font-semibold text-foreground leading-snug">
              {paper.title}
            </h1>
            <Button
              variant={paper.isSaved ? "primary" : "outline"}
              size="sm"
              onClick={() => toggleSavePaper(paper.id)}
              className="shrink-0"
              title={paper.isSaved ? "Saved to Library" : "Save to Library"}
            >
              {paper.isSaved ? (
                <>
                  <BookmarkCheck className="w-4 h-4 text-primary-foreground" strokeWidth={1.5} />
                  <span>Saved</span>
                </>
              ) : (
                <>
                  <Bookmark className="w-4 h-4" strokeWidth={1.5} />
                  <span>Save</span>
                </>
              )}
            </Button>
          </div>

          {/* Authors */}
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              Authors:
            </span>
            <span>{paper.authors.join(", ")}</span>
          </div>

          {/* Metadata badges */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <SourceBadge sourceName={paper.sourceName} size="md" />

            <Badge
              variant={
                paper.accessStatus === "open_access"
                  ? "open-access"
                  : paper.accessStatus === "preprint"
                    ? "info"
                    : "restricted"
              }
              size="sm"
            >
              {paper.accessStatus === "open_access"
                ? "Open access"
                : paper.accessStatus === "preprint"
                  ? "Preprint"
                  : "Restricted access"}
            </Badge>

            <Badge variant="outline" size="sm" className="tabular-nums">
              <Calendar className="w-3 h-3" strokeWidth={1.5} />
              {paper.year}
            </Badge>

            <Badge variant="default" size="sm" className="tabular-nums">
              <BookOpen className="w-3 h-3" strokeWidth={1.5} />
              {paper.citationCount.toLocaleString()} citations
            </Badge>

            <Badge variant={hasLocalPdf ? "success" : "default"} size="sm">
              Document: {hasLocalPdf ? "Verified local PDF" : "Not downloaded"}
            </Badge>
          </div>
        </div>

        {/* Abstract */}
        <div className="space-y-2">
          <h2 className="text-xs font-semibold text-muted-foreground">
            Abstract
          </h2>
          <div className="p-4 rounded-lg bg-surface-muted border border-border text-xs sm:text-sm text-foreground leading-relaxed">
            {paper.abstract ? (
              <>
                <p>
                  {isLongAbstract && !isAbstractExpanded
                    ? `${paper.abstract.slice(0, 280)}...`
                    : paper.abstract}
                </p>
                {isLongAbstract && (
                  <button
                    type="button"
                    onClick={() => setIsAbstractExpanded(!isAbstractExpanded)}
                    className="mt-2 text-xs font-medium text-primary hover:underline cursor-pointer"
                  >
                    {isAbstractExpanded ? "Show less" : "Read full abstract"}
                  </button>
                )}
              </>
            ) : (
              <p className="text-muted-foreground">
                No abstract provided in source record.
              </p>
            )}
          </div>
        </div>

        {/* Publication & Identifiers */}
        <div className="space-y-2">
          <h2 className="text-xs font-semibold text-muted-foreground">
            Publication metadata
          </h2>
          <div className="grid grid-cols-1 gap-2 text-xs">
            <div className="flex justify-between py-2 border-b border-border-subtle">
              <span className="text-muted-foreground">Venue / journal</span>
              <span className="font-medium text-foreground text-right truncate max-w-xs">
                {paper.venue}
              </span>
            </div>
            <div className="flex justify-between items-center py-2 border-b border-border-subtle">
              <span className="text-muted-foreground">DOI</span>
              {paper.doi ? (
                <div className="flex items-center gap-2">
                  <span className="font-mono text-foreground">
                    {paper.doi}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyDoi}
                    aria-label="Copy DOI"
                    className="p-1 text-muted-foreground hover:text-primary rounded transition-colors cursor-pointer"
                  >
                    {copiedFormat === "doi" ? (
                      <Check className="w-3.5 h-3.5 text-success" strokeWidth={1.5} />
                    ) : (
                      <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                    )}
                  </button>
                </div>
              ) : (
                <span className="text-muted-foreground">N/A</span>
              )}
            </div>
            <div className="flex justify-between py-2 border-b border-border-subtle">
              <span className="text-muted-foreground">Publication date</span>
              <span className="text-foreground font-mono tabular-nums">
                {paper.publicationDate}
              </span>
            </div>
          </div>
        </div>

        {/* Collections Assignment */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-muted-foreground flex items-center gap-2">
              <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.5} />
              Collections membership
            </h2>
          </div>
          <div className="flex flex-wrap gap-2">
            {collections.map((col) => {
              const inCollection = paper.collectionIds.includes(col.id);
              return (
                <button
                  key={col.id}
                  type="button"
                  onClick={() => {
                    if (inCollection) {
                      removePaperFromCollection(paper.id, col.id);
                    } else {
                      addPaperToCollection(paper.id, col.id);
                    }
                  }}
                  className={`text-xs px-3 py-1 rounded-full border transition-colors flex items-center gap-2 cursor-pointer ${
                    inCollection
                      ? "bg-primary/10 border-primary/25 text-primary font-medium"
                      : "bg-card border-border text-muted-foreground hover:border-primary/40 hover:text-foreground"
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: col.colorHex }}
                  />
                  <span>{col.name}</span>
                  {inCollection && <Check className="w-3 h-3 text-primary shrink-0" strokeWidth={1.5} />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Actions Bar */}
        <div className="pt-4 border-t border-border flex flex-wrap items-center gap-2">
          {hasLocalPdf ? (
            <>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setReadingPaper({
                    id: paper.id,
                    title: paper.title,
                    sourceUrl: paper.landingUrl,
                  });
                }}
                className="text-xs"
              >
                <BookOpen className="w-3.5 h-3.5 mr-1" strokeWidth={1.5} />
                Read PDF (embedded)
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={isRunningOcr}
                onClick={() => void handleRunOcr()}
                className="text-xs"
                title="Run Hybrid PDF OCR on local PDF to extract text & index for AI search"
              >
                {isRunningOcr ? (
                  <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" strokeWidth={1.5} />
                ) : (
                  <ScanText className="w-3.5 h-3.5 mr-1" strokeWidth={1.5} />
                )}
                {isRunningOcr ? "Running OCR..." : "Run OCR"}
              </Button>
            </>
          ) : (
            <>
              {pdfInfo?.download_url || paper.pdfUrl ? (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isDownloading}
                  onClick={handleDownloadPdf}
                  className="text-xs"
                >
                  <Download className="w-3.5 h-3.5 mr-1" strokeWidth={1.5} />
                  {isDownloading ? "Downloading..." : "Download PDF"}
                </Button>
              ) : null}

              <Button
                variant="outline"
                size="sm"
                disabled={isResolving}
                onClick={handleResolvePdf}
                className="text-xs"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 mr-1 ${isResolving ? "animate-spin" : ""}`}
                  strokeWidth={1.5}
                />
                {isResolving ? "Resolving..." : "Find open-access PDF"}
              </Button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              if (!paper.landingUrl) return;
              void import("../../lib/desktop-api/publishGuide").then((m) =>
                m.openExternalSafeUrl(paper.landingUrl!)
              );
            }}
            className="inline-flex items-center gap-1 text-xs font-medium px-3 py-2 rounded-lg border border-border hover:bg-muted text-foreground transition-colors cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.5} />
            Open source page
          </button>

          <Button
            variant="outline"
            size="sm"
            onClick={handleCopyBibtex}
            className="text-xs"
          >
            {copiedFormat === "bibtex" ? (
              <Check className="w-3.5 h-3.5 text-success" strokeWidth={1.5} />
            ) : (
              <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
            )}
            Copy BibTeX
          </Button>
        </div>
      </div>
    </Drawer>
  );
};
