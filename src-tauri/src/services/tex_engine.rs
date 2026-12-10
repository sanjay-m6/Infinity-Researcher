//! Managed built-in Tectonic TeX compiler engine (`<app_data_dir>/tex_engine/tectonic(.exe)`).
//!
//! Eliminates mandatory manual TeX Live / MiKTeX installation by allowing one-click installation
//! of the self-contained Rust Tectonic engine and automatically serving as fallback inside
//! `services::latex::compile_latex`.

use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::time::Duration;

use flate2::read::GzDecoder;
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use tar::Archive;
use thiserror::Error;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio_util::sync::CancellationToken;

use crate::services::process_util::run_cancellable_command;

const TECTONIC_RELEASE_API: &str =
    "https://api.github.com/repos/tectonic-typesetting/tectonic/releases/latest";

/// Download & extraction progress emitted while installing the built-in TeX compiler.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TexInstallProgress {
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: u8,
    pub message: String,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
}

#[derive(Debug, Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
}

/// Errors raised while resolving or installing the managed Tectonic engine.
#[derive(Debug, Error)]
pub enum TexEngineError {
    #[error("HTTP request failed while installing built-in TeX compiler: {0}")]
    Http(#[from] reqwest::Error),
    #[error("GitHub releases API returned HTTP {status}: {body}")]
    GitHubApi { status: u16, body: String },
    #[error("No compatible Tectonic binary found for this OS/architecture in release {tag}")]
    UnsupportedPlatform { tag: String },
    #[error("Downloaded archive did not contain the tectonic executable")]
    BinaryMissingInArchive,
    #[error("Archive extraction error: {0}")]
    Archive(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

/// Returns the default app-managed installation directory for Tectonic.
#[must_use]
pub fn managed_tex_dir() -> PathBuf {
    crate::platform::default_app_data_dir().join("tex_engine")
}

/// Returns the expected filename of the tectonic executable on this host OS.
#[must_use]
pub fn tectonic_binary_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "tectonic.exe"
    } else {
        "tectonic"
    }
}

/// Resolves the Tectonic binary (checking managed `<app_data_dir>/tex_engine/` first, then `PATH`).
#[must_use]
pub fn resolve_tectonic_binary() -> Option<PathBuf> {
    let managed = managed_tex_dir().join(tectonic_binary_name());
    if managed.is_file() {
        return Some(managed);
    }
    crate::platform::find_in_system_path("tectonic")
}

/// Probes `tectonic --version` if available.
pub async fn probe_tectonic_version(exe: &Path) -> Option<String> {
    let mut cmd = Command::new(exe);
    cmd.arg("--version");
    let cancel = CancellationToken::new();
    match run_cancellable_command(cmd, Duration::from_secs(5), &cancel).await {
        Ok(out) if out.success => out
            .stdout
            .lines()
            .chain(out.stderr.lines())
            .find(|l| !l.trim().is_empty())
            .map(|s| s.trim().to_string()),
        _ => None,
    }
}

/// Downloads and installs the official Tectonic binary into `target_dir` (usually `managed_tex_dir()`).
pub async fn install_builtin_tectonic<F>(
    target_dir: &Path,
    release_api_override: Option<&str>,
    mut on_progress: F,
) -> Result<PathBuf, TexEngineError>
where
    F: FnMut(TexInstallProgress),
{
    tokio::fs::create_dir_all(target_dir).await?;
    let http = Client::new();
    let api_url = release_api_override.unwrap_or(TECTONIC_RELEASE_API);

    on_progress(TexInstallProgress {
        stage: "discovering".to_string(),
        downloaded_bytes: 0,
        total_bytes: None,
        percent: 5,
        message: "Querying official Tectonic release metadata...".to_string(),
    });

    let rel_resp = http
        .get(api_url)
        .header(
            "User-Agent",
            concat!("InfinityResearcher/", env!("CARGO_PKG_VERSION")),
        )
        .timeout(Duration::from_secs(20))
        .send()
        .await?;

    if !rel_resp.status().is_success() {
        let status = rel_resp.status().as_u16();
        let body = rel_resp.text().await.unwrap_or_default();
        return Err(TexEngineError::GitHubApi { status, body });
    }

    let release: GitHubRelease = rel_resp.json().await?;
    let asset = select_matching_asset(
        &release.assets,
        std::env::consts::OS,
        std::env::consts::ARCH,
    )
    .ok_or_else(|| TexEngineError::UnsupportedPlatform {
        tag: release.tag_name.clone(),
    })?;

    on_progress(TexInstallProgress {
        stage: "downloading".to_string(),
        downloaded_bytes: 0,
        total_bytes: None,
        percent: 10,
        message: format!("Downloading {} ({})...", asset.name, release.tag_name),
    });

    let dl_resp = http
        .get(&asset.browser_download_url)
        .header(
            "User-Agent",
            concat!("InfinityResearcher/", env!("CARGO_PKG_VERSION")),
        )
        .timeout(Duration::from_secs(300))
        .send()
        .await?;
    if !dl_resp.status().is_success() {
        let status = dl_resp.status().as_u16();
        let body = dl_resp.text().await.unwrap_or_default();
        return Err(TexEngineError::GitHubApi { status, body });
    }

    let total_bytes = dl_resp.content_length();
    let tmp_archive = target_dir.join(format!("download_{}", asset.name));
    let mut file = tokio::fs::File::create(&tmp_archive).await?;
    let mut stream = dl_resp.bytes_stream();
    let mut downloaded = 0u64;

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res?;
        file.write_all(&chunk).await?;
        downloaded += chunk.len() as u64;
        let pct = total_bytes
            .filter(|t| *t > 0)
            .map(|t| (10 + (downloaded.saturating_mul(75) / t)) as u8)
            .unwrap_or(50)
            .min(85);
        on_progress(TexInstallProgress {
            stage: "downloading".to_string(),
            downloaded_bytes: downloaded,
            total_bytes,
            percent: pct,
            message: format!(
                "Downloaded {:.1} MB...",
                downloaded as f64 / (1024.0 * 1024.0)
            ),
        });
    }
    file.flush().await?;
    drop(file);

