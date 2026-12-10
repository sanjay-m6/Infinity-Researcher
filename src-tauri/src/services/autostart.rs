//! Cross-platform Launch-at-Startup (Auto-Start) integration.
//!
//! Uses OS-native per-user startup mechanisms with zero shell invocations:
//! - Windows: `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
//! - macOS: `~/Library/LaunchAgents/com.infinitywebtechnology.infinityresearcher.plist`
//! - Linux: `~/.config/autostart/infinity-researcher.desktop`

use std::path::Path;

use crate::errors::AppError;

pub const AUTOSTART_ARG: &str = "--autostart";
pub const WINDOWS_RUN_VALUE_NAME: &str = "InfinityResearcher";
pub const MACOS_LAUNCH_AGENT_LABEL: &str = "com.infinitywebtechnology.infinityresearcher";
pub const LINUX_DESKTOP_ENTRY_NAME: &str = "infinity-researcher.desktop";

/// Formats the quoted executable command line used by Windows Run / XDG desktop entries.
pub fn format_autostart_command(exe_path: &Path) -> String {
    let raw = exe_path.to_string_lossy();
    format!("\"{}\" {}", raw, AUTOSTART_ARG)
}

/// Builds the macOS LaunchAgent `.plist` XML payload with XML-escaped executable path.
pub fn build_macos_plist(exe_path: &Path) -> String {
    let escaped_path = exe_path
        .to_string_lossy()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");

    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>{path}</string>
    <string>{arg}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <false/>
</dict>
</plist>
"#,
        label = MACOS_LAUNCH_AGENT_LABEL,
        path = escaped_path,
        arg = AUTOSTART_ARG,
    )
}

/// Builds the Linux XDG `.desktop` autostart entry.
pub fn build_linux_desktop_entry(exe_path: &Path) -> String {
    let exec_cmd = format_autostart_command(exe_path);
    format!(
        "[Desktop Entry]\n\
         Type=Application\n\
         Version=1.0\n\
         Name=Infinity Researcher\n\
         Comment=Local-First AI Research Workspace\n\
         Exec={exec}\n\
         Terminal=false\n\
         Categories=Education;Science;\n\
         X-GNOME-Autostart-enabled=true\n",
        exec = exec_cmd,
    )
}

pub struct AutoStartService;

impl AutoStartService {
    /// Returns true if OS auto-start is supported on the current host.
    pub fn is_supported() -> bool {
        cfg!(any(
            target_os = "windows",
            target_os = "macos",
            target_os = "linux"
        ))
    }

    /// Queries the operating system for whether Infinity Researcher is registered for startup.
    pub fn is_enabled() -> Result<bool, AppError> {
        #[cfg(target_os = "windows")]
        {
            use winreg::enums::HKEY_CURRENT_USER;
            use winreg::RegKey;

            let hkcu = RegKey::predef(HKEY_CURRENT_USER);
            let Ok(run_key) = hkcu.open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
            else {
                return Ok(false);
            };
            let val: Result<String, _> = run_key.get_value(WINDOWS_RUN_VALUE_NAME);
            Ok(val.map(|v| !v.trim().is_empty()).unwrap_or(false))
        }

        #[cfg(target_os = "macos")]
        {
            let plist_path = Self::macos_plist_path()?;
            Ok(plist_path.exists())
        }

        #[cfg(target_os = "linux")]
        {
            let desktop_path = Self::linux_desktop_path()?;
            Ok(desktop_path.exists())
        }

        #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
        {
            Ok(false)
        }
    }

