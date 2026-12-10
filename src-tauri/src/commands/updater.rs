//! Resilient GitHub Release fallback updater commands.
//!
//! Avoids broken percent-encoded filename assumptions (`Infinity%20Researcher...` vs GitHub's
//! dot-normalized `Infinity.Researcher...`) and recovers cleanly when Minisign `.sig` artifacts
//! are absent by querying canonical `browser_download_url` assets and verifying SHA-256 digests.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tokio::io::AsyncWriteExt;

use crate::state::AppState;

const REPO_RELEASES_LATEST_API: &str =
    "https://api.github.com/repos/sanjay-m6/Infinity-Researcher/releases/latest";
const REPO_RELEASES_LIST_API: &str =
    "https://api.github.com/repos/sanjay-m6/Infinity-Researcher/releases?per_page=5";
const RAW_MANIFEST_URL: &str =
    "https://raw.githubusercontent.com/sanjay-m6/Infinity-Researcher/main/latest.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FallbackReleaseAssetInfo {
    pub version: String,
    pub notes: Option<String>,
    pub published_at: Option<String>,
    pub release_url: String,
    pub installer_url: String,
    pub installer_name: String,
    pub sha256sums_url: Option<String>,
    pub has_minisign_signature: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateDownloadProgressPayload {
    pub downloaded: u64,
    pub total: u64,
    pub percentage: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadedInstallerResult {
    pub file_path: String,
    pub sha256: String,
    pub sha256_verified: bool,
    pub launched: bool,
}

#[derive(Debug, Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    size: u64,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    body: Option<String>,
    published_at: Option<String>,
    html_url: String,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
}

/// Parses SemVer numeric triples and returns true if `remote` > `current`.
pub fn is_newer_semver(remote: &str, current: &str) -> bool {
    let parse_triple = |raw: &str| -> [u64; 3] {
        let core = raw
            .trim()
            .trim_start_matches('v')
            .split('-')
            .next()
            .unwrap_or("");
        let mut out = [0u64; 3];
        for (idx, part) in core.split('.').take(3).enumerate() {
            out[idx] = part.parse::<u64>().unwrap_or(0);
        }
        out
    };

    let r = parse_triple(remote);
    let c = parse_triple(current);
    r > c
}

/// Scores a GitHub release asset for the active OS & CPU architecture.
fn score_asset_for_platform(name: &str, os: &str, arch: &str) -> i32 {
    let lower = name.to_lowercase();
    if lower.ends_with(".sig") || lower.ends_with(".txt") || lower.ends_with(".json") {
        return -1;
    }

    match os {
        "windows" => {
            let arch_ok = if arch == "aarch64" {
                lower.contains("arm64") || lower.contains("aarch64")
            } else {
                !lower.contains("arm64") && !lower.contains("aarch64")
            };
            if !arch_ok {
                return -1;
            }
            if lower.ends_with("-setup.exe") || (lower.ends_with(".exe") && lower.contains("x64")) {
                100
            } else if lower.ends_with(".exe") {
                90
            } else if lower.ends_with(".msi") {
                80
            } else {
                -1
            }
        }
        "macos" => {
            let is_arm = arch == "aarch64";
            let name_arm = lower.contains("aarch64") || lower.contains("arm64");
            if is_arm && name_arm && lower.ends_with(".dmg") {
                100
            } else if is_arm && name_arm && lower.ends_with(".app.tar.gz") {
                90
            } else if !is_arm && !name_arm && lower.ends_with(".dmg") {
                85
            } else if !is_arm && !name_arm && lower.ends_with(".app.tar.gz") {
                80
            } else {
                -1
            }
        }
        "linux" => {
            if lower.ends_with(".appimage") {
                100
            } else if lower.ends_with(".deb") {
                85
            } else if lower.ends_with(".rpm") {
                75
            } else {
                -1
            }
        }
        _ => -1,
    }
}

fn select_best_asset<'a>(
    assets: &'a [GitHubAsset],
    os: &str,
    arch: &str,
) -> Option<&'a GitHubAsset> {
    assets
        .iter()
        .filter_map(|asset| {
            if asset.size == 0 && !asset.name.to_lowercase().ends_with(".exe") {
                // Keep valid sized assets preferred
            }
            let score = score_asset_for_platform(&asset.name, os, arch);
            if score > 0 {
                Some((score, asset))
            } else {
                None
            }
        })
        .max_by_key(|(score, _)| *score)
        .map(|(_, asset)| asset)
}

