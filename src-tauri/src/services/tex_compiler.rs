//! Fast incremental TeX/LaTeX compiler service for the Paper Writing workspace.
//!
//! Reuses `tex_engine` (managed Tectonic) and `latex` (system pdflatex/bibtex)
//! with persistent per-document build caching, fast single-pass draft mode,
//! cancellation support, and structured log diagnostics.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tokio::process::Command;
use tokio_util::sync::CancellationToken;

use crate::services::latex::compile_latex;
use crate::services::process_util::run_cancellable_command;
use crate::services::tex_engine::{
    managed_tex_dir, probe_tectonic_version, resolve_tectonic_binary,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TexEngineInfo {
    pub available: bool,
    pub active_engine: Option<String>,
    pub tectonic_installed: bool,
    pub tectonic_version: Option<String>,
    pub system_pdflatex: bool,
    pub system_xelatex: bool,
    pub system_lualatex: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TexCompileRequest {
    pub doc_id: String,
    pub tex_content: String,
    pub bib_content: Option<String>,
    #[serde(default = "default_fast_mode")]
    pub fast_mode: bool,
}

fn default_fast_mode() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TexDiagnosticSeverity {
    Error,
    Warning,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TexDiagnostic {
    pub severity: TexDiagnosticSeverity,
    pub line: Option<u32>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TexCompileResult {
    pub success: bool,
    pub engine_used: String,
    pub pdf_path: Option<String>,
    pub pdf_base64: Option<String>,
    pub duration_ms: u64,
    pub diagnostics: Vec<TexDiagnostic>,
    pub raw_log: String,
    pub error_summary: Option<String>,
}

fn sanitize_doc_id(doc_id: &str) -> String {
    let cleaned: String = doc_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() {
        "default_draft".to_string()
    } else {
        cleaned
    }
}

pub fn tex_cache_dir(doc_id: &str) -> PathBuf {
    crate::platform::default_app_data_dir()
        .join("tex_cache")
        .join(sanitize_doc_id(doc_id))
}

fn has_exec(name: &str) -> bool {
    let Some(path_var) = std::env::var_os("PATH") else {
        return false;
    };
    let exts: Vec<&str> = if cfg!(windows) {
        vec!["", ".exe", ".cmd", ".bat"]
    } else {
        vec![""]
    };
    for dir in std::env::split_paths(&path_var) {
        for ext in &exts {
            let candidate = dir.join(format!("{name}{ext}"));
            if candidate.is_file() {
                return true;
            }
        }
    }
    false
}

pub async fn check_tex_environment() -> TexEngineInfo {
    let tectonic_exe = resolve_tectonic_binary();
    let tectonic_installed = tectonic_exe.is_some();
    let tectonic_version = if let Some(ref exe) = tectonic_exe {
        probe_tectonic_version(exe).await
    } else {
        None
    };

    let system_pdflatex = has_exec("pdflatex");
    let system_xelatex = has_exec("xelatex");
    let system_lualatex = has_exec("lualatex");

    let active_engine = if tectonic_installed {
        Some("tectonic".to_string())
    } else if system_pdflatex {
        Some("pdflatex".to_string())
    } else if system_xelatex {
        Some("xelatex".to_string())
    } else if system_lualatex {
        Some("lualatex".to_string())
    } else {
        None
    };

    TexEngineInfo {
        available: active_engine.is_some(),
        active_engine,
        tectonic_installed,
        tectonic_version,
        system_pdflatex,
        system_xelatex,
        system_lualatex,
    }
}

/// Parses LaTeX / Tectonic log output into structured errors and warnings with line numbers.
pub fn parse_tex_diagnostics(log: &str) -> Vec<TexDiagnostic> {
    let mut diagnostics = Vec::new();
    let lines: Vec<&str> = log.lines().collect();
    let mut i = 0;

    while i < lines.len() {
        let line = lines[i].trim();
        if let Some(err_msg) = line.strip_prefix("! ") {
            let mut found_line: Option<u32> = None;
            for lookahead in lines.iter().skip(i + 1).take(5) {
                let trimmed = lookahead.trim();
                if let Some(rest) = trimmed.strip_prefix("l.") {
                    let num_str: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
                    if let Ok(n) = num_str.parse::<u32>() {
                        found_line = Some(n);
                        break;
                    }
                }
            }
            diagnostics.push(TexDiagnostic {
                severity: TexDiagnosticSeverity::Error,
                line: found_line,
                message: err_msg.to_string(),
            });
        } else if line.contains("LaTeX Warning:")
            || line.contains("Package ") && line.contains("Warning:")
        {
            let line_num = extract_warning_line(line);
            diagnostics.push(TexDiagnostic {
                severity: TexDiagnosticSeverity::Warning,
                line: line_num,
                message: line.to_string(),
            });
        }
        i += 1;
    }

    diagnostics
}

fn extract_warning_line(line: &str) -> Option<u32> {
    if let Some(idx) = line.find("on input line ") {
        let rest = &line[idx + "on input line ".len()..];
        let num_str: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        return num_str.parse::<u32>().ok();
    }
    None
}

async fn run_fast_tectonic(
    tectonic_exe: &Path,
    cwd: &Path,
    pdf_out: &Path,
    stem: &str,
    timeout: Duration,
    cancel: &CancellationToken,
) -> Result<(bool, String), String> {
    let tex_arg = format!("{stem}.tex");
    let mut cmd = Command::new(tectonic_exe);
    cmd.current_dir(cwd)
        .arg("-X")
        .arg("compile")
        .arg("--reruns")
        .arg("0")
        .arg("--outdir")
        .arg(cwd)
        .arg(&tex_arg);

    let out = run_cancellable_command(cmd, timeout, cancel)
        .await
        .map_err(|e| e.to_string())?;

    let log = format!("{}\n{}", out.stdout, out.stderr);

    let generated = cwd.join(format!("{stem}.pdf"));
    if out.success && generated.exists() {
        if generated != pdf_out {
            std::fs::copy(&generated, pdf_out).map_err(|e| e.to_string())?;
        }
        Ok((true, log))
    } else {
        Ok((false, log))
    }
}

async fn run_fast_pdflatex(
    pdflatex_exe: &str,
    cwd: &Path,
    pdf_out: &Path,
    stem: &str,
    timeout: Duration,
    cancel: &CancellationToken,
) -> Result<(bool, String), String> {
    let tex_arg = format!("{stem}.tex");
    let mut cmd = Command::new(pdflatex_exe);
    cmd.current_dir(cwd)
        .arg("-interaction=nonstopmode")
        .arg("-halt-on-error")
        .arg(&tex_arg);

    let out = run_cancellable_command(cmd, timeout, cancel)
        .await
        .map_err(|e| e.to_string())?;

    let log = format!("{}\n{}", out.stdout, out.stderr);

    let generated = cwd.join(format!("{stem}.pdf"));
    if out.success && generated.exists() {
        if generated != pdf_out {
            std::fs::copy(&generated, pdf_out).map_err(|e| e.to_string())?;
        }
        Ok((true, log))
    } else {
        Ok((false, log))
    }
}

pub async fn compile_tex_document(
    req: TexCompileRequest,
    cancel: &CancellationToken,
) -> Result<TexCompileResult, String> {
    let start = Instant::now();
    let work_dir = tex_cache_dir(&req.doc_id);
    std::fs::create_dir_all(&work_dir)
        .map_err(|e| format!("Failed to create TeX cache dir: {e}"))?;

    let stem = "paper";
    let tex_path = work_dir.join(format!("{stem}.tex"));
    let pdf_path = work_dir.join(format!("{stem}.pdf"));

    std::fs::write(&tex_path, &req.tex_content)
        .map_err(|e| format!("Failed to write TeX source: {e}"))?;

    if let Some(ref bib) = req.bib_content {
        if !bib.trim().is_empty() {
            let bib_path = work_dir.join("references.bib");
            std::fs::write(&bib_path, bib)
                .map_err(|e| format!("Failed to write BibTeX file: {e}"))?;
        }
    }

    let timeout = Duration::from_secs(30);
    let tectonic_exe = resolve_tectonic_binary();

    let (success, engine_used, raw_log, error_summary) = if req.fast_mode {
        if let Some(ref tec) = tectonic_exe {
            let (ok, log) =
                run_fast_tectonic(tec, &work_dir, &pdf_path, stem, timeout, cancel).await?;
            (ok, "tectonic (fast)".to_string(), log, None)
        } else if has_exec("pdflatex") {
            let (ok, log) =
                run_fast_pdflatex("pdflatex", &work_dir, &pdf_path, stem, timeout, cancel).await?;
            (ok, "pdflatex (fast)".to_string(), log, None)
        } else {
            return Err(
                "No TeX compiler found. Install the built-in Tectonic engine or system pdflatex."
                    .to_string(),
            );
        }
    } else {
        let report = compile_latex(&work_dir, &pdf_path, stem, None, None, timeout, cancel)
            .await
            .map_err(|e| e.to_string())?;
        let engine = if tectonic_exe.is_some() && !has_exec("pdflatex") {
            "tectonic (full)".to_string()
        } else {
            "pdflatex (full)".to_string()
        };
        (report.success, engine, report.logs, report.error_summary)
    };

    let duration_ms = start.elapsed().as_millis() as u64;
    let diagnostics = parse_tex_diagnostics(&raw_log);

    let (final_pdf_path, pdf_base64) = if success && pdf_path.exists() {
        let bytes =
            std::fs::read(&pdf_path).map_err(|e| format!("Failed to read compiled PDF: {e}"))?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
        (Some(pdf_path.to_string_lossy().to_string()), Some(b64))
    } else {
        (None, None)
    };

    Ok(TexCompileResult {
        success,
        engine_used,
        pdf_path: final_pdf_path,
        pdf_base64,
        duration_ms,
        diagnostics,
        raw_log,
        error_summary,
    })
}

pub fn managed_tex_engine_dir() -> PathBuf {
    managed_tex_dir()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_tex_diagnostics_extracts_errors_and_warnings() {
        let sample_log = r#"
This is pdfTeX, Version 3.141592653
! Undefined control sequence.
l.42 \badcommand
                {test}
LaTeX Warning: Reference `fig:missing' on input line 18 undefined.
"#;
        let diags = parse_tex_diagnostics(sample_log);
        assert_eq!(diags.len(), 2);
        assert_eq!(diags[0].severity, TexDiagnosticSeverity::Error);
        assert_eq!(diags[0].line, Some(42));
        assert_eq!(diags[0].message, "Undefined control sequence.");
        assert_eq!(diags[1].severity, TexDiagnosticSeverity::Warning);
        assert_eq!(diags[1].line, Some(18));
    }

    #[test]
    fn test_sanitize_doc_id() {
        assert_eq!(sanitize_doc_id("my-paper_1"), "my-paper_1");
        assert_eq!(sanitize_doc_id("../etc/passwd"), "___etc_passwd");
        assert_eq!(sanitize_doc_id(""), "default_draft");
    }
}