    on_progress(TexInstallProgress {
        stage: "extracting".to_string(),
        downloaded_bytes: downloaded,
        total_bytes,
        percent: 90,
        message: "Extracting built-in TeX compiler binary...".to_string(),
    });

    let archive_bytes = tokio::fs::read(&tmp_archive).await?;
    let dest_bin = extract_tectonic_from_archive(&asset.name, &archive_bytes, target_dir)?;
    let _ = tokio::fs::remove_file(&tmp_archive).await;

    on_progress(TexInstallProgress {
        stage: "ready".to_string(),
        downloaded_bytes: downloaded,
        total_bytes,
        percent: 100,
        message: format!(
            "Installed built-in Tectonic engine at {}",
            dest_bin.display()
        ),
    });

    Ok(dest_bin)
}

/// Selects the right OS/architecture asset from Tectonic GitHub release assets.
fn select_matching_asset<'a>(
    assets: &'a [GitHubAsset],
    os: &str,
    arch: &str,
) -> Option<&'a GitHubAsset> {
    let arch_key = if arch == "aarch64" {
        "aarch64"
    } else {
        "x86_64"
    };
    let target_patterns: Vec<&str> = match os {
        "windows" => vec!["pc-windows-msvc.zip"],
        "macos" => {
            if arch_key == "aarch64" {
                vec!["aarch64-apple-darwin.tar.gz"]
            } else {
                vec!["x86_64-apple-darwin.tar.gz"]
            }
        }
        _ => {
            if arch_key == "aarch64" {
                vec![
                    "aarch64-unknown-linux-gnu.tar.gz",
                    "aarch64-unknown-linux-musl.tar.gz",
                ]
            } else {
                vec![
                    "x86_64-unknown-linux-gnu.tar.gz",
                    "x86_64-unknown-linux-musl.tar.gz",
                ]
            }
        }
    };

    for pat in target_patterns {
        if let Some(hit) = assets
            .iter()
            .find(|a| a.name.contains(pat) && !a.name.ends_with(".sha256"))
        {
            return Some(hit);
        }
    }
    None
}

