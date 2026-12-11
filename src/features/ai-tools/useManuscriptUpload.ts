import { useCallback, useRef, useState } from "react";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { useApp } from "../../context/AppContext";
import {
  extractManuscriptConceptsAi,
  extractManuscriptPackage,
  extractManuscriptPackageFromBytes,
  type ExtractedManuscriptPackage,
} from "../../lib/desktop-api";
import { getErrorMessage, isTauriEnvironment } from "../../lib/tauri-bridge";
import type { Paper } from "../../types/domain";
import {
  buildLibraryPaperManuscriptPackage,
  buildPlainTextManuscriptPackage,
  encodeArrayBufferToBase64,
  resolveManuscriptScopeText,
  type ManuscriptScopeKey,
} from "./manuscriptPackageUtils";

const BINARY_EXT_RE = /\.(pdf|doc|docx|rtf)$/i;
const TEXT_EXT_RE = /\.(txt|md|markdown|tex|bib)$/i;

async function readFileAsArrayBufferSafe(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") {
    return file.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () =>
      reject(reader.error || new Error(`Failed to read bytes from "${file.name}".`));
    reader.readAsArrayBuffer(file);
  });
}

async function readFileAsTextSafe(file: File): Promise<string> {
  if (typeof file.text === "function") {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () =>
      reject(reader.error || new Error(`Failed to read text from "${file.name}".`));
    reader.readAsText(file);
  });
}

export interface UploadExtractOptions {
  extractConceptsWithAi?: boolean;
  providerId?: string | null;
  modelId?: string | null;
  defaultScope?: ManuscriptScopeKey;
  onExtracted?: (
    pkg: ExtractedManuscriptPackage,
    resolvedText: string,
    scope: ManuscriptScopeKey
  ) => void;
}

