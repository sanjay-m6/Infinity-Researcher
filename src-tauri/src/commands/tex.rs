//! Tauri IPC commands for the built-in fast TeX/LaTeX compiler.

use std::sync::{LazyLock, Mutex};

use tokio_util::sync::CancellationToken;

use crate::services::tex_compiler::{
    check_tex_environment as service_check_tex_env, compile_tex_document as service_compile_tex,
    TexCompileRequest, TexCompileResult, TexEngineInfo,
};

static ACTIVE_TEX_CANCEL: LazyLock<Mutex<Option<CancellationToken>>> =
    LazyLock::new(|| Mutex::new(None));

#[tauri::command]
pub async fn check_tex_environment() -> Result<TexEngineInfo, String> {
    Ok(service_check_tex_env().await)
}

#[tauri::command]
pub async fn compile_tex_document(request: TexCompileRequest) -> Result<TexCompileResult, String> {
    let token = CancellationToken::new();
    {
        let mut guard = ACTIVE_TEX_CANCEL
            .lock()
            .map_err(|_| "TeX cancellation lock poisoned".to_string())?;
        if let Some(prev) = guard.take() {
            prev.cancel();
        }
        *guard = Some(token.clone());
    }

    service_compile_tex(request, &token).await
}

#[tauri::command]
pub async fn cancel_tex_compile() -> Result<(), String> {
    let mut guard = ACTIVE_TEX_CANCEL
        .lock()
        .map_err(|_| "TeX cancellation lock poisoned".to_string())?;
    if let Some(token) = guard.take() {
        token.cancel();
    }
    Ok(())
}

#[tauri::command]
pub async fn export_tex_pdf(
    source_pdf_path: String,
    destination_path: String,
) -> Result<String, String> {
    let src = std::path::Path::new(&source_pdf_path);
    if !src.exists() {
        return Err("Compiled PDF not found. Please compile the document first.".to_string());
    }
    std::fs::copy(src, &destination_path)
        .map_err(|e| format!("Failed to export PDF to {destination_path}: {e}"))?;
    Ok(destination_path)
}