/// Validates that an updater download URL only points to trusted HTTPS GitHub origins.
fn is_allowed_updater_url(raw: &str) -> bool {
    let Ok(parsed) = url::Url::parse(raw) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    matches!(
        parsed.host_str(),
        Some("github.com")
            | Some("objects.githubusercontent.com")
            | Some("release-assets.githubusercontent.com")
            | Some("raw.githubusercontent.com")
    )
}

/// Extracts matching lowercase SHA-256 hex digest for `asset_name` from a `SHA256SUMS.txt` file.
pub fn parse_sha256sums_for_asset(sums_text: &str, asset_name: &str) -> Option<String> {
    let normalized_target = asset_name.trim().to_lowercase();
    let dot_target = normalized_target.replace(' ', ".");

    for line in sums_text.lines() {
        let trimmed = line.trim();
        let Some((hash_hex, rest)) = trimmed.split_once(char::is_whitespace) else {
            continue;
        };
        let raw_file = rest.trim_start().trim_start_matches('*');
        if hash_hex.len() != 64 || !hash_hex.chars().all(|c| c.is_ascii_hexdigit()) {
            continue;
        }
        let fname = std::path::Path::new(raw_file)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(raw_file)
            .to_lowercase();

        if fname == normalized_target
            || fname == dot_target
            || fname.replace(' ', ".") == dot_target
        {
            return Some(hash_hex.to_lowercase());
        }
    }
    None
}

async fn fetch_latest_github_release(
    client: &reqwest::Client,
) -> Result<Option<GitHubRelease>, String> {
    let resp = client
        .get(REPO_RELEASES_LATEST_API)
        .header("Accept", "application/vnd.github.v3+json")
        .send()
        .await;

    match resp {
        Ok(r) if r.status().is_success() => {
            let rel: GitHubRelease = r
                .json()
                .await
                .map_err(|e| format!("Failed to parse GitHub release JSON: {}", e))?;
            if !rel.draft && !rel.prerelease {
                return Ok(Some(rel));
            }
        }
        Ok(r) if r.status().as_u16() == 404 => {
            // Fall through to recent releases list in case latest release flag is unavailable
        }
        Ok(r) => {
            tracing::warn!(status = %r.status(), "GitHub latest release API returned non-success status");
        }
        Err(e) => {
            tracing::warn!(error = %e, "GitHub latest release API request error");
        }
    }

    let list_resp = client
        .get(REPO_RELEASES_LIST_API)
        .header("Accept", "application/vnd.github.v3+json")
        .send()
        .await
        .map_err(|e| format!("Failed to reach GitHub Releases API: {}", e))?;

    if !list_resp.status().is_success() {
        return Ok(None);
    }

    let releases: Vec<GitHubRelease> = list_resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse GitHub releases list: {}", e))?;

    Ok(releases
        .into_iter()
        .find(|rel| !rel.draft && !rel.prerelease))
}

