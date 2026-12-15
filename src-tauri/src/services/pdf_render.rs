//! Cross-platform PDF text extraction (`lopdf`), 2×2 PNG grid stitching (`pdfium-render`
//! with automatic `pdftoppm` CLI fallback), and individual JPEG page rendering for OpenAI vision.

use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use image::imageops::{overlay, resize, FilterType};
use image::{ImageFormat, Rgb, RgbImage};
use lopdf::Document;
use pdfium_render::prelude::*;
use thiserror::Error;
use tokio::process::Command;
use tokio_util::sync::CancellationToken;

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
}
