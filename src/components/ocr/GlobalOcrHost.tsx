import React, { useEffect } from "react";
import * as pdfjsLib from "pdfjs-dist";
import { useApp } from "../../context/AppContext";
import {
  getErrorMessage,
  ocrReadRenderSourceBytes,
  ocrSubmitRenderedPages,
  type OcrProgressEvent,
  type OcrRenderedPageInput,
  type OcrRenderRequestEvent,
  type OcrTextLine,
} from "../../lib/desktop-api";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

/**
 * Headless global host mounted once in AppShell.
 *
 * 1. Bridges backend `ocr:render-pages-request` events to offscreen `pdfjs-dist`
 *    canvases so scanned PDFs work across all platforms with zero external DLLs.
 * 2. Streams real-time `ocr:job_*` telemetry into AppContext and notifies open views.
 */
export const GlobalOcrHost: React.FC = () => {
  const { isTauri, updateOcrJobProgress, refreshDatabase, showToast } = useApp();

  useEffect(() => {
    if (!isTauri) return;

    let mounted = true;
    const unlisteners: Array<() => void> = [];

    const renderRequestedPages = async (req: OcrRenderRequestEvent) => {
      try {
        const buffer = await ocrReadRenderSourceBytes(req.request_id);
        const bytes = new Uint8Array(buffer);
        const loadingTask = pdfjsLib.getDocument({ data: bytes });
        const doc = await loadingTask.promise;

        const scale = Math.min(Math.max((req.dpi || 200) / 72, 1.5), 4.0);
        const rendered: OcrRenderedPageInput[] = [];

        try {
          for (const pageNum of req.page_numbers) {
            if (pageNum < 1 || pageNum > doc.numPages) continue;
            const page = await doc.getPage(pageNum);
            const viewport = page.getViewport({ scale });

            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(viewport.width));
            canvas.height = Math.max(1, Math.round(viewport.height));
            const ctx = canvas.getContext("2d");
            if (!ctx) continue;

            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);

            await page.render({ canvasContext: ctx, canvas, viewport }).promise;
            const dataUrl = canvas.toDataURL("image/png");

            const lines: OcrTextLine[] = [];
            try {
              if (typeof page.getTextContent === "function") {
                const tc = await page.getTextContent();
                for (const rawItem of tc.items || []) {
                  const item = rawItem as {
                    str?: string;
                    transform?: number[];
                    width?: number;
                    height?: number;
                  };
                  const rawStr = item.str?.trim();
                  if (!rawStr) continue;

                  const tx = pdfjsLib.Util.transform(
                    viewport.transform,
                    item.transform || [1, 0, 0, 1, 0, 0]
                  );
                  const pxH = Math.max(8, (item.height || 10) * scale);
                  const pxW = Math.max(4, (item.width || rawStr.length * 4.5) * scale);
                  const nLeft = Math.max(0, Math.min(1, tx[4] / canvas.width));
                  const nBottom = Math.max(0, Math.min(1, tx[5] / canvas.height));
                  const nTop = Math.max(0, nBottom - pxH / canvas.height);
                  const nW = Math.max(0.002, Math.min(1 - nLeft, pxW / canvas.width));
                  const nH = Math.max(0.004, Math.min(1 - nTop, pxH / canvas.height));

                  const prev = lines[lines.length - 1];
                  if (
                    prev &&
                    Math.abs(prev.bbox.top - nTop) <= 0.011 &&
                    nLeft - (prev.bbox.left + prev.bbox.width) <= 0.04 &&
                    nLeft >= prev.bbox.left - 0.02
                  ) {
                    const rightEdge = Math.max(
                      prev.bbox.left + prev.bbox.width,
                      nLeft + nW
                    );
                    prev.text = `${prev.text} ${rawStr}`;
                    prev.bbox.left = Math.min(prev.bbox.left, nLeft);
                    prev.bbox.top = Math.min(prev.bbox.top, nTop);
                    prev.bbox.width = Math.min(1 - prev.bbox.left, rightEdge - prev.bbox.left);
                    prev.bbox.height = Math.max(prev.bbox.height, nH);
                  } else {
                    lines.push({
                      text: rawStr,
                      bbox: { left: nLeft, top: nTop, width: nW, height: nH },
                      confidence: 1,
                    });
                  }
                }
              }
            } catch {
              // Ignore layout extraction errors on pages without getTextContent
            }

            rendered.push({
              page_number: pageNum,
              image_base64: dataUrl,
              width: canvas.width,
              height: canvas.height,
              lines,
            });
            canvas.width = 0;
            canvas.height = 0;
          }
        } finally {
          doc.cleanup();
          await loadingTask.destroy();
        }

        await ocrSubmitRenderedPages(req.request_id, rendered, null);
      } catch (err: unknown) {
        const msg = getErrorMessage(err, "Failed rendering PDF pages for OCR");
        await ocrSubmitRenderedPages(req.request_id, [], msg).catch(() => {});
      }
    };

    void import("@tauri-apps/api/event")
      .then(async ({ listen }) => {
        if (!mounted) return;

        const uReq = await listen<OcrRenderRequestEvent>(
          "ocr:render-pages-request",
          (evt) => {
            if (!mounted) return;
            void renderRequestedPages(evt.payload);
          }
        );

        const handleProgress = (evt: { payload: OcrProgressEvent }) => {
          if (!mounted) return;
          updateOcrJobProgress(evt.payload);
          if (evt.payload.status === "completed" || evt.payload.status === "completed_with_warnings") {
            void refreshDatabase();
            window.dispatchEvent(
              new CustomEvent("ocr-job-completed", { detail: evt.payload })
            );
            if (evt.payload.paper_id) {
              window.dispatchEvent(
                new CustomEvent("paper-indexed", {
                  detail: {
                    paperId: evt.payload.paper_id,
                    chunkCount: evt.payload.completed_pages,
                    pageCount: evt.payload.total_pages,
                  },
                })
              );
            }
          } else if (evt.payload.status === "failed" && evt.payload.message) {
            showToast(`OCR failed for ${evt.payload.file_name}: ${evt.payload.message}`, "warning");
          }
        };

        const uStart = await listen<OcrProgressEvent>("ocr:job_started", handleProgress);
        const uProg = await listen<OcrProgressEvent>("ocr:job_progress", handleProgress);
        const uDone = await listen<OcrProgressEvent>("ocr:job_completed", handleProgress);
        const uFail = await listen<OcrProgressEvent>("ocr:job_failed", handleProgress);
        const uCancel = await listen<OcrProgressEvent>("ocr:job_cancelled", handleProgress);

        if (mounted) {
          unlisteners.push(uReq, uStart, uProg, uDone, uFail, uCancel);
        } else {
          uReq();
          uStart();
          uProg();
          uDone();
          uFail();
          uCancel();
        }
      })
      .catch(() => {
        // Non-Tauri browser preview
      });

    return () => {
      mounted = false;
      for (const fn of unlisteners) {
        fn();
      }
    };
  }, [isTauri, updateOcrJobProgress, refreshDatabase, showToast]);

  return null;
};
