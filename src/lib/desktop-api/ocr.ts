import { invoke } from "@tauri-apps/api/core";
import { isTauriEnvironment, normalizeCommandError } from "../tauri-bridge";

async function invokeCommand<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  if (!isTauriEnvironment()) {
    throw new Error("Desktop runtime unavailable for OCR command.");
  }
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    throw normalizeCommandError(err);
  }
}

export type OcrEngineMode = "hybrid_auto" | "offline_only" | "vision_ai";

export interface OcrSettings {
  enabled: boolean;
  auto_on_scanned: boolean;
  engine_mode: OcrEngineMode;
  language: string;
  max_pages: number;
  render_dpi: number;
  tesseract_path?: string | null;
}

export interface OcrBoundingBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface OcrTextLine {
  text: string;
  bbox: OcrBoundingBox;
  confidence?: number | null;
}

export interface OcrPageResult {
  page_number: number;
  text: string;
  word_count: number;
  char_count: number;
  confidence?: number | null;
  ocr_engine: string;
  language_tag: string;
  lines: OcrTextLine[];
  image_width?: number | null;
  image_height?: number | null;
  from_cache: boolean;
}

export interface OcrCapabilities {
  os: string;
  winrt_ocr_available: boolean;
  winrt_languages: string[];
  macos_vision_available: boolean;
  tesseract_available: boolean;
  tesseract_path?: string | null;
  tesseract_languages: string[];
  pdfium_available: boolean;
  pdftoppm_available: boolean;
  pymupdf_available: boolean;
  webview_canvas_bridge_ready: boolean;
  vision_ai_ready: boolean;
  vision_ai_provider?: string | null;
}