/// Extracts `tectonic` or `tectonic.exe` from `.zip` or `.tar.gz` bytes into `dest_dir`.
pub fn extract_tectonic_from_archive(
    asset_name: &str,
    bytes: &[u8],
    dest_dir: &Path,
) -> Result<PathBuf, TexEngineError> {
    std::fs::create_dir_all(dest_dir)?;
    let bin_name = tectonic_binary_name();
    let dest_path = dest_dir.join(bin_name);

    if asset_name.ends_with(".zip") {
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
            .map_err(|e| TexEngineError::Archive(e.to_string()))?;
        for i in 0..archive.len() {
            let mut entry = archive
                .by_index(i)
                .map_err(|e| TexEngineError::Archive(e.to_string()))?;
            let entry_name = entry.name().to_string();
            if entry_name.ends_with(bin_name)
                || entry_name == "tectonic.exe"
                || entry_name == "tectonic"
            {
                let mut out_bytes = Vec::new();
                entry.read_to_end(&mut out_bytes)?;
                std::fs::write(&dest_path, out_bytes)?;
                ensure_executable(&dest_path)?;
                return Ok(dest_path);
            }
        }
        return Err(TexEngineError::BinaryMissingInArchive);
    }

    if asset_name.ends_with(".tar.gz") || asset_name.ends_with(".tgz") {
        let gz = GzDecoder::new(Cursor::new(bytes));
        let mut tar = Archive::new(gz);
        let entries = tar
            .entries()
            .map_err(|e| TexEngineError::Archive(e.to_string()))?;
        for entry_res in entries {
            let mut entry = entry_res.map_err(|e| TexEngineError::Archive(e.to_string()))?;
            let path = entry
                .path()
                .map_err(|e| TexEngineError::Archive(e.to_string()))?
                .to_path_buf();
            let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if file_name == bin_name || file_name == "tectonic" {
                let mut out_bytes = Vec::new();
                entry.read_to_end(&mut out_bytes)?;
                std::fs::write(&dest_path, out_bytes)?;
                ensure_executable(&dest_path)?;
                return Ok(dest_path);
            }
        }
        return Err(TexEngineError::BinaryMissingInArchive);
    }

    Err(TexEngineError::Archive(format!(
        "Unsupported archive extension: {asset_name}"
    )))
}

fn ensure_executable(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = std::fs::metadata(path)?.permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(path, perms)?;
    }
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::CompressionMethod;

    #[test]
    fn extracts_tectonic_binary_from_zip_archive() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zw = zip::ZipWriter::new(&mut buf);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
            zw.start_file("tectonic.exe", opts).expect("start entry");
            zw.write_all(b"DUMMY_EXE_BYTES").expect("write");
            zw.finish().expect("finish zip");
        }
        let extracted = extract_tectonic_from_archive(
            "tectonic-0.15.0-x86_64-pc-windows-msvc.zip",
            buf.get_ref(),
            tmp.path(),
        )
        .expect("extract zip");
        assert!(extracted.is_file());
        assert_eq!(std::fs::read(&extracted).expect("read"), b"DUMMY_EXE_BYTES");
    }

    #[test]
    fn selects_platform_specific_github_asset() {
        let assets = vec![
            GitHubAsset {
                name: "tectonic-0.15.0-x86_64-pc-windows-msvc.zip".to_string(),
                browser_download_url: "https://example.org/win.zip".to_string(),
            },
            GitHubAsset {
                name: "tectonic-0.15.0-aarch64-apple-darwin.tar.gz".to_string(),
                browser_download_url: "https://example.org/mac.tar.gz".to_string(),
            },
            GitHubAsset {
                name: "tectonic-0.15.0-x86_64-unknown-linux-gnu.tar.gz".to_string(),
                browser_download_url: "https://example.org/linux.tar.gz".to_string(),
            },
        ];

        assert_eq!(
            select_matching_asset(&assets, "windows", "x86_64").map(|a| a.name.as_str()),
            Some("tectonic-0.15.0-x86_64-pc-windows-msvc.zip")
        );
        assert_eq!(
            select_matching_asset(&assets, "macos", "aarch64").map(|a| a.name.as_str()),
            Some("tectonic-0.15.0-aarch64-apple-darwin.tar.gz")
        );
        assert_eq!(
            select_matching_asset(&assets, "linux", "x86_64").map(|a| a.name.as_str()),
            Some("tectonic-0.15.0-x86_64-unknown-linux-gnu.tar.gz")
        );
    }
}