export function useManuscriptUpload() {
  const {
    uploadedManuscript,
    setUploadedManuscript,
    selectedManuscriptScope,
    setSelectedManuscriptScope,
    showToast,
  } = useApp();

  const [isExtracting, setIsExtracting] = useState(false);
  const [isExtractingConcepts, setIsExtractingConcepts] = useState(false);
  const [extractionError, setExtractionError] = useState<string | null>(null);
  const lastUploadSourceRef = useRef<{
    filePath?: string;
    fileName?: string;
    base64?: string;
    opts?: UploadExtractOptions;
  } | null>(null);

  const finalizePackage = useCallback(
    (pkg: ExtractedManuscriptPackage, opts?: UploadExtractOptions) => {
      const targetScope = opts?.defaultScope || "full";
      setUploadedManuscript(pkg);
      setSelectedManuscriptScope(targetScope);
      setExtractionError(null);

      const resolved = resolveManuscriptScopeText(pkg, targetScope);
      opts?.onExtracted?.(pkg, resolved, targetScope);

      if (pkg.requires_ocr) {
        showToast(
          `Uploaded "${pkg.file_name}", but negligible text was found (OCR required).`,
          "warning"
        );
      } else {
        showToast(
          `Extracted "${pkg.file_name}" (${pkg.metrics.word_count.toLocaleString()} words, ${pkg.sections.length} sections).`,
          "success"
        );
      }
      return pkg;
    },
    [setUploadedManuscript, setSelectedManuscriptScope, showToast]
  );

  const openNativeDocumentDialog = useCallback(
    async (opts?: UploadExtractOptions): Promise<ExtractedManuscriptPackage | null> => {
      if (!isTauriEnvironment()) {
        setExtractionError(
          "Native OS dialog requires the desktop runtime. Use the file picker or drop zone."
        );
        return null;
      }

      const selected = await openFileDialog({
        multiple: false,
        title: "Upload Research Paper (PDF, DOC, DOCX, TXT, MD, TeX)",
        filters: [
          {
            name: "Academic Manuscripts",
            extensions: ["pdf", "doc", "docx", "txt", "md", "tex", "bib", "rtf"],
          },
        ],
      });

      const filePath = Array.isArray(selected) ? selected[0] : selected;
      if (!filePath || typeof filePath !== "string") {
        return null;
      }

      lastUploadSourceRef.current = { filePath, opts };
      setIsExtracting(true);
      setExtractionError(null);
      try {
        const pkg = await extractManuscriptPackage(
          filePath,
          Boolean(opts?.extractConceptsWithAi),
          opts?.providerId,
          opts?.modelId
        );
        return finalizePackage(pkg, opts);
      } catch (err: unknown) {
        const msg = getErrorMessage(err, "Document extraction failed.");
        setExtractionError(msg);
        showToast(`Document extraction failed: ${msg}`, "error");
        return null;
      } finally {
        setIsExtracting(false);
      }
    },
    [finalizePackage, showToast]
  );

  const handleFileInputOrDrop = useCallback(
    async (
      file: File,
      opts?: UploadExtractOptions
    ): Promise<ExtractedManuscriptPackage | null> => {
      setIsExtracting(true);
      setExtractionError(null);

      try {
        if (BINARY_EXT_RE.test(file.name)) {
          if (isTauriEnvironment()) {
            const buffer = await readFileAsArrayBufferSafe(file);
            const base64 = encodeArrayBufferToBase64(buffer);
            lastUploadSourceRef.current = {
              fileName: file.name,
              base64,
              filePath: (file as unknown as { path?: string }).path,
              opts,
            };
            const pkg = await extractManuscriptPackageFromBytes(
              file.name,
              base64,
              Boolean(opts?.extractConceptsWithAi),
              opts?.providerId,
              opts?.modelId
            );
            return finalizePackage(pkg, opts);
          }

          // Fallback path check for tests or non-Tauri environments if an explicit path exists
          const explicitPath = (file as unknown as { path?: string }).path;
          if (explicitPath) {
            lastUploadSourceRef.current = { filePath: explicitPath, fileName: file.name, opts };
            const pkg = await extractManuscriptPackage(
              explicitPath,
              Boolean(opts?.extractConceptsWithAi),
              opts?.providerId,
              opts?.modelId
            );
            return finalizePackage(pkg, opts);
          }

          throw new Error(
            `Extracting binary "${file.name}" requires the desktop runtime (Tauri) or Python/Rust PDF/DOCX extractor.`
          );
        }

        if (!TEXT_EXT_RE.test(file.name) && !file.type.startsWith("text/")) {
          throw new Error(
            `Unsupported file "${file.name}". Upload .pdf, .doc, .docx, .txt, .md, .tex, .bib, or .rtf.`
          );
        }

        const text = await readFileAsTextSafe(file);
        if (!text.trim()) {
          throw new Error(`Uploaded file "${file.name}" contains no readable text.`);
        }

        const pkg = buildPlainTextManuscriptPackage(file.name, text);
        if (opts?.extractConceptsWithAi && isTauriEnvironment()) {
          try {
            pkg.concepts = await extractManuscriptConceptsAi(
              pkg.full_text,
              pkg.title,
              opts.providerId,
              opts.modelId
            );
          } catch (conceptErr: unknown) {
            const cMsg = getErrorMessage(conceptErr, "AI concept synthesis error.");
            pkg.warnings.push(`AI concept synthesis skipped: ${cMsg}`);
          }
        }
        return finalizePackage(pkg, opts);
      } catch (err: unknown) {
        const msg = getErrorMessage(err, "Upload extraction failed.");
        setExtractionError(msg);
        showToast(`Upload extraction failed: ${msg}`, "error");
        return null;
      } finally {
        setIsExtracting(false);
      }
    },
    [finalizePackage, showToast]
  );

  const importFromLibraryPaper = useCallback(
    async (
      paper: Paper,
      opts?: UploadExtractOptions
    ): Promise<ExtractedManuscriptPackage | null> => {
      setIsExtracting(true);
      setExtractionError(null);
      try {
        if (isTauriEnvironment() && paper.localPdfPath) {
          lastUploadSourceRef.current = {
            filePath: paper.localPdfPath,
            fileName: paper.title,
            opts,
          };
          try {
            const pkg = await extractManuscriptPackage(
              paper.localPdfPath,
              Boolean(opts?.extractConceptsWithAi),
              opts?.providerId,
              opts?.modelId
            );
            if (!pkg.title) {
              pkg.title = paper.title;
            }
            return finalizePackage(pkg, opts);
          } catch {
            // Fall through to library paper metadata if local file moved
          }
        }

        const fallbackPkg = buildLibraryPaperManuscriptPackage(paper);
        return finalizePackage(fallbackPkg, opts);
      } finally {
        setIsExtracting(false);
      }
    },
    [finalizePackage]
  );

  const runAiConceptExtraction = useCallback(
    async (providerId?: string | null, modelId?: string | null) => {
      if (!uploadedManuscript) {
        showToast("Upload a PDF, DOC, DOCX, or manuscript file first.", "warning");
        return null;
      }
      if (uploadedManuscript.requires_ocr) {
        showToast(
          "Cannot extract AI concepts from a scanned image-only PDF requiring OCR.",
          "warning"
        );
        return null;
      }

      setIsExtractingConcepts(true);
      setExtractionError(null);
      try {
        const concepts = await extractManuscriptConceptsAi(
          uploadedManuscript.full_text,
          uploadedManuscript.title,
          providerId,
          modelId
        );
        const updated: ExtractedManuscriptPackage = {
          ...uploadedManuscript,
          concepts,
        };
        setUploadedManuscript(updated);
        showToast("Extracted research concepts & methodology from manuscript.", "success");
        return concepts;
      } catch (err: unknown) {
        const msg = getErrorMessage(err, "AI concept extraction failed.");
        setExtractionError(msg);
        showToast(`AI concept extraction failed: ${msg}`, "error");
        return null;
      } finally {
        setIsExtractingConcepts(false);
      }
    },
    [uploadedManuscript, setUploadedManuscript, showToast]
  );

  const reextractWithOcr = useCallback(
    async (opts?: UploadExtractOptions): Promise<ExtractedManuscriptPackage | null> => {
      const src = lastUploadSourceRef.current;
      const mergedOpts = opts || src?.opts;
      const candidatePath = src?.filePath;
      setIsExtracting(true);
      setExtractionError(null);
      try {
        let pkg: ExtractedManuscriptPackage | null = null;
        if (src?.base64 && src.fileName) {
          pkg = await extractManuscriptPackageFromBytes(
            src.fileName,
            src.base64,
            Boolean(mergedOpts?.extractConceptsWithAi),
            mergedOpts?.providerId,
            mergedOpts?.modelId,
            true
          );
        } else if (candidatePath) {
          pkg = await extractManuscriptPackage(
            candidatePath,
            Boolean(mergedOpts?.extractConceptsWithAi),
            mergedOpts?.providerId,
            mergedOpts?.modelId,
            true
          );
        } else {
          showToast(
            "Re-upload the scanned PDF file to run Hybrid OCR on its raw bytes.",
            "warning"
          );
          return null;
        }
        return finalizePackage(pkg, mergedOpts);
      } catch (err: unknown) {
        const msg = getErrorMessage(err, "Hybrid OCR extraction failed.");
        setExtractionError(msg);
        showToast(`Hybrid OCR extraction failed: ${msg}`, "error");
        return null;
      } finally {
        setIsExtracting(false);
      }
    },
    [finalizePackage, showToast]
  );

  const clearUploadedManuscript = useCallback(() => {
    lastUploadSourceRef.current = null;
    setUploadedManuscript(null);
    setSelectedManuscriptScope("full");
    setExtractionError(null);
  }, [setUploadedManuscript, setSelectedManuscriptScope]);

  return {
    uploadedManuscript,
    selectedManuscriptScope,
    setSelectedManuscriptScope,
    isExtracting,
    isExtractingConcepts,
    extractionError,
    openNativeDocumentDialog,
    handleFileInputOrDrop,
    importFromLibraryPaper,
    reextractWithOcr,
    runAiConceptExtraction,
    clearUploadedManuscript,
  };
}
