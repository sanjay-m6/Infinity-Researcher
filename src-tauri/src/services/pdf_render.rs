//! Cross-platform PDF text extraction (`lopdf`), 2×2 PNG grid stitching (`pdfium-render`
//! with automatic `pdftoppm` CLI fallback), and individual JPEG page rendering for OpenAI vision.

use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use image::imageops::{crop_imm, overlay, resize, FilterType};
use image::{ImageFormat, Rgb, RgbImage};
use lopdf::Document;
use pdfium_render::prelude::*;
use thiserror::Error;
use tokio::process::Command;
use tokio_util::sync::CancellationToken;

use crate::domain::ocr::OcrTextLine;

/// Errors raised while inspecting or rasterizing PDF documents.
#[derive(Debug, Error)]
pub enum PdfRenderError {
    #[error("PDF file does not exist: {0}")]
    MissingFile(PathBuf),
    #[error("PDF operation cancelled")]
    Cancelled,
    #[error("Failed to extract text from PDF: {0}")]
    ExtractFailed(String),
    #[error("Neither Pdfium library nor pdftoppm CLI is available on this host")]
    NoRendererAvailable,
    #[error("Failed to rasterize PDF pages: {0}")]
    RasterizeFailed(String),
    #[error("I/O error during PDF processing: {0}")]
    Io(#[from] std::io::Error),
    #[error("Image encoding error: {0}")]
    Image(#[from] image::ImageError),
}

/// Extracts raw text across all pages of a PDF (`load_paper`).
pub fn load_paper(pdf_path: &Path) -> Result<String, PdfRenderError> {
    if !pdf_path.exists() {
        return Err(PdfRenderError::MissingFile(pdf_path.to_path_buf()));
    }

    let doc = Document::load(pdf_path).map_err(|e| PdfRenderError::ExtractFailed(e.to_string()))?;
    let pages = doc.get_pages();
    let mut page_numbers: Vec<u32> = pages.keys().copied().collect();
    page_numbers.sort_unstable();

    let mut sections = Vec::with_capacity(page_numbers.len());
    for page_num in page_numbers {
        let raw_text = doc.extract_text(&[page_num]).unwrap_or_default();
        let cleaned = raw_text
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        if !cleaned.is_empty() {
            sections.push(format!("--- Page {page_num} ---\n{cleaned}"));
        }
    }

    Ok(sections.join("\n\n"))
}

/// Returns `true` if `pdfium-render` can bind to a runtime Pdfium dynamic library.
#[must_use]
pub fn is_pdfium_available() -> bool {
    bind_pdfium_runtime().is_some()
}

/// Returns `true` if `pdftoppm` CLI executable is discoverable on the host PATH.
#[must_use]
pub fn is_pdftoppm_available() -> bool {
    crate::platform::find_in_system_path("pdftoppm").is_some()
}

/// Renders an explicit list of 1-based page numbers (`page_numbers`) to RGB images using
/// Pdfium first, then `pdftoppm` CLI, then `lopdf` embedded scan image extraction.
pub async fn render_specific_pages(
    pdf_path: &Path,
    page_numbers: &[u32],
    scale: f32,
    pdftoppm_override: Option<&str>,
    cancel: &CancellationToken,
) -> Result<Vec<(u32, RgbImage)>, PdfRenderError> {
    if !pdf_path.exists() {
        return Err(PdfRenderError::MissingFile(pdf_path.to_path_buf()));
    }
    if cancel.is_cancelled() {
        return Err(PdfRenderError::Cancelled);
    }
    if page_numbers.is_empty() {
        return Ok(Vec::new());
    }

    let mut targets: Vec<u32> = page_numbers.to_vec();
    targets.sort_unstable();
    targets.dedup();

    // Attempt 1: Dynamic Pdfium runtime binding
    if bind_pdfium_runtime().is_some() {
        let path_owned = pdf_path.to_path_buf();
        let targets_clone = targets.clone();
        let res = tokio::task::spawn_blocking(move || {
            let bindings = bind_pdfium_runtime().ok_or(PdfRenderError::NoRendererAvailable)?;
            let pdfium = Pdfium::new(bindings);
            let doc = pdfium
                .load_pdf_from_file(&path_owned, None)
                .map_err(|e| PdfRenderError::RasterizeFailed(format!("{e:?}")))?;

            let mut out = Vec::with_capacity(targets_clone.len());
            for page_num in targets_clone {
                let idx = usize::try_from(page_num.saturating_sub(1)).unwrap_or(0);
                if let Ok(page) = doc.pages().get(u16::try_from(idx).unwrap_or(u16::MAX)) {
                    let target_w = ((page.width().value * scale).round() as i32).max(200);
                    let config = PdfRenderConfig::new().set_target_width(target_w);
                    let bitmap = page
                        .render_with_config(&config)
                        .map_err(|e| PdfRenderError::RasterizeFailed(format!("{e:?}")))?;
                    out.push((page_num, bitmap.as_image().into_rgb8()));
                }
            }
            Ok::<Vec<(u32, RgbImage)>, PdfRenderError>(out)
        })
        .await
        .map_err(|e| PdfRenderError::RasterizeFailed(e.to_string()))?;

        if let Ok(imgs) = res {
            if !imgs.is_empty() {
                return Ok(imgs);
            }
        }
    }

    // Attempt 2: Poppler `pdftoppm` CLI fallback (renders requested pages)
    let exe_opt = pdftoppm_override
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| crate::platform::find_in_system_path("pdftoppm"));

    if let Some(exe) = exe_opt {
        let tmp_dir = tempfile::tempdir()?;
        let dpi = ((72.0 * scale).round() as i32).clamp(72, 400);
        let mut out = Vec::with_capacity(targets.len());

        for page_num in &targets {
            if cancel.is_cancelled() {
                return Err(PdfRenderError::Cancelled);
            }
            let prefix = tmp_dir.path().join(format!("p_{page_num}"));
            let mut cmd = Command::new(&exe);
            cmd.arg("-png")
                .arg("-r")
                .arg(dpi.to_string())
                .arg("-f")
                .arg(page_num.to_string())
                .arg("-l")
                .arg(page_num.to_string())
                .arg("-singlefile")
                .arg(pdf_path)
                .arg(&prefix);

            let res = crate::services::process_util::run_cancellable_command(
                cmd,
                Duration::from_secs(30),
                cancel,
            )
            .await?;
            if res.cancelled {
                return Err(PdfRenderError::Cancelled);
            }
            let img_path = tmp_dir.path().join(format!("p_{page_num}.png"));
            if res.success && img_path.exists() {
                if let Ok(img) = image::open(&img_path) {
                    out.push((*page_num, img.into_rgb8()));
                }
            }
        }
        if !out.is_empty() {
            return Ok(out);
        }
    }

    // Attempt 3: Pure-Rust `lopdf` embedded single-scan raster image extraction
    let path_owned = pdf_path.to_path_buf();
    let targets_clone = targets.clone();
    let lopdf_imgs = tokio::task::spawn_blocking(move || {
        extract_pages_embedded_images_lopdf(&path_owned, &targets_clone)
    })
    .await
    .map_err(|e| PdfRenderError::RasterizeFailed(e.to_string()))?;

    if !lopdf_imgs.is_empty() {
        return Ok(lopdf_imgs);
    }

    Err(PdfRenderError::NoRendererAvailable)
}

/// Extracts dominant embedded raster scan images (`/Subtype /Image` XObjects) from scanned PDFs
/// via pure-Rust `lopdf` + `flate2` without requiring external Poppler/Pdfium binaries.
pub fn extract_pages_embedded_images_lopdf(
    pdf_path: &Path,
    page_numbers: &[u32],
) -> Vec<(u32, RgbImage)> {
    let Ok(doc) = Document::load(pdf_path) else {
        return Vec::new();
    };
    let pages_map = doc.get_pages();
    let mut results = Vec::new();

    for &page_num in page_numbers {
        let Some(&page_id) = pages_map.get(&page_num) else {
            continue;
        };
        if let Some(img) = extract_largest_image_from_page(&doc, page_id) {
            results.push((page_num, img));
        }
    }
    results
}

fn extract_largest_image_from_page(doc: &Document, page_id: lopdf::ObjectId) -> Option<RgbImage> {
    let Ok((resources_opt, _)) = doc.get_page_resources(page_id) else {
        return None;
    };
    let resources = resources_opt?;
    let xobject_obj = resources.get(b"XObject").ok()?;
    let xobject_dict = match xobject_obj {
        lopdf::Object::Dictionary(d) => d,
        lopdf::Object::Reference(id) => doc.get_object(*id).ok()?.as_dict().ok()?,
        _ => return None,
    };

    let mut best_img: Option<RgbImage> = None;
    let mut best_pixels: u64 = 0;

    for (_, val) in xobject_dict.iter() {
        let Ok(obj_id) = val.as_reference() else {
            continue;
        };
        let Ok(stream) = doc.get_object(obj_id).and_then(|o| o.as_stream()) else {
            continue;
        };
        let subtype_ok = stream
            .dict
            .get(b"Subtype")
            .and_then(|o| o.as_name())
            .is_ok_and(|n| n == b"Image");
        if !subtype_ok {
            continue;
        }

        let width = stream
            .dict
            .get(b"Width")
            .and_then(|o| o.as_i64())
            .unwrap_or(0) as u32;
        let height = stream
            .dict
            .get(b"Height")
            .and_then(|o| o.as_i64())
            .unwrap_or(0) as u32;
        if width < 200 || height < 200 {
            continue;
        }
        let pixels = u64::from(width) * u64::from(height);
        if pixels <= best_pixels {
            continue;
        }

        if let Some(img) = decode_pdf_image_stream(doc, stream, width, height) {
            best_pixels = pixels;
            best_img = Some(img);
        }
    }

    best_img
}

fn decode_pdf_image_stream(
    doc: &Document,
    stream: &lopdf::Stream,
    width: u32,
    height: u32,
) -> Option<RgbImage> {
    let filter_name = stream.dict.get(b"Filter").ok().and_then(|f| match f {
        lopdf::Object::Name(n) => Some(n.clone()),
        lopdf::Object::Array(arr) => arr
            .last()
            .and_then(|item| item.as_name().ok().map(|s| s.to_vec())),
        _ => None,
    });

    if let Some(ref fname) = filter_name {
        if fname.as_slice() == b"DCTDecode" {
            if let Ok(dyn_img) =
                image::load_from_memory_with_format(&stream.content, ImageFormat::Jpeg)
            {
                return Some(dyn_img.into_rgb8());
            }
        }
    }

    // Try standard decompressed raw pixel buffer (FlateDecode / uncompressed)
    let raw = stream
        .decompressed_content()
        .unwrap_or_else(|_| stream.content.clone());
    let bpc = stream
        .dict
        .get(b"BitsPerComponent")
        .and_then(|o| o.as_i64())
        .unwrap_or(8);
    if bpc != 8 {
        return None;
    }

    let color_space = stream.dict.get(b"ColorSpace").ok().and_then(|cs| match cs {
        lopdf::Object::Name(n) => Some(String::from_utf8_lossy(n).to_string()),
        lopdf::Object::Reference(id) => doc
            .get_object(*id)
            .ok()
            .and_then(|o| o.as_name().ok())
            .map(|n| String::from_utf8_lossy(n).to_string()),
        _ => None,
    });

    let expected_rgb = (width as usize)
        .checked_mul(height as usize)?
        .checked_mul(3)?;
    let expected_gray = (width as usize).checked_mul(height as usize)?;

    if color_space.as_deref() == Some("DeviceGray") || raw.len() == expected_gray {
        if raw.len() >= expected_gray {
            let mut rgb = Vec::with_capacity(expected_rgb);
            for &g in &raw[..expected_gray] {
                rgb.push(g);
                rgb.push(g);
                rgb.push(g);
            }
            return RgbImage::from_raw(width, height, rgb);
        }
    } else if raw.len() >= expected_rgb {
        return RgbImage::from_raw(width, height, raw[..expected_rgb].to_vec());
    }

    None
}

/// Renders all pages of `pdf_path` at `scale` (default `2.0x`), groups them into chunks of 4,
/// pads incomplete trailing chunks with pure white tiles, and saves `grid_1.png`, `grid_2.png`, ...
pub async fn pdf_to_grid_images(
    pdf_path: &Path,
    output_dir: &Path,
    scale: f32,
    pdftoppm_override: Option<&str>,
    cancel: &CancellationToken,
) -> Result<Vec<PathBuf>, PdfRenderError> {
    if !pdf_path.exists() {
        return Err(PdfRenderError::MissingFile(pdf_path.to_path_buf()));
    }
    tokio::fs::create_dir_all(output_dir).await?;

    let page_images = render_all_pages(pdf_path, scale, pdftoppm_override, None, cancel).await?;
    stitch_pages_to_grid_files(&page_images, output_dir)
}

/// Renders up to `max_pages` (default `15`) as base64-encoded JPEG data strings for OpenAI vision calls.
pub async fn pdf_to_page_jpegs(
    pdf_path: &Path,
    max_pages: usize,
    scale: f32,
    pdftoppm_override: Option<&str>,
    cancel: &CancellationToken,
) -> Result<Vec<String>, PdfRenderError> {
    if !pdf_path.exists() {
        return Err(PdfRenderError::MissingFile(pdf_path.to_path_buf()));
    }

    let page_images =
        render_all_pages(pdf_path, scale, pdftoppm_override, Some(max_pages), cancel).await?;

    let mut out = Vec::with_capacity(page_images.len());
    for img in page_images {
        let mut buf = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(img).write_to(&mut buf, ImageFormat::Jpeg)?;
        out.push(STANDARD.encode(buf.into_inner()));
    }
    Ok(out)
}

/// Stitches page RGB images into 2×2 composite PNGs (`grid_1.png`, ...), padding incomplete
/// trailing 4-page chunks with pure white RGB tiles of matching dimensions.
pub fn stitch_pages_to_grid_files(
    pages: &[RgbImage],
    output_dir: &Path,
) -> Result<Vec<PathBuf>, PdfRenderError> {
    if pages.is_empty() {
        return Ok(Vec::new());
    }
    std::fs::create_dir_all(output_dir)?;

    let mut out_paths = Vec::new();
    for (chunk_idx, chunk) in pages.chunks(4).enumerate() {
        let tile_w = chunk
            .iter()
            .map(RgbImage::width)
            .max()
            .unwrap_or(800)
            .max(1);
        let tile_h = chunk
            .iter()
            .map(RgbImage::height)
            .max()
            .unwrap_or(1000)
            .max(1);

        let mut canvas = RgbImage::from_pixel(tile_w * 2, tile_h * 2, Rgb([255, 255, 255]));
        for slot in 0..4usize {
            let col = u32::try_from(slot % 2).unwrap_or(0);
            let row = u32::try_from(slot / 2).unwrap_or(0);
            let x_off = i64::from(col * tile_w);
            let y_off = i64::from(row * tile_h);

            if let Some(page_img) = chunk.get(slot) {
                if page_img.width() == tile_w && page_img.height() == tile_h {
                    overlay(&mut canvas, page_img, x_off, y_off);
                } else {
                    let resized = resize(page_img, tile_w, tile_h, FilterType::Triangle);
                    overlay(&mut canvas, &resized, x_off, y_off);
                }
            }
            // Empty slots remain pure white RGB([255, 255, 255]) canvas background.
        }

        let grid_path = output_dir.join(format!("grid_{}.png", chunk_idx + 1));
        canvas.save_with_format(&grid_path, ImageFormat::Png)?;
        out_paths.push(grid_path);
    }

    Ok(out_paths)
}

fn bind_pdfium_runtime() -> Option<Box<dyn PdfiumLibraryBindings>> {
    if let Ok(bindings) =
        Pdfium::bind_to_library(Pdfium::pdfium_platform_library_name_at_path("./"))
    {
        return Some(bindings);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if let Ok(bindings) =
                Pdfium::bind_to_library(Pdfium::pdfium_platform_library_name_at_path(dir))
            {
                return Some(bindings);
            }
        }
    }
    Pdfium::bind_to_system_library().ok()
}

