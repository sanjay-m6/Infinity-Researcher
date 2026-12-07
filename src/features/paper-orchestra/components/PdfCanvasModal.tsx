import React, { useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { ChevronLeft, ChevronRight, Download, Loader2 } from "lucide-react";
import { Modal } from "../../../components/ui/Modal";
import { Button } from "../../../components/ui/Button";
import { readPipelineBinaryFile } from "../../../lib/desktop-api/paperOrchestra";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

interface PdfCanvasModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  outputDir: string;
  pdfPath: string;
  onDownload?: () => void;
}

export const PdfCanvasModal: React.FC<PdfCanvasModalProps> = ({
  isOpen,
  onClose,
  title,
  outputDir,
  pdfPath,
  onDownload,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !outputDir || !pdfPath) return;
    let cancelled = false;

    const loadDoc = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const b64 = await readPipelineBinaryFile(outputDir, pdfPath);
        const raw = atob(b64);
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) {
          bytes[i] = raw.charCodeAt(i);
        }
        const loadingTask = pdfjsLib.getDocument({ data: bytes });
        const doc = await loadingTask.promise;
        if (!cancelled) {
          setPdfDoc(doc);
          setTotalPages(doc.numPages);
          setPageNum(1);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    loadDoc();
    return () => {
      cancelled = true;
    };
  }, [isOpen, outputDir, pdfPath]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let active = true;

    const renderPage = async () => {
      try {
        const page = await pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: 1.45 });
        const canvas = canvasRef.current;
        if (!canvas || !active) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    };

    renderPage();
    return () => {
      active = false;
    };
  }, [pdfDoc, pageNum]);

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      description={pdfPath}
      maxWidth="5xl"
      footer={
        <div className="flex items-center justify-between w-full">
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={pageNum <= 1 || isLoading}
              onClick={() => setPageNum((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="w-4 h-4" />
              Prev
            </Button>
            <span className="text-xs font-medium text-muted-foreground tabular-nums px-2">
              Page {totalPages > 0 ? pageNum : 0} / {totalPages}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={pageNum >= totalPages || isLoading}
              onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}
            >
              Next
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
          <div className="flex items-center gap-2">
            {onDownload && (
              <Button size="sm" variant="primary" onClick={onDownload}>
                <Download className="w-4 h-4" />
                Save PDF
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col items-center justify-center min-h-[420px] max-h-[68vh] overflow-auto bg-slate-100 dark:bg-slate-950 rounded-lg p-4 border border-border">
        {isLoading && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground py-16">
            <Loader2 className="w-4 h-4 animate-spin" />
            Rendering compiled PDF pages...
          </div>
        )}
        {error && (
          <div className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg p-3">
            {error}
          </div>
        )}
        {!isLoading && !error && (
          <canvas
            ref={canvasRef}
            className="shadow-md rounded border border-border bg-white max-w-full h-auto"
          />
        )}
      </div>
    </Modal>
  );
};
