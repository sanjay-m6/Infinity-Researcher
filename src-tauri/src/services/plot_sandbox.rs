//! Isolated subprocess Python Matplotlib plotting & experiment execution sandbox.
//!
//! Each script runs inside a fresh temporary directory with `MPLBACKEND=Agg`, a strict `30s`
//! timeout (configurable for experiments), clean child-process termination on cancellation,
//! and zero shared global interpreter/pyplot state across concurrent tasks.

use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use image::{DynamicImage, ImageFormat, Rgb, RgbImage};
use thiserror::Error;
use tokio::process::Command;
use tokio_util::sync::CancellationToken;

/// Result from rendering a Python Matplotlib script inside the sandbox.
#[derive(Debug, Clone)]
pub struct PlotExecutionOutput {
    pub jpeg_bytes: Vec<u8>,
    pub jpeg_base64: String,
    pub stdout: String,
    pub stderr: String,
}

/// Result from executing a general scientific experiment script inside `UpstreamResearcher`.
#[derive(Debug, Clone)]
pub struct ExperimentExecutionOutput {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
    pub generated_images: Vec<(String, Vec<u8>)>,
}

/// Errors raised during sandboxed Python execution.
#[derive(Debug, Error)]
pub enum PlotSandboxError {
    #[error("Python plotting sandbox cancelled")]
    Cancelled,
    #[error("Python executable not found on system PATH")]
    MissingPython,
    #[error("Plot script timed out after {0}s")]
    TimedOut(u64),
    #[error("Plot script exited with failure: {stderr}")]
    ScriptFailed { stdout: String, stderr: String },
    #[error("Plot script succeeded but produced no output image file.\nSTDOUT: {stdout}\nSTDERR: {stderr}")]
    NoImageProduced { stdout: String, stderr: String },
    #[error("I/O error in plot sandbox: {0}")]
    Io(#[from] std::io::Error),
    #[error("Failed to normalize generated image to 300-DPI JPEG: {0}")]
    ImageError(#[from] image::ImageError),
}

/// Executes an LLM-generated Matplotlib script in an isolated temp directory with `MPLBACKEND=Agg`,
/// returning a 300-DPI JPEG byte buffer and base64 string.
pub async fn run_plot_script(
    raw_code: &str,
    dest_jpeg_path: Option<&Path>,
    python_override: Option<&str>,
    timeout: Duration,
    cancel: &CancellationToken,
) -> Result<PlotExecutionOutput, PlotSandboxError> {
    if cancel.is_cancelled() {
        return Err(PlotSandboxError::Cancelled);
    }

    let python = resolve_python(python_override).ok_or(PlotSandboxError::MissingPython)?;
    let tmp_dir = tempfile::tempdir()?;
    let script_path = tmp_dir.path().join("plot_script.py");

    let cleaned_code = prepare_matplotlib_script(raw_code);
    tokio::fs::write(&script_path, cleaned_code.as_bytes()).await?;

    let (success, stdout, stderr) =
        run_python_file(&python, &script_path, tmp_dir.path(), timeout, cancel).await?;

    if !success {
        return Err(PlotSandboxError::ScriptFailed { stdout, stderr });
    }

    let image_path = locate_generated_image(tmp_dir.path()).ok_or_else(|| {
        PlotSandboxError::NoImageProduced {
            stdout: stdout.clone(),
            stderr: stderr.clone(),
        }
    })?;

    let jpeg_bytes = normalize_to_jpeg_bytes(&image_path)?;
    if let Some(dest) = dest_jpeg_path {
        if let Some(parent) = dest.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::write(dest, &jpeg_bytes).await?;
    }

    let jpeg_base64 = STANDARD.encode(&jpeg_bytes);
    Ok(PlotExecutionOutput {
        jpeg_bytes,
        jpeg_base64,
        stdout,
        stderr,
    })
}

/// Executes a self-contained upstream research Python experiment inside a fresh temp directory,
/// capturing stdout, stderr, and any `.png`/`.jpg` figures produced.
pub async fn run_experiment_script(
    raw_code: &str,
    python_override: Option<&str>,
    timeout: Duration,
    cancel: &CancellationToken,
) -> Result<ExperimentExecutionOutput, PlotSandboxError> {
    if cancel.is_cancelled() {
        return Err(PlotSandboxError::Cancelled);
    }

    let python = resolve_python(python_override).ok_or(PlotSandboxError::MissingPython)?;
    let tmp_dir = tempfile::tempdir()?;
    let script_path = tmp_dir.path().join("experiment.py");
    let cleaned = strip_python_fences(raw_code);
    tokio::fs::write(&script_path, cleaned.as_bytes()).await?;

    let (success, stdout, stderr) =
        match run_python_file(&python, &script_path, tmp_dir.path(), timeout, cancel).await {
            Ok(res) => res,
            Err(PlotSandboxError::TimedOut(secs)) => {
                return Ok(ExperimentExecutionOutput {
                    success: false,
                    stdout: String::new(),
                    stderr: format!("Experiment script exceeded {secs}s timeout"),
                    generated_images: Vec::new(),
                });
            }
            Err(e) => return Err(e),
        };

    let mut generated_images = Vec::new();
    if let Ok(entries) = std::fs::read_dir(tmp_dir.path()) {
        for entry in entries.flatten() {
            let p = entry.path();
            let is_img = p
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "png" | "jpg" | "jpeg"));
            if is_img {
                if let (Some(name), Ok(bytes)) =
                    (p.file_name().and_then(|n| n.to_str()), std::fs::read(&p))
                {
                    generated_images.push((name.to_string(), bytes));
                }
            }
        }
    }
    generated_images.sort_by(|a, b| a.0.cmp(&b.0));