#[tauri::command]
pub async fn check_app_update_fallback(
    state: State<'_, AppState>,
) -> Result<Option<FallbackReleaseAssetInfo>, String> {
    let current_ver = env!("CARGO_PKG_VERSION");
    let os = std::env::consts::OS;
    let arch = std::env::consts::ARCH;

    if let Some(release) = fetch_latest_github_release(&state.http_client).await? {
        let clean_ver = release.tag_name.trim_start_matches('v').to_string();
        if !is_newer_semver(&clean_ver, current_ver) {
            return Ok(None);
        }

        let has_sig = release.assets.iter().any(|a| a.name.ends_with(".sig"));
        let sha256sums_url = release
            .assets
            .iter()
            .find(|a| a.name.eq_ignore_ascii_case("SHA256SUMS.txt"))
            .map(|a| a.browser_download_url.clone());

        let (installer_url, installer_name) =
            if let Some(best) = select_best_asset(&release.assets, os, arch) {
                (best.browser_download_url.clone(), best.name.clone())
            } else {
                (release.html_url.clone(), String::new())
            };

        return Ok(Some(FallbackReleaseAssetInfo {
            version: clean_ver,
            notes: release.body,
            published_at: release.published_at,
            release_url: release.html_url,
            installer_url,
            installer_name,
            sha256sums_url,
            has_minisign_signature: has_sig,
        }));
    }

    // Secondary fallback: static latest.json on main branch
    let manifest_resp = state
        .http_client
        .get(RAW_MANIFEST_URL)
        .send()
        .await
        .map_err(|e| format!("Failed to contact update server: {}", e))?;

    if !manifest_resp.status().is_success() {
        return Err(format!(
            "Release endpoint returned HTTP {}",
            manifest_resp.status().as_u16()
        ));
    }

    let json: serde_json::Value = manifest_resp
        .json()
        .await
        .map_err(|e| format!("Invalid update manifest JSON: {}", e))?;

    let remote_ver = json["version"]
        .as_str()
        .unwrap_or("")
        .trim_start_matches('v')
        .to_string();
    if remote_ver.is_empty() || !is_newer_semver(&remote_ver, current_ver) {
        return Ok(None);
    }

    let platform_key = match (os, arch) {
        ("windows", "aarch64") => "windows-aarch64",
        ("windows", _) => "windows-x86_64",
        ("macos", "aarch64") => "darwin-aarch64",
        ("macos", _) => "darwin-x86_64",
        ("linux", "aarch64") => "linux-aarch64",
        _ => "linux-x86_64",
    };

    let plat = &json["platforms"][platform_key];
    let installer_url = plat["url"]
        .as_str()
        .unwrap_or("https://github.com/sanjay-m6/Infinity-Researcher/releases/latest")
        .to_string();
    let installer_name = url::Url::parse(&installer_url)
        .ok()
        .and_then(|u| {
            u.path_segments()
                .and_then(|mut s| s.next_back().map(str::to_string))
        })
        .unwrap_or_default();

    Ok(Some(FallbackReleaseAssetInfo {
        version: remote_ver,
        notes: json["notes"].as_str().map(str::to_string),
        published_at: json["pub_date"].as_str().map(str::to_string),
        release_url: "https://github.com/sanjay-m6/Infinity-Researcher/releases/latest".to_string(),
        installer_url,
        installer_name,
        sha256sums_url: None,
        has_minisign_signature: !plat["signature"].as_str().unwrap_or("").is_empty(),
    }))
}