async fn render_all_pages(
    pdf_path: &Path,
    scale: f32,
    pdftoppm_override: Option<&str>,
    max_pages: Option<usize>,
    cancel: &CancellationToken,
) -> Result<Vec<RgbImage>, PdfRenderError> {
    if cancel.is_cancelled() {
        return Err(PdfRenderError::Cancelled);
    }

    // Attempt 1: Dynamic Pdfium library binding
    if bind_pdfium_runtime().is_some() {
        let path_owned = pdf_path.to_path_buf();
        let res = tokio::task::spawn_blocking(move || {
            let bindings = bind_pdfium_runtime().ok_or(PdfRenderError::NoRendererAvailable)?;
            let pdfium = Pdfium::new(bindings);
            let doc = pdfium
                .load_pdf_from_file(&path_owned, None)
                .map_err(|e| PdfRenderError::RasterizeFailed(format!("{e:?}")))?;

            let mut imgs = Vec::new();
            let limit = max_pages.unwrap_or(usize::MAX);
            for (idx, page) in doc.pages().iter().enumerate() {
                if idx >= limit {
                    break;
                }
                let target_w = ((page.width().value * scale).round() as i32).max(100);
                let config = PdfRenderConfig::new().set_target_width(target_w);
                let bitmap = page
                    .render_with_config(&config)
                    .map_err(|e| PdfRenderError::RasterizeFailed(format!("{e:?}")))?;
                imgs.push(bitmap.as_image().into_rgb8());
            }
            Ok::<Vec<RgbImage>, PdfRenderError>(imgs)
        })
        .await
        .map_err(|e| PdfRenderError::RasterizeFailed(e.to_string()))?;

        if let Ok(imgs) = res {
            return Ok(imgs);
        }
    }

    // Attempt 2: Poppler `pdftoppm` CLI fallback
    let exe = pdftoppm_override
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| crate::platform::find_in_system_path("pdftoppm"))
        .ok_or(PdfRenderError::NoRendererAvailable)?;

    let tmp_dir = tempfile::tempdir()?;
    let prefix = tmp_dir.path().join("page");
    let dpi = ((72.0 * scale).round() as i32).max(72);

    let mut cmd = Command::new(&exe);
    cmd.arg("-png").arg("-r").arg(dpi.to_string());
    if let Some(limit) = max_pages {
        cmd.arg("-l").arg(limit.max(1).to_string());
    }
    cmd.arg(pdf_path).arg(&prefix);

    let res = crate::services::process_util::run_cancellable_command(
        cmd,
        Duration::from_secs(60),
        cancel,
    )
    .await?;
    if res.cancelled {
        return Err(PdfRenderError::Cancelled);
    }
    if res.timed_out {
        return Err(PdfRenderError::RasterizeFailed(
            "pdftoppm timed out after 60s".to_string(),
        ));
    }
    if !res.success {
        return Err(PdfRenderError::RasterizeFailed(res.stderr));
    }

    let mut png_paths: Vec<PathBuf> = std::fs::read_dir(tmp_dir.path())?
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("png"))
        })
        .collect();
    png_paths.sort();

    let mut imgs = Vec::with_capacity(png_paths.len());
    for p in png_paths {
        imgs.push(image::open(&p)?.into_rgb8());
    }
    Ok(imgs)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VisualAssetCropKind {
    Figure,
    Table,
    Equation,
}