    /// Enables or disables launch-at-startup using the OS native per-user registration mechanism.
    pub fn set_enabled(enabled: bool) -> Result<bool, AppError> {
        #[cfg(target_os = "windows")]
        {
            use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
            use winreg::RegKey;

            let hkcu = RegKey::predef(HKEY_CURRENT_USER);
            if enabled {
                let exe_path = std::env::current_exe().map_err(|e| {
                    AppError::Internal(format!("Unable to resolve executable path: {}", e))
                })?;
                let (run_key, _) = hkcu
                    .create_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Run")
                    .map_err(|e| {
                        AppError::Config(format!("Failed to open Windows Run registry key: {}", e))
                    })?;
                let cmd = format_autostart_command(&exe_path);
                run_key
                    .set_value(WINDOWS_RUN_VALUE_NAME, &cmd)
                    .map_err(|e| {
                        AppError::Config(format!("Failed to write startup registry value: {}", e))
                    })?;
                Ok(true)
            } else {
                if let Ok(run_key) = hkcu.open_subkey_with_flags(
                    "Software\\Microsoft\\Windows\\CurrentVersion\\Run",
                    KEY_SET_VALUE,
                ) {
                    let _ = run_key.delete_value(WINDOWS_RUN_VALUE_NAME);
                }
                Ok(false)
            }
        }

        #[cfg(target_os = "macos")]
        {
            let plist_path = Self::macos_plist_path()?;
            if enabled {
                let exe_path = std::env::current_exe().map_err(|e| {
                    AppError::Internal(format!("Unable to resolve executable path: {}", e))
                })?;
                if let Some(parent) = plist_path.parent() {
                    std::fs::create_dir_all(parent).map_err(|e| {
                        AppError::Storage(format!("Failed to create LaunchAgents directory: {}", e))
                    })?;
                }
                let content = build_macos_plist(&exe_path);
                std::fs::write(&plist_path, content).map_err(|e| {
                    AppError::Storage(format!("Failed to write LaunchAgent plist: {}", e))
                })?;
                Ok(true)
            } else {
                if plist_path.exists() {
                    std::fs::remove_file(&plist_path).map_err(|e| {
                        AppError::Storage(format!("Failed to remove LaunchAgent plist: {}", e))
                    })?;
                }
                Ok(false)
            }
        }

        #[cfg(target_os = "linux")]
        {
            let desktop_path = Self::linux_desktop_path()?;
            if enabled {
                let exe_path = std::env::current_exe().map_err(|e| {
                    AppError::Internal(format!("Unable to resolve executable path: {}", e))
                })?;
                if let Some(parent) = desktop_path.parent() {
                    std::fs::create_dir_all(parent).map_err(|e| {
                        AppError::Storage(format!(
                            "Failed to create XDG autostart directory: {}",
                            e
                        ))
                    })?;
                }
                let content = build_linux_desktop_entry(&exe_path);
                std::fs::write(&desktop_path, content).map_err(|e| {
                    AppError::Storage(format!("Failed to write autostart desktop entry: {}", e))
                })?;
                Ok(true)
            } else {
                if desktop_path.exists() {
                    std::fs::remove_file(&desktop_path).map_err(|e| {
                        AppError::Storage(format!(
                            "Failed to remove autostart desktop entry: {}",
                            e
                        ))
                    })?;
                }
                Ok(false)
            }
        }

        #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
        {
            let _ = enabled;
            Err(AppError::Config(
                "Auto-start is unsupported on this platform.".to_string(),
            ))
        }
    }

    #[cfg(target_os = "macos")]
    fn macos_plist_path() -> Result<std::path::PathBuf, AppError> {
        let home = dirs::home_dir().ok_or_else(|| {
            AppError::Config("Unable to locate user home directory for LaunchAgents.".to_string())
        })?;
        Ok(home
            .join("Library")
            .join("LaunchAgents")
            .join(format!("{}.plist", MACOS_LAUNCH_AGENT_LABEL)))
    }

    #[cfg(target_os = "linux")]
    fn linux_desktop_path() -> Result<std::path::PathBuf, AppError> {
        let config_dir = dirs::config_dir().ok_or_else(|| {
            AppError::Config("Unable to locate user config directory for autostart.".to_string())
        })?;
        Ok(config_dir.join("autostart").join(LINUX_DESKTOP_ENTRY_NAME))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn formats_autostart_command_with_quotes_and_flag() {
        let path = PathBuf::from(r"C:\Program Files\Infinity Researcher\Infinity Researcher.exe");
        let cmd = format_autostart_command(&path);
        assert_eq!(
            cmd,
            r#""C:\Program Files\Infinity Researcher\Infinity Researcher.exe" --autostart"#
        );
    }

    #[test]
    fn builds_valid_macos_plist_and_escapes_xml() {
        let path = PathBuf::from("/Applications/Infinity & Co/Infinity Researcher");
        let plist = build_macos_plist(&path);
        assert!(plist.contains("<key>RunAtLoad</key>"));
        assert!(plist.contains("<true/>"));
        assert!(plist.contains("Infinity &amp; Co"));
        assert!(plist.contains("<string>--autostart</string>"));
    }

    #[test]
    fn builds_valid_linux_desktop_entry() {
        let path = PathBuf::from("/usr/bin/infinity-researcher");
        let entry = build_linux_desktop_entry(&path);
        assert!(entry.contains("[Desktop Entry]"));
        assert!(entry.contains("Exec=\"/usr/bin/infinity-researcher\" --autostart"));
        assert!(entry.contains("X-GNOME-Autostart-enabled=true"));
    }
}