/// Downloads an official GitHub Release installer in-app, verifies SHA-256 if available, and opens it.
#[tauri::command]
pub async fn download_and_launch_update_installer(
    app: AppHandle,
    state: State<'_, AppState>,
    installer_url: String,
    installer_name: String,
    sha256sums_url: Option<String>,
) -> Result<DownloadedInstallerResult, String> {
    if !is_allowed_updater_url(&installer_url) {
        return Err("Blocked updater download from unverified origin.".to_string());
    }

    let updates_dir = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| crate::platform::default_app_data_dir())
        .join("updates");
    tokio::fs::create_dir_all(&updates_dir)
        .await
        .map_err(|e| format!("Failed to create updates cache directory: {}", e))?;

    let safe_name: String = installer_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let file_name = if safe_name.is_empty() {
        "Infinity.Researcher.installer".to_string()
    } else {
        safe_name
    };

    let final_path: PathBuf = updates_dir.join(&file_name);
    let part_path: PathBuf = updates_dir.join(format!("{}.part", file_name));

    let resp = state
        .http_client
        .get(&installer_url)
        .send()
        .await
        .map_err(|e| format!("Download request failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Installer download failed with HTTP {}",
            resp.status().as_u16()
        ));
    }

    let total = resp.content_length().unwrap_or(0);
    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 0;
    let mut hasher = Sha256::new();
    let mut file = tokio::fs::File::create(&part_path)
        .await
        .map_err(|e| format!("Failed creating staging file: {}", e))?;

    let _ = app.emit(
        "app-updater:progress",
        UpdateDownloadProgressPayload {
            downloaded: 0,
            total,
            percentage: 0,
        },
    );

    let mut stream = resp.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("Interrupted update stream: {}", e))?;
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("Failed writing update chunk: {}", e))?;
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        let pct = if total > 0 {
            ((downloaded.saturating_mul(100)) / total).min(100) as u8
        } else {
            0
        };
        if pct != last_pct || downloaded == total {
            last_pct = pct;
            let _ = app.emit(
                "app-updater:progress",
                UpdateDownloadProgressPayload {
                    downloaded,
                    total,
                    percentage: pct,
                },
            );
        }
    }

    file.flush()
        .await
        .map_err(|e| format!("Failed flushing installer file: {}", e))?;
    drop(file);

    let computed_sha256 = format!("{:x}", hasher.finalize());
    let mut sha256_verified = false;

    if let Some(sums_url) = sha256sums_url.filter(|u| is_allowed_updater_url(u)) {
        if let Ok(sums_resp) = state.http_client.get(&sums_url).send().await {
            if sums_resp.status().is_success() {
                if let Ok(text) = sums_resp.text().await {
                    if let Some(expected_hash) = parse_sha256sums_for_asset(&text, &installer_name)
                    {
                        if expected_hash != computed_sha256 {
                            let _ = tokio::fs::remove_file(&part_path).await;
                            return Err(format!(
                                "Downloaded installer SHA-256 verification failed (expected {}, got {}).",
                                expected_hash, computed_sha256
                            ));
                        }
                        sha256_verified = true;
                    }
                }
            }
        }
    }

    if final_path.exists() {
        let _ = tokio::fs::remove_file(&final_path).await;
    }
    tokio::fs::rename(&part_path, &final_path)
        .await
        .map_err(|e| format!("Failed staging downloaded installer: {}", e))?;

    let _ = app.emit(
        "app-updater:progress",
        UpdateDownloadProgressPayload {
            downloaded,
            total: total.max(downloaded),
            percentage: 100,
        },
    );

    let path_str = final_path.to_string_lossy().to_string();
    let launched = app.opener().open_path(&path_str, None::<&str>).is_ok();

    Ok(DownloadedInstallerResult {
        file_path: path_str,
        sha256: computed_sha256,
        sha256_verified,
        launched,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_cleanly() {
        assert!(is_newer_semver("0.2.0", "0.1.2"));
        assert!(is_newer_semver("v1.0.0", "0.9.9"));
        assert!(!is_newer_semver("v0.2.0", "0.2.0"));
        assert!(!is_newer_semver("0.1.9", "0.2.0"));
    }

    #[test]
    fn selects_windows_setup_exe_over_msi_and_ignores_signatures() {
        let assets = vec![
            GitHubAsset {
                name: "Infinity.Researcher_0.2.0_x64_en-US.msi".into(),
                browser_download_url: "https://example.com/msi".into(),
                size: 100,
            },
            GitHubAsset {
                name: "Infinity.Researcher_0.2.0_x64-setup.exe".into(),
                browser_download_url: "https://example.com/exe".into(),
                size: 100,
            },
            GitHubAsset {
                name: "SHA256SUMS.txt".into(),
                browser_download_url: "https://example.com/sums".into(),
                size: 50,
            },
        ];

        let chosen = select_best_asset(&assets, "windows", "x86_64").unwrap();
        assert_eq!(chosen.name, "Infinity.Researcher_0.2.0_x64-setup.exe");
    }

    #[test]
    fn parses_sha256sums_even_with_space_vs_dot_normalization() {
        let sums = "deadbeef0123456789abcdef0123456789abcdef0123456789abcdef01234567  nsis/Infinity Researcher_0.2.0_x64-setup.exe\n";
        let matched =
            parse_sha256sums_for_asset(sums, "Infinity.Researcher_0.2.0_x64-setup.exe").unwrap();
        assert_eq!(
            matched,
            "deadbeef0123456789abcdef0123456789abcdef0123456789abcdef01234567"
        );
    }

    #[test]
    fn enforces_allowed_https_github_origins() {
        assert!(is_allowed_updater_url(
            "https://github.com/sanjay-m6/Infinity-Researcher/releases/download/v0.2.0/setup.exe"
        ));
        assert!(is_allowed_updater_url(
            "https://objects.githubusercontent.com/github-production-release-asset/123"
        ));
        assert!(!is_allowed_updater_url("http://github.com/setup.exe"));
        assert!(!is_allowed_updater_url(
            "https://evil.example.com/setup.exe"
        ));
    }
}