export interface OcrJobSummary {
  id: string;
  paper_id?: string | null;
  file_hash?: string | null;
  file_path: string;
  file_name: string;
  status: string;
  engine_mode: string;
  engine_used?: string | null;
  language_tag: string;
  total_pages: number;
  completed_pages: number;
  failed_pages: number;
  avg_confidence?: number | null;
  error_message?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface OcrDocumentResult {
  job_id: string;
  paper_id?: string | null;
  file_hash: string;
  file_path: string;
  total_pages: number;
  native_pages_count: number;
  ocr_pages_count: number;
  cached_pages_count: number;
  failed_pages_count: number;
  engine_used: string;
  avg_confidence?: number | null;
  full_text: string;
  pages: OcrPageResult[];
  rag_chunks_indexed: number;
  warnings: string[];
  cancelled: boolean;
}

export interface OcrRenderedPageInput {
  page_number: number;
  image_base64: string;
  width?: number | null;
  height?: number | null;
  lines?: OcrTextLine[];
}

export interface OcrRenderRequestEvent {
  request_id: string;
  job_id: string;
  file_path: string;
  page_numbers: number[];
  dpi: number;
}

export interface OcrProgressEvent {
  job_id: string;
  paper_id?: string | null;
  file_name: string;
  status: string;
  current_page: number;
  total_pages: number;
  completed_pages: number;
  engine_used?: string | null;
  confidence?: number | null;
  message?: string | null;
}

export interface PaperOcrCandidate {
  paper_id: string;
  title: string;
  local_pdf_path: string;
  content_hash?: string | null;
  page_count: number;
  rag_chunks_count: number;
  cached_ocr_pages: number;
}

export interface BatchOcrSummary {
  total_targeted: number;
  succeeded: number;
  skipped_already_indexed: number;
  failed: number;
  total_pages_ocrd: number;
  results: OcrDocumentResult[];
  warnings: string[];
}

export interface OcrCacheMetrics {
  cached_pages: number;
  cached_files: number;
}

export const DEFAULT_OCR_SETTINGS: OcrSettings = {
  enabled: true,
  auto_on_scanned: true,
  engine_mode: "hybrid_auto",
  language: "en-US",
  max_pages: 30,
  render_dpi: 200,
  tesseract_path: null,
};

export async function ocrGetSettings(): Promise<OcrSettings> {
  if (!isTauriEnvironment()) return DEFAULT_OCR_SETTINGS;
  return invokeCommand<OcrSettings>("ocr_get_settings");
}

export async function ocrSaveSettings(settings: OcrSettings): Promise<OcrSettings> {
  if (!isTauriEnvironment()) return settings;
  return invokeCommand<OcrSettings>("ocr_save_settings", { settings });
}

export async function ocrGetCapabilities(): Promise<OcrCapabilities> {
  if (!isTauriEnvironment()) {
    return {
      os: "browser",
      winrt_ocr_available: false,
      winrt_languages: [],
      macos_vision_available: false,
      tesseract_available: false,
      tesseract_path: null,
      tesseract_languages: [],
      pdfium_available: false,
      pdftoppm_available: false,
      pymupdf_available: false,
      webview_canvas_bridge_ready: false,
      vision_ai_ready: false,
      vision_ai_provider: null,
    };
  }
  return invokeCommand<OcrCapabilities>("ocr_get_capabilities");
}

export async function ocrRunPaper(params: {
  paperId: string;
  pageNumbers?: number[];
  engineMode?: OcrEngineMode;
  language?: string;
  forceRefresh?: boolean;
  indexRag?: boolean;
}): Promise<OcrDocumentResult> {
  return invokeCommand<OcrDocumentResult>("ocr_run_paper", {
    paperId: params.paperId,
    pageNumbers: params.pageNumbers ?? null,
    engineMode: params.engineMode ?? null,
    language: params.language ?? null,
    forceRefresh: params.forceRefresh ?? false,
    indexRag: params.indexRag ?? true,
  });
}

export async function ocrRunFile(params: {
  filePath: string;
  paperId?: string | null;
  pageNumbers?: number[];
  engineMode?: OcrEngineMode;
  language?: string;
  forceRefresh?: boolean;
  indexRag?: boolean;
}): Promise<OcrDocumentResult> {
  return invokeCommand<OcrDocumentResult>("ocr_run_file", {
    filePath: params.filePath,
    paperId: params.paperId ?? null,
    pageNumbers: params.pageNumbers ?? null,
    engineMode: params.engineMode ?? null,
    language: params.language ?? null,
    forceRefresh: params.forceRefresh ?? false,
    indexRag: params.indexRag ?? true,
  });
}

export async function ocrRunPageImages(params: {
  paperId?: string | null;
  fileHash: string;
  pages: OcrRenderedPageInput[];
  engineMode?: OcrEngineMode;
  language?: string;
  indexRag?: boolean;
}): Promise<OcrDocumentResult> {
  return invokeCommand<OcrDocumentResult>("ocr_run_page_images", {
    paperId: params.paperId ?? null,
    fileHash: params.fileHash,
    pages: params.pages,
    engineMode: params.engineMode ?? null,
    language: params.language ?? null,
    indexRag: params.indexRag ?? true,
  });
}

export async function ocrSubmitRenderedPages(
  requestId: string,
  pages: OcrRenderedPageInput[],
  error?: string | null
): Promise<void> {
  return invokeCommand<void>("ocr_submit_rendered_pages", {
    requestId,
    pages,
    error: error ?? null,
  });
}

export async function ocrReadRenderSourceBytes(requestId: string): Promise<ArrayBuffer> {
  return invokeCommand<ArrayBuffer>("ocr_read_render_source_bytes", { requestId });
}

export async function ocrGetPaperPages(
  paperId?: string | null,
  fileHash?: string | null
): Promise<OcrPageResult[]> {
  if (!isTauriEnvironment()) return [];
  return invokeCommand<OcrPageResult[]>("ocr_get_paper_pages", {
    paperId: paperId ?? null,
    fileHash: fileHash ?? null,
  });
}

export async function ocrRunLibraryBatch(
  paperIds?: string[],
  engineMode?: OcrEngineMode
): Promise<BatchOcrSummary> {
  return invokeCommand<BatchOcrSummary>("ocr_run_library_batch", {
    paperIds: paperIds ?? null,
    engineMode: engineMode ?? null,
  });
}

export async function ocrListCandidates(limit = 100): Promise<PaperOcrCandidate[]> {
  if (!isTauriEnvironment()) return [];
  return invokeCommand<PaperOcrCandidate[]>("ocr_list_candidates", { limit });
}

export async function ocrCancelJob(jobId: string): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  return invokeCommand<boolean>("ocr_cancel_job", { jobId });
}

export async function ocrListJobs(limit = 30): Promise<OcrJobSummary[]> {
  if (!isTauriEnvironment()) return [];
  return invokeCommand<OcrJobSummary[]>("ocr_list_jobs", { limit });
}

export async function ocrClearCache(paperId?: string | null): Promise<number> {
  if (!isTauriEnvironment()) return 0;
  return invokeCommand<number>("ocr_clear_cache", { paperId: paperId ?? null });
}

export async function ocrCacheMetrics(): Promise<OcrCacheMetrics> {
  if (!isTauriEnvironment()) return { cached_pages: 0, cached_files: 0 };
  return invokeCommand<OcrCacheMetrics>("ocr_cache_metrics");
}
