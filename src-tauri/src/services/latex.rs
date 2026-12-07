//! Cross-platform `pdflatex -> bibtex -> pdflatex -> pdflatex` compilation pipeline
//! with explicit TeX environment isolation, `30s` per-command timeout, and `CancellationToken` killing.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::process::Command;
use tokio_util::sync::CancellationToken;

const ENV_VARS_TO_CLEAR: [&str; 5] = ["TEXINPUTS", "TEXMFHOME", "TEXMF", "TEXMFVAR", "TEXMFCONFIG"];

/// Detailed record of one `pdflatex` / `bibtex` compilation pipeline run.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LatexCompileReport {
    pub success: bool,
    pub pdf_path: Option<PathBuf>,
    pub logs: String,
    pub error_summary: Option<String>,
}

/// Errors raised while locating or executing TeX binaries.
#[derive(Debug, Error)]
pub enum LatexError {
    #[error("LaTeX compilation cancelled")]
    Cancelled,
    #[error("`{0}` executable was not found on system PATH")]
    MissingExecutable(&'static str),
    #[error("Working directory does not exist: {0}")]
    MissingWorkingDir(PathBuf),
    #[error("I/O error during LaTeX compilation: {0}")]
    Io(#[from] std::io::Error),
}

/// Compiles `{texfile_name}.tex` in `cwd` using the canonical 4-step pass
/// (`pdflatex -> bibtex -> pdflatex -> pdflatex`) and writes the resulting PDF to `pdf_out`.
pub async fn compile_latex(
    cwd: &Path,
    pdf_out: &Path,
    texfile_name: &str,
    pdflatex_override: Option<&str>,
    bibtex_override: Option<&str>,
    timeout_per_step: Duration,
    cancel: &CancellationToken,
) -> Result<LatexCompileReport, LatexError> {
    if !cwd.is_dir() {
        return Err(LatexError::MissingWorkingDir(cwd.to_path_buf()));
    }
    if cancel.is_cancelled() {
        return Err(LatexError::Cancelled);
    }

    let pdflatex_opt = resolve_exec(pdflatex_override, "pdflatex");
    let bibtex_opt = resolve_exec(bibtex_override, "bibtex");

    let stem = texfile_name.strip_suffix(".tex").unwrap_or(texfile_name);
    let tex_arg = format!("{stem}.tex");
    let generated_pdf = cwd.join(format!("{stem}.pdf"));

    if generated_pdf.exists() {
        let _ = std::fs::remove_file(&generated_pdf);
    }

    // Automatically use managed built-in Tectonic engine if system pdflatex/bibtex are absent
    if pdflatex_opt.is_none() || bibtex_opt.is_none() {
        if let Some(tectonic_exe) = crate::services::tex_engine::resolve_tectonic_binary() {
            return compile_with_tectonic(
                &tectonic_exe,
                cwd,
                pdf_out,
                stem,
                timeout_per_step,
                cancel,
            )
            .await;
        }
    }

    let pdflatex = pdflatex_opt.ok_or(LatexError::MissingExecutable("pdflatex"))?;
    let bibtex = bibtex_opt.ok_or(LatexError::MissingExecutable("bibtex"))?;

    let mut full_logs = String::new();
    let mut any_timed_out = false;

    // Pass 1: pdflatex
    let pass1 = run_tex_step(
        &pdflatex,
        cwd,
        &["-interaction=nonstopmode", &tex_arg],
        timeout_per_step,
        cancel,
    )
    .await?;
    append_step_log(&mut full_logs, "pdflatex pass 1", &pass1);
    if pass1.timed_out {
        any_timed_out = true;
    }

    // Pass 2: bibtex (note: bibtex exits non-zero if a document contains 0 \cite commands, so log but continue)
    let pass2 = run_tex_step(&bibtex, cwd, &[stem], timeout_per_step, cancel).await?;
    append_step_log(&mut full_logs, "bibtex", &pass2);
    if pass2.timed_out {
        any_timed_out = true;
    }

    // Pass 3: pdflatex
    let pass3 = run_tex_step(
        &pdflatex,
        cwd,
        &["-interaction=nonstopmode", &tex_arg],
        timeout_per_step,
        cancel,
    )
    .await?;
    append_step_log(&mut full_logs, "pdflatex pass 2", &pass3);
    if pass3.timed_out {
        any_timed_out = true;
    }

    // Pass 4: pdflatex
    let pass4 = run_tex_step(
        &pdflatex,
        cwd,
        &["-interaction=nonstopmode", &tex_arg],
        timeout_per_step,
        cancel,
    )
    .await?;
    append_step_log(&mut full_logs, "pdflatex pass 3", &pass4);
    if pass4.timed_out {
        any_timed_out = true;
    }

    let pdf_ready = generated_pdf.is_file()
        && std::fs::metadata(&generated_pdf)
            .map(|m| m.len() > 0)
            .unwrap_or(false);

    if !any_timed_out && pdf_ready {
        if let Some(parent) = pdf_out.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        if generated_pdf != pdf_out {
            if pdf_out.exists() {
                let _ = std::fs::remove_file(pdf_out);
            }
            if tokio::fs::rename(&generated_pdf, pdf_out).await.is_err() {
                tokio::fs::copy(&generated_pdf, pdf_out).await?;
                let _ = tokio::fs::remove_file(&generated_pdf).await;
            }
        }
        return Ok(LatexCompileReport {
            success: true,
            pdf_path: Some(pdf_out.to_path_buf()),
            logs: full_logs,
            error_summary: None,
        });
    }

    let error_summary = extract_latex_error_summary(&full_logs, any_timed_out);
    Ok(LatexCompileReport {
        success: false,
        pdf_path: None,
        logs: full_logs,
        error_summary: Some(error_summary),
    })
}

async fn compile_with_tectonic(
    tectonic_exe: &Path,
    cwd: &Path,
    pdf_out: &Path,
    stem: &str,
    timeout_per_step: Duration,
    cancel: &CancellationToken,
) -> Result<LatexCompileReport, LatexError> {
    let tex_arg = format!("{stem}.tex");
    let generated_pdf = cwd.join(format!("{stem}.pdf"));
    let total_timeout = timeout_per_step
        .saturating_mul(3)
        .max(Duration::from_secs(90));

    let step = run_tex_step(
        tectonic_exe,
        cwd,
        &["-X", "compile", &tex_arg, "--keep-logs"],
        total_timeout,
        cancel,
    )
    .await?;

    let mut logs = String::new();
    append_step_log(&mut logs, "built-in tectonic compiler", &step);

    let pdf_ready = generated_pdf.is_file()
        && std::fs::metadata(&generated_pdf)
            .map(|m| m.len() > 0)
            .unwrap_or(false);

    if !step.timed_out && pdf_ready {
        if let Some(parent) = pdf_out.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        if generated_pdf != pdf_out {
            if pdf_out.exists() {
                let _ = std::fs::remove_file(pdf_out);
            }
            if tokio::fs::rename(&generated_pdf, pdf_out).await.is_err() {
                tokio::fs::copy(&generated_pdf, pdf_out).await?;
                let _ = tokio::fs::remove_file(&generated_pdf).await;
            }
        }
        return Ok(LatexCompileReport {
            success: true,
            pdf_path: Some(pdf_out.to_path_buf()),
            logs,
            error_summary: None,
        });
    }

    let error_summary = extract_latex_error_summary(&logs, step.timed_out);
    Ok(LatexCompileReport {
        success: false,
        pdf_path: None,
        logs,
        error_summary: Some(error_summary),
    })
}

fn resolve_exec(override_path: Option<&str>, binary: &str) -> Option<PathBuf> {
    if let Some(p) = override_path.map(str::trim).filter(|s| !s.is_empty()) {
        let candidate = PathBuf::from(p);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    crate::platform::find_in_system_path(binary)
}

struct StepOutput {
    exit_code: Option<i32>,
    timed_out: bool,
    stdout: String,
    stderr: String,
}

async fn run_tex_step(
    exe: &Path,
    cwd: &Path,
    args: &[&str],
    timeout: Duration,
    cancel: &CancellationToken,
) -> Result<StepOutput, LatexError> {
    let mut cmd = Command::new(exe);
    cmd.args(args).current_dir(cwd);
    for var in ENV_VARS_TO_CLEAR {
        cmd.env_remove(var);
    }

    let res = crate::services::process_util::run_cancellable_command(cmd, timeout, cancel).await?;
    if res.cancelled {
        return Err(LatexError::Cancelled);
    }

    let stderr = if res.timed_out {
        format!(
            "Process exceeded {}s timeout\n{}",
            timeout.as_secs(),
            res.stderr
        )
    } else {
        res.stderr
    };

    Ok(StepOutput {
        exit_code: res.exit_code,
        timed_out: res.timed_out,
        stdout: res.stdout,
        stderr,
    })
}

fn append_step_log(buf: &mut String, label: &str, step: &StepOutput) {
    buf.push_str(&format!(
        "=== {label} (exit={:?}, timed_out={}) ===\n",
        step.exit_code, step.timed_out
    ));
    if !step.stdout.trim().is_empty() {
        buf.push_str(&step.stdout);
        buf.push('\n');
    }
    if !step.stderr.trim().is_empty() {
        buf.push_str("STDERR:\n");
        buf.push_str(&step.stderr);
        buf.push('\n');
    }
}

fn extract_latex_error_summary(logs: &str, timed_out: bool) -> String {
    if timed_out {
        return "LaTeX compilation timed out on at least one pass (30s limit).".to_string();
    }
    let error_lines: Vec<&str> = logs
        .lines()
        .filter(|l| {
            l.starts_with('!')
                || l.contains("Fatal error")
                || l.contains("Undefined control sequence")
                || l.contains("Emergency stop")
        })
        .take(12)
        .collect();
    if error_lines.is_empty() {
        "LaTeX failed to produce a valid non-empty PDF output.".to_string()
    } else {
        error_lines.join("\n")
    }
}