fn determine_column_x_bounds(anchor: &OcrTextLine, all_lines: &[OcrTextLine]) -> (f32, f32) {
    let left = anchor.bbox.left.clamp(0.0, 1.0);
    let right = (anchor.bbox.left + anchor.bbox.width).clamp(0.0, 1.0);
    let width = (right - left).max(0.0);

    // Check if the page genuinely uses a 2-column layout (significant lines on both halves)
    let left_half_cnt = all_lines
        .iter()
        .filter(|l| l.bbox.left + l.bbox.width <= 0.51 && l.text.trim().len() >= 12)
        .count();
    let right_half_cnt = all_lines
        .iter()
        .filter(|l| l.bbox.left >= 0.49 && l.text.trim().len() >= 12)
        .count();
    let is_two_column = left_half_cnt >= 3 && right_half_cnt >= 3;

    if !is_two_column || (left < 0.43 && right > 0.57) || width > 0.52 {
        return (0.03, 0.97);
    }

    let center_x = (left + right) * 0.5;
    if center_x < 0.495 {
        (0.03, 0.495)
    } else {
        (0.505, 0.97)
    }
}

fn row_nonwhite_ink_ratio(img: &RgbImage, y: u32, x0: u32, x1: u32) -> f32 {
    if y >= img.height() || x1 <= x0 {
        return 0.0;
    }
    let clamped_x1 = x1.min(img.width());
    let mut ink = 0u32;
    let total = clamped_x1.saturating_sub(x0).max(1);
    for x in x0..clamped_x1 {
        let p = img.get_pixel(x, y);
        if p[0] < 240 || p[1] < 240 || p[2] < 240 {
            ink += 1;
        }
    }
    ink as f32 / total as f32
}

