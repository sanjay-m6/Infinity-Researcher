//! Cross-platform cancellable subprocess execution with piped stdout/stderr, timeout,
//! and clean child process termination without platform-unsafe hooks like `libc::prctl`.

use std::process::Stdio;
use std::time::Duration;

use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio_util::sync::CancellationToken;

/// Captured execution outcome of a background child process.
#[derive(Debug, Clone)]
pub struct CancellableProcessOutput {
    pub exit_code: Option<i32>,
    pub success: bool,
    pub timed_out: bool,
    pub cancelled: bool,
    pub stdout: String,
    pub stderr: String,
}

/// Spawns `cmd` with piped stdout/stderr, `CREATE_NO_WINDOW` on Windows, concurrent pipe draining,
/// bounded `timeout`, and immediate `child.kill()` upon cancellation or timeout.
pub async fn run_cancellable_command(
    mut cmd: Command,
    timeout: Duration,
    cancel: &CancellationToken,
) -> Result<CancellableProcessOutput, std::io::Error> {
    cmd.stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    crate::platform::configure_background_process(cmd.as_std_mut());

    let mut child = cmd.spawn()?;
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let stdout_task = tokio::spawn(async move {
        let mut buf = Vec::new();
        if let Some(mut reader) = stdout_pipe {
            let _ = reader.read_to_end(&mut buf).await;
        }
        buf
    });
    let stderr_task = tokio::spawn(async move {
        let mut buf = Vec::new();
        if let Some(mut reader) = stderr_pipe {
            let _ = reader.read_to_end(&mut buf).await;
        }
        buf
    });

    let (status_opt, timed_out, cancelled) = tokio::select! {
        _ = cancel.cancelled() => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            (None, false, true)
        }
        _ = tokio::time::sleep(timeout) => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            (None, true, false)
        }
        res = child.wait() => {
            let status = res?;
            (Some(status), false, false)
        }
    };

    let stdout_bytes = stdout_task.await.unwrap_or_default();
    let stderr_bytes = stderr_task.await.unwrap_or_default();

    Ok(CancellableProcessOutput {
        exit_code: status_opt.and_then(|s| s.code()),
        success: status_opt.is_some_and(|s| s.success()) && !timed_out && !cancelled,
        timed_out,
        cancelled,
        stdout: String::from_utf8_lossy(&stdout_bytes).to_string(),
        stderr: String::from_utf8_lossy(&stderr_bytes).to_string(),
    })
}