    Ok(ExperimentExecutionOutput {
        success,
        stdout,
        stderr,
        generated_images,
    })
}

/// Resolves the host Python executable (honoring explicit override or system `PATH`).
#[must_use]
pub fn resolve_python(override_path: Option<&str>) -> Option<PathBuf> {
    if let Some(p) = override_path.map(str::trim).filter(|s| !s.is_empty()) {
        let cand = PathBuf::from(p);
        if cand.is_file() {
            return Some(cand);
        }
    }
    crate::platform::find_in_system_path("python")
        .or_else(|| crate::platform::find_in_system_path("python3"))
}

async fn run_python_file(
    python: &Path,
    script_path: &Path,
    cwd: &Path,
    timeout: Duration,
    cancel: &CancellationToken,
) -> Result<(bool, String, String), PlotSandboxError> {
    let mut cmd = Command::new(python);
    cmd.arg("-u")
        .arg(script_path)
        .current_dir(cwd)
        .env("MPLBACKEND", "Agg")
        .env("PYTHONIOENCODING", "utf-8");

    let res = crate::services::process_util::run_cancellable_command(cmd, timeout, cancel).await?;
    if res.cancelled {
        return Err(PlotSandboxError::Cancelled);
    }
    if res.timed_out {
        return Err(PlotSandboxError::TimedOut(timeout.as_secs()));
    }

    Ok((res.success, res.stdout, res.stderr))
}

fn strip_python_fences(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("```") {
        let mut lines = rest.lines();
        // Skip opening fence tag (e.g., "python" or "py")
        let _first = lines.next();
        let mut body: Vec<&str> = lines.collect();
        if body.last().is_some_and(|l| l.trim() == "```") {
            body.pop();
        }
        return body.join("\n");
    }
    trimmed.to_string()
}

fn prepare_matplotlib_script(raw_code: &str) -> String {
    let stripped = strip_python_fences(raw_code);
    let mut header = String::from(
        "import os\nimport matplotlib\nmatplotlib.use('Agg')\nimport matplotlib.pyplot as plt\n",
    );
    // Avoid blocking interactive windows
    let sanitized = stripped.replace("plt.show()", "pass");
    header.push_str(&sanitized);
    if !sanitized.contains("savefig(") {
        header.push_str("\nplt.savefig('output.jpg', dpi=300, bbox_inches='tight')\n");
    }
    header
}

fn locate_generated_image(dir: &Path) -> Option<PathBuf> {
    for preferred in [
        "output.jpg",
        "output.jpeg",
        "output.png",
        "plot.jpg",
        "plot.png",
    ] {
        let candidate = dir.join(preferred);
        if candidate.is_file() {
            return Some(candidate);
        }
    }

    let mut fallback: Vec<PathBuf> = std::fs::read_dir(dir)
        .ok()?
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "jpg" | "jpeg" | "png"))
        })
        .collect();
    fallback.sort();
    fallback.into_iter().next()
}

fn normalize_to_jpeg_bytes(path: &Path) -> Result<Vec<u8>, PlotSandboxError> {
    let img = image::open(path)?;
    // Composite RGBA over solid white canvas so transparent Matplotlib PNGs convert cleanly to JPEG
    let rgb = match img {
        DynamicImage::ImageRgb8(rgb) => rgb,
        other => {
            let rgba = other.to_rgba8();
            let (w, h) = rgba.dimensions();
            let mut out = RgbImage::from_pixel(w, h, Rgb([255, 255, 255]));
            for (x, y, px) in rgba.enumerate_pixels() {
                let a = f32::from(px[3]) / 255.0;
                let inv = 1.0 - a;
                let r = (f32::from(px[0]) * a + 255.0 * inv).round() as u8;
                let g = (f32::from(px[1]) * a + 255.0 * inv).round() as u8;
                let b = (f32::from(px[2]) * a + 255.0 * inv).round() as u8;
                out.put_pixel(x, y, Rgb([r, g, b]));
            }
            out
        }
    };

    let mut cursor = std::io::Cursor::new(Vec::new());
    DynamicImage::ImageRgb8(rgb).write_to(&mut cursor, ImageFormat::Jpeg)?;
    Ok(cursor.into_inner())
}