fn col_has_ink(img: &RgbImage, x: u32, y0: u32, y1: u32) -> bool {
    if x >= img.width() || y1 <= y0 {
        return false;
    }
    let clamped_y1 = y1.min(img.height());
    for y in y0..clamped_y1 {
        let p = img.get_pixel(x, y);
        if p[0] < 242 || p[1] < 242 || p[2] < 242 {
            return true;
        }
    }
    false
}

fn is_caption_or_heading_boundary(text: &str) -> bool {
    let t = text.trim();
    if t.is_empty() {
        return false;
    }
    let lower = t.to_ascii_lowercase();
    lower.starts_with("fig.")
        || lower.starts_with("figure ")
        || lower.starts_with("table ")
        || lower.starts_with("tab.")
        || lower.starts_with("algorithm ")
}

/// Crops an authentic visual PNG region from a rendered PDF page (`page_img`) around
/// a detected caption or equation anchor (`anchor_line`) using column geometry,
/// layout line anchors, and non-white ink density projection.
pub fn crop_pdf_asset_region_from_page_image(
    page_img: &RgbImage,
    anchor_line: &OcrTextLine,
    all_lines: &[OcrTextLine],
    kind: VisualAssetCropKind,
    out_path: &Path,
) -> Result<bool, PdfRenderError> {
    let (img_w, img_h) = page_img.dimensions();
    if img_w < 100 || img_h < 100 {
        return Ok(false);
    }

    let (col_n0, col_n1) = determine_column_x_bounds(anchor_line, all_lines);
    let mut x0 = ((col_n0 * img_w as f32).floor() as u32).min(img_w.saturating_sub(2));
    let mut x1 = ((col_n1 * img_w as f32).ceil() as u32).clamp(x0 + 2, img_w);

    // If bbox is given in pixels (> 1.01) rather than normalized [0..1], normalize gently
    let is_norm = anchor_line.bbox.left <= 1.01
        && anchor_line.bbox.top <= 1.01
        && anchor_line.bbox.width <= 1.01
        && anchor_line.bbox.height <= 1.01;
    let a_top_f = if is_norm {
        anchor_line.bbox.top.clamp(0.0, 1.0)
    } else {
        (anchor_line.bbox.top / img_h as f32).clamp(0.0, 1.0)
    };
    let a_bot_f = if is_norm {
        (anchor_line.bbox.top + anchor_line.bbox.height).clamp(0.0, 1.0)
    } else {
        ((anchor_line.bbox.top + anchor_line.bbox.height) / img_h as f32).clamp(0.0, 1.0)
    };
    let anchor_top_px = ((a_top_f * img_h as f32).round() as u32).min(img_h.saturating_sub(1));
    let anchor_bot_px = ((a_bot_f * img_h as f32).round() as u32).clamp(anchor_top_px + 1, img_h);

    let ink_thresh = 0.0025f32;
    let min_top_bound = (0.03 * img_h as f32).round() as u32;
    let max_bot_bound = (0.96 * img_h as f32).round() as u32;

    let (mut crop_y0, mut crop_y1) = match kind {
        VisualAssetCropKind::Figure => {
            // Look for earlier Figure/Table caption above anchor to form a hard ceiling
            let mut ceiling_y =
                min_top_bound.max(anchor_top_px.saturating_sub((0.56 * img_h as f32) as u32));
            for l in all_lines {
                let l_bot = ((l.bbox.top + l.bbox.height) * img_h as f32).round() as u32;
                let l_mid_x = l.bbox.left + l.bbox.width * 0.5;
                let in_col = l_mid_x >= col_n0 - 0.04 && l_mid_x <= col_n1 + 0.04;
                if in_col
                    && l_bot + 6 < anchor_top_px
                    && l_bot > ceiling_y
                    && is_caption_or_heading_boundary(&l.text)
                {
                    ceiling_y = l_bot + 10;
                }
            }

            // Walk upward from just above caption across graphic ink until a significant prose/whitespace break
            let scan_start = anchor_top_px.saturating_sub(4);
            let max_bridge_gap = ((0.038 * img_h as f32).round() as u32).max(18);
            let mut found_ink_bot: Option<u32> = None;
            let mut top_ink = scan_start;
            let mut white_streak = 0u32;

            let mut y = scan_start;
            while y > ceiling_y {
                let ink = row_nonwhite_ink_ratio(page_img, y, x0, x1);
                if ink > ink_thresh {
                    if found_ink_bot.is_none() {
                        found_ink_bot = Some(y);
                    }
                    top_ink = y;
                    white_streak = 0;
                } else {
                    white_streak += 1;
                    if found_ink_bot.is_some() && white_streak > max_bridge_gap {
                        break;
                    }
                }
                y -= 1;
            }

            // Also widen/narrow if figure graphic clearly stops below dense body-text lines
            // (2+ wide prose lines stacked near top_ink separated by >= 1.4% blank space)
            if let Some(bot) = found_ink_bot {
                if bot.saturating_sub(top_ink) >= 40 {
                    // Check if a stacked dense body paragraph starts inside the upper portion and stop right below its whitespace gap
                    let prose_gap_px = ((0.015 * img_h as f32).round() as u32).max(10);
                    let mut prose_lines: Vec<(u32, u32)> = all_lines
                        .iter()
                        .filter(|l| {
                            let l_y0 = (l.bbox.top * img_h as f32).round() as u32;
                            let l_y1 = ((l.bbox.top + l.bbox.height) * img_h as f32).round() as u32;
                            let l_mid_x = l.bbox.left + l.bbox.width * 0.5;
                            let wide_prose = l.bbox.width >= (col_n1 - col_n0) * 0.68
                                && l.text.trim().len() >= 45;
                            wide_prose
                                && l_mid_x >= col_n0 - 0.04
                                && l_mid_x <= col_n1 + 0.04
                                && l_y0 >= top_ink.saturating_sub(6)
                                && l_y1 <= bot.saturating_sub(45)
                        })
                        .map(|l| {
                            (
                                (l.bbox.top * img_h as f32).round() as u32,
                                ((l.bbox.top + l.bbox.height) * img_h as f32).round() as u32,
                            )
                        })
                        .collect();
                    prose_lines.sort_by_key(|p| p.0);

                    // Find the lowest stacked prose block near the top that has a clean vertical gap below it before graphic
                    let mut adjusted_top = top_ink;
                    for i in 0..prose_lines.len() {
                        let (_py0, py1) = prose_lines[i];
                        let next_y0 = prose_lines.get(i + 1).map(|p| p.0).unwrap_or(bot);
                        if py1 < bot.saturating_sub(45)
                            && next_y0.saturating_sub(py1) >= prose_gap_px
                        {
                            adjusted_top = adjusted_top.max(py1 + 4);
                        }
                    }
                    if bot.saturating_sub(adjusted_top) >= 36 {
                        top_ink = adjusted_top;
                    }

                    (top_ink, bot)
                } else {
                    (
                        anchor_top_px
                            .saturating_sub((0.30 * img_h as f32) as u32)
                            .max(min_top_bound),
                        scan_start,
                    )
                }
            } else {
                // Rare case: caption above figure — scan below caption instead
                let cap_end = (anchor_bot_px + ((0.06 * img_h as f32) as u32)).min(max_bot_bound);
                let mut f_top = cap_end;
                let mut f_bot = cap_end;
                let mut seen = false;
                let mut ws = 0u32;
                for yy in anchor_bot_px.saturating_sub(2)
                    ..max_bot_bound.min(anchor_bot_px + (0.42 * img_h as f32) as u32)
                {
                    if row_nonwhite_ink_ratio(page_img, yy, x0, x1) > ink_thresh {
                        if !seen {
                            f_top = yy;
                            seen = true;
                        }
                        f_bot = yy;
                        ws = 0;
                    } else if seen {
                        ws += 1;
                        if ws > max_bridge_gap {
                            break;
                        }
                    }
                }
                if seen && f_bot.saturating_sub(f_top) >= 40 {
                    (f_top, f_bot)
                } else {
                    (
                        anchor_top_px
                            .saturating_sub((0.28 * img_h as f32) as u32)
                            .max(min_top_bound),
                        anchor_top_px.saturating_sub(2),
                    )
                }
            }
        }
        VisualAssetCropKind::Table => {
            // Tables sit immediately below the Table caption anchor
            let start_y = anchor_top_px.saturating_sub(6);
            let mut floor_y = max_bot_bound.min(anchor_bot_px + (0.50 * img_h as f32) as u32);
            for l in all_lines {
                let l_top = (l.bbox.top * img_h as f32).round() as u32;
                let l_mid_x = l.bbox.left + l.bbox.width * 0.5;
                let in_col = l_mid_x >= col_n0 - 0.04 && l_mid_x <= col_n1 + 0.04;
                if in_col
                    && l_top > anchor_bot_px + 20
                    && l_top < floor_y
                    && is_caption_or_heading_boundary(&l.text)
                {
                    floor_y = l_top.saturating_sub(8);
                }
            }

            let max_tbl_gap = ((0.030 * img_h as f32).round() as u32).max(16);
            let mut tbl_bot = anchor_bot_px;
            let mut ws = 0u32;
            let mut y = anchor_bot_px;
            while y < floor_y {
                if row_nonwhite_ink_ratio(page_img, y, x0, x1) > ink_thresh {
                    tbl_bot = y;
                    ws = 0;
                } else {
                    ws += 1;
                    if y > anchor_bot_px + 24 && ws > max_tbl_gap {
                        break;
                    }
                }
                y += 1;
            }
            (start_y, tbl_bot.max(anchor_bot_px + 30).min(max_bot_bound))
        }
        VisualAssetCropKind::Equation => {
            // Merge any math fragments overlapping anchor's vertical band in the active column
            let mut eq_top_f = a_top_f;
            let mut eq_bot_f = a_bot_f;
            for l in all_lines {
                let l_mid_x = l.bbox.left + l.bbox.width * 0.5;
                if l_mid_x >= col_n0 - 0.04 && l_mid_x <= col_n1 + 0.04 {
                    let l_top = l.bbox.top;
                    let l_bot = l.bbox.top + l.bbox.height;
                    if (l_top - a_top_f).abs() <= 0.022 || (l_bot - a_bot_f).abs() <= 0.022 {
                        eq_top_f = eq_top_f.min(l_top);
                        eq_bot_f = eq_bot_f.max(l_bot);
                    }
                }
            }
            let pad_y = ((0.016 * img_h as f32).round() as u32).max(14);
            let y0 = ((eq_top_f * img_h as f32).round() as u32).saturating_sub(pad_y);
            let y1 = (((eq_bot_f * img_h as f32).round() as u32) + pad_y).min(img_h);
            (y0, y1.max(y0 + 24))
        }
    };

    if crop_y1 <= crop_y0 + 16 {
        return Ok(false);
    }

    // Tighten left, right, top, bottom strictly around ink inside [x0..x1, crop_y0..crop_y1]
    while crop_y0 < crop_y1.saturating_sub(16)
        && row_nonwhite_ink_ratio(page_img, crop_y0, x0, x1) <= ink_thresh
    {
        crop_y0 += 1;
    }
    while crop_y1 > crop_y0 + 16
        && row_nonwhite_ink_ratio(page_img, crop_y1 - 1, x0, x1) <= ink_thresh
    {
        crop_y1 -= 1;
    }
    while x0 < x1.saturating_sub(24) && !col_has_ink(page_img, x0, crop_y0, crop_y1) {
        x0 += 1;
    }
    while x1 > x0 + 24 && !col_has_ink(page_img, x1 - 1, crop_y0, crop_y1) {
        x1 -= 1;
    }

    let pad = 12u32;
    let final_x0 = x0.saturating_sub(pad);
    let final_y0 = crop_y0.saturating_sub(pad);
    let final_x1 = (x1 + pad).min(img_w);
    let final_y1 = (crop_y1 + pad).min(img_h);

    let cw = final_x1.saturating_sub(final_x0);
    let ch = final_y1.saturating_sub(final_y0);
    if cw < 32 || ch < 20 {
        return Ok(false);
    }

    if let Some(parent) = out_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let sub = crop_imm(page_img, final_x0, final_y0, cw, ch).to_image();
    sub.save_with_format(out_path, ImageFormat::Png)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stitches_five_pages_into_two_grids_with_white_padding() {
        let dir = tempfile::tempdir().expect("tempdir");
        let red = RgbImage::from_pixel(100, 120, Rgb([200, 10, 10]));
        let green = RgbImage::from_pixel(100, 120, Rgb([10, 200, 10]));
        let blue = RgbImage::from_pixel(100, 120, Rgb([10, 10, 200]));
        let yellow = RgbImage::from_pixel(100, 120, Rgb([220, 220, 10]));
        let fifth = RgbImage::from_pixel(100, 120, Rgb([30, 40, 50]));

        let grids = stitch_pages_to_grid_files(&[red, green, blue, yellow, fifth], dir.path())
            .expect("should stitch grids");
        assert_eq!(grids.len(), 2);
        assert!(grids[0].ends_with("grid_1.png"));
        assert!(grids[1].ends_with("grid_2.png"));

        let grid2 = image::open(&grids[1]).expect("open grid_2").into_rgb8();
        assert_eq!(grid2.dimensions(), (200, 240));
        // Top-left holds page 5
        assert_eq!(*grid2.get_pixel(10, 10), Rgb([30, 40, 50]));
        // Bottom-right must be padded pure white
        assert_eq!(*grid2.get_pixel(150, 180), Rgb([255, 255, 255]));
    }

    #[test]
    fn crops_two_column_figure_and_equation_regions_accurately() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut page = RgbImage::from_pixel(800, 1000, Rgb([255, 255, 255]));
        // Paint a dark diagram box in left column (x=60..360, y=140..310)
        for y in 140..310 {
            for x in 60..360 {
                page.put_pixel(x, y, Rgb([30, 80, 180]));
            }
        }
        // Paint a math equation in right column (x=440..740, y=490..520)
        for y in 490..520 {
            for x in 440..740 {
                page.put_pixel(x, y, Rgb([20, 20, 20]));
            }
        }

        let lines = vec![
            OcrTextLine {
                text: "Fig. 1. Architecture of our contrastive learning framework.".to_string(),
                bbox: crate::domain::ocr::OcrBoundingBox {
                    left: 0.06,
                    top: 0.34,
                    width: 0.38,
                    height: 0.02,
                },
                confidence: Some(0.95),
            },
            OcrTextLine {
                text: "Right column narrative paragraph line one for column layout check."
                    .to_string(),
                bbox: crate::domain::ocr::OcrBoundingBox {
                    left: 0.52,
                    top: 0.15,
                    width: 0.42,
                    height: 0.015,
                },
                confidence: Some(0.95),
            },
            OcrTextLine {
                text: "Right column narrative paragraph line two for column layout check."
                    .to_string(),
                bbox: crate::domain::ocr::OcrBoundingBox {
                    left: 0.52,
                    top: 0.18,
                    width: 0.42,
                    height: 0.015,
                },
                confidence: Some(0.95),
            },
            OcrTextLine {
                text: "Right column narrative paragraph line three for column layout check."
                    .to_string(),
                bbox: crate::domain::ocr::OcrBoundingBox {
                    left: 0.52,
                    top: 0.21,
                    width: 0.42,
                    height: 0.015,
                },
                confidence: Some(0.95),
            },
            OcrTextLine {
                text: "L = sum_i exp(z_i) (1)".to_string(),
                bbox: crate::domain::ocr::OcrBoundingBox {
                    left: 0.54,
                    top: 0.495,
                    width: 0.38,
                    height: 0.02,
                },
                confidence: Some(0.95),
            },
        ];

        let fig_path = dir.path().join("fig1.png");
        let ok_fig = crop_pdf_asset_region_from_page_image(
            &page,
            &lines[0],
            &lines,
            VisualAssetCropKind::Figure,
            &fig_path,
        )
        .expect("crop fig");
        assert!(ok_fig);
        let fig_img = image::open(&fig_path)
            .expect("open cropped fig")
            .into_rgb8();
        assert!(fig_img.width() >= 280 && fig_img.width() <= 380);
        assert!(fig_img.height() >= 160 && fig_img.height() <= 210);

        let eq_path = dir.path().join("eq1.png");
        let ok_eq = crop_pdf_asset_region_from_page_image(
            &page,
            &lines[4],
            &lines,
            VisualAssetCropKind::Equation,
            &eq_path,
        )
        .expect("crop eq");
        assert!(ok_eq);
        let eq_img = image::open(&eq_path).expect("open cropped eq").into_rgb8();
        assert!(eq_img.width() >= 280 && eq_img.height() >= 28);
    }
}
