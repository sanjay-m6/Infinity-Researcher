//! Unified multimodal LLM routing client supporting both Google Gemini (Vertex AI + API Key)
//! and OpenAI (`gpt-*`, `o1*`, `o3*`, `o4*`), with WebSearchAdapter fallback, PDF handling,
//! Gemini/OpenAI image generation, exponential backoff retries, and instant HTTP 400 abort.

use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use thiserror::Error;
use tokio_util::sync::CancellationToken;

use crate::domain::paper_orchestra::{AspectRatio, OrchestratorSettings};
use crate::services::{pdf_render, web_search::WebSearchAdapter};

/// Inline raster image payload passed to multimodal VLMs.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImageInput {
    pub mime_type: String,
    pub base64_data: String,
}

impl ImageInput {
    /// Loads an image file from disk and detects MIME type from extension.
    pub async fn from_path(path: &Path) -> Result<Self, std::io::Error> {
        let bytes = tokio::fs::read(path).await?;
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(str::to_ascii_lowercase)
            .unwrap_or_default();
        let mime_type = match ext.as_str() {
            "png" => "image/png",
            "webp" => "image/webp",
            "gif" => "image/gif",
            _ => "image/jpeg",
        }
        .to_string();
        Ok(Self {
            mime_type,
            base64_data: STANDARD.encode(bytes),
        })
    }
}

/// Generated image returned by `LlmClient::generate_image`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GeneratedImage {
    pub mime_type: String,
    pub bytes: Vec<u8>,
    pub base64_data: String,
}

/// Errors returned by `LlmClient` adapters.
#[derive(Debug, Error)]
pub enum LlmError {
    #[error("LLM request cancelled")]
    Cancelled,
    #[error("Missing credentials for provider `{provider}`: {details}")]
    MissingCredentials {
        provider: &'static str,
        details: String,
    },
    #[error("Non-retryable client error (HTTP {status}): {body}")]
    NonRetryableClientError { status: u16, body: String },
    #[error("LLM request failed after {attempts} attempts: {last_error}")]
    RetriesExhausted { attempts: usize, last_error: String },
    #[error("Invalid provider response payload: {0}")]
    MalformedResponse(String),
    #[error("Failed reading input asset: {0}")]
    AssetIo(String),
}

/// Unified asynchronous trait routing every agent and autorater through Gemini or OpenAI.
#[async_trait]
pub trait LlmClient: Send + Sync {
    async fn generate_text(
        &self,
        model: &str,
        system: Option<&str>,
        prompt: &str,
        temperature: f32,
        cancel: &CancellationToken,
    ) -> Result<String, LlmError>;

    async fn generate_with_search(
        &self,
        model: &str,
        system: Option<&str>,
        prompt: &str,
        search_query_hint: &str,
        cutoff_date: &str,
        temperature: f32,
        cancel: &CancellationToken,
    ) -> Result<String, LlmError>;

    async fn generate_with_images(
        &self,
        model: &str,
        system: Option<&str>,
        prompt: &str,
        images: &[ImageInput],
        temperature: f32,
        cancel: &CancellationToken,
    ) -> Result<String, LlmError>;

    async fn generate_with_pdf(
        &self,
        model: &str,
        system: Option<&str>,
        prompt: &str,
        pdf_path: &Path,
        temperature: f32,
        multimodal_vision: bool,
        cancel: &CancellationToken,
    ) -> Result<String, LlmError>;

    async fn generate_with_two_pdfs(
        &self,
        model: &str,
        system: Option<&str>,
        prompt: &str,
        pdf_a_path: &Path,
        pdf_b_path: &Path,
        temperature: f32,
        cancel: &CancellationToken,
    ) -> Result<String, LlmError>;

    async fn generate_image(
        &self,
        model: &str,
        prompt: &str,
        aspect_ratio: AspectRatio,
        cancel: &CancellationToken,
    ) -> Result<GeneratedImage, LlmError>;
}

/// Provider kind derived from model identifier.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LlmProviderKind {
    Gemini,
    OpenAi,
}

impl LlmProviderKind {
    /// Routes OpenAI identifiers (`gpt-*`, `o1*`, `o3*`, `o4*`, `chatgpt-*`) vs Gemini models.
    #[must_use]
    pub fn from_model(model: &str) -> Self {
        let lower = model.trim().to_ascii_lowercase();
        if lower.starts_with("gpt")
            || lower.starts_with("o1")
            || lower.starts_with("o3")
            || lower.starts_with("o4")
            || lower.starts_with("chatgpt")
            || lower.starts_with("dall-e")
        {
            Self::OpenAi
        } else {
            Self::Gemini
        }
    }

    #[must_use]
    pub fn is_openai_reasoning(model: &str) -> bool {
        let lower = model.trim().to_ascii_lowercase();
        lower.starts_with("o1") || lower.starts_with("o3") || lower.starts_with("o4")
    }
}

/// Explicit provider endpoint and credential override for a configured model.
#[derive(Debug, Clone)]
pub struct ProviderModelRoute {
    pub provider_id: String,
    pub endpoint_url: String,
    pub api_key: Option<String>,
    pub is_local: bool,
    pub is_gemini: bool,
}

/// Production HTTP client supporting Vertex AI, Gemini Developer API, OpenAI,
/// configured OpenAI-compatible AI Hub providers, and WebSearch fallback.
#[derive(Debug, Clone)]
pub struct DefaultLlmClient {
    http: Client,
    gemini_api_key: Option<String>,
    vertex_project: Option<String>,
    vertex_location: Option<String>,
    vertex_access_token: Option<String>,
    openai_api_key: Option<String>,
    gemini_base_url: String,
    vertex_base_url_override: Option<String>,
    openai_base_url: String,
    pdftoppm_override: Option<String>,
    web_search: WebSearchAdapter,
    retry_base_delay: Duration,
    model_routes: HashMap<String, ProviderModelRoute>,
}

impl DefaultLlmClient {
    /// Constructs a unified LLM client from `OrchestratorSettings` + process environment.
    #[must_use]
    pub fn from_settings(settings: &OrchestratorSettings) -> Self {
        let pick = |opt: &Option<String>, env_key: &str| {
            opt.clone()
                .filter(|s| !s.trim().is_empty())
                .or_else(|| std::env::var(env_key).ok().filter(|s| !s.trim().is_empty()))
        };

        Self {
            http: Client::new(),
            gemini_api_key: pick(&settings.gemini_api_key, "GEMINI_API_KEY"),
            vertex_project: pick(&settings.vertex_ai_project, "VERTEX_AI_PROJECT"),
            vertex_location: pick(&settings.vertex_ai_location, "VERTEX_AI_LOCATION"),
            vertex_access_token: pick(&settings.vertex_ai_access_token, "VERTEX_AI_ACCESS_TOKEN"),
            openai_api_key: pick(&settings.openai_api_key, "OPENAI_API_KEY"),
            gemini_base_url: "https://generativelanguage.googleapis.com/v1beta".to_string(),
            vertex_base_url_override: None,
            openai_base_url: pick(&settings.openai_base_url, "OPENAI_BASE_URL")
                .unwrap_or_else(|| "https://api.openai.com/v1".to_string()),
            pdftoppm_override: settings.pdftoppm_executable.clone(),
            web_search: WebSearchAdapter::from_settings(settings),
            retry_base_delay: Duration::from_secs(5),
            model_routes: HashMap::new(),
        }
    }

    /// Attaches fallback Gemini/OpenAI credentials resolved from AI Hub when absent in `OrchestratorSettings`.
    #[must_use]
    pub fn with_fallback_keys(
        mut self,
        gemini_api_key: Option<String>,
        openai_api_key: Option<String>,
    ) -> Self {
        if self
            .gemini_api_key
            .as_deref()
            .is_none_or(|k| k.trim().is_empty())
        {
            self.gemini_api_key = gemini_api_key.filter(|k| !k.trim().is_empty());
        }
        if self
            .openai_api_key
            .as_deref()
            .is_none_or(|k| k.trim().is_empty())
        {
            self.openai_api_key = openai_api_key.filter(|k| !k.trim().is_empty());
        }
        self
    }

    /// Registers explicit per-model endpoint/credential routes resolved from AI Hub providers.
    #[must_use]
    pub fn with_provider_routes(mut self, routes: HashMap<String, ProviderModelRoute>) -> Self {
        self.model_routes = routes;
        self
    }

    fn resolve_custom_openai_route(&self, model: &str) -> Option<&ProviderModelRoute> {
        let route = self.model_routes.get(model.trim())?;
        if route.is_gemini {
            None
        } else {
            Some(route)
        }
    }

    /// Overrides base URLs and retry delay (used by `wiremock` integration tests).
    #[must_use]
    pub fn with_test_overrides(
        mut self,
        gemini_base_url: Option<String>,
        openai_base_url: Option<String>,
        retry_base_delay: Duration,
        web_search: Option<WebSearchAdapter>,
    ) -> Self {
        if let Some(u) = gemini_base_url {
            self.gemini_base_url = u.trim_end_matches('/').to_string();
        }
        if let Some(u) = openai_base_url {
            self.openai_base_url = u.trim_end_matches('/').to_string();
        }
        self.retry_base_delay = retry_base_delay;
        if let Some(ws) = web_search {
            self.web_search = ws;
        }
        self
    }

    fn use_vertex(&self) -> Option<(&str, &str)> {
        match (&self.vertex_project, &self.vertex_location) {
            (Some(p), Some(l)) if !p.is_empty() && !l.is_empty() => Some((p.as_str(), l.as_str())),
            _ => None,
        }
    }

    async fn resolve_vertex_token(&self) -> Result<String, LlmError> {
        if let Some(tok) = &self.vertex_access_token {
            if !tok.trim().is_empty() {
                return Ok(tok.clone());
            }
        }
        // Fallback: try `gcloud auth print-access-token` without blocking forever
        if let Some(gcloud) = crate::platform::find_in_system_path("gcloud") {
            let mut cmd = tokio::process::Command::new(gcloud);
            cmd.args(["auth", "print-access-token"]);
            crate::platform::configure_background_process(cmd.as_std_mut());
            if let Ok(out) = cmd.output().await {
                if out.status.success() {
                    let token = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if !token.is_empty() {
                        return Ok(token);
                    }
                }
            }
        }
        Err(LlmError::MissingCredentials {
            provider: "Vertex AI",
            details: "Set VERTEX_AI_ACCESS_TOKEN (or authenticate gcloud CLI).".to_string(),
        })
    }

    async fn send_with_retries<F, Fut>(
        &self,
        cancel: &CancellationToken,
        op_builder: F,
    ) -> Result<Value, LlmError>
    where
        F: Fn() -> Fut,
        Fut: std::future::Future<Output = Result<reqwest::Response, reqwest::Error>>,
    {
        let mut last_err = String::new();
        for attempt in 0..5usize {
            if cancel.is_cancelled() {
                return Err(LlmError::Cancelled);
            }
            if attempt > 0 {
                let mult = 1u32 << (attempt - 1);
                let delay = self.retry_base_delay.saturating_mul(mult);
                tokio::select! {
                    _ = cancel.cancelled() => return Err(LlmError::Cancelled),
                    _ = tokio::time::sleep(delay) => {}
                }
            }

            let resp_res = tokio::select! {
                _ = cancel.cancelled() => return Err(LlmError::Cancelled),
                res = op_builder() => res,
            };

            match resp_res {
                Ok(resp) => {
                    let status = resp.status().as_u16();
                    let text = resp.text().await.unwrap_or_default();
                    if (200..300).contains(&status) {
                        return serde_json::from_str::<Value>(&text)
                            .map_err(|e| LlmError::MalformedResponse(format!("{e}: {text}")));
                    }

                    // Immediate abort without retrying on HTTP 400 or token/argument limit errors
                    if status == 400
                        || text.contains("maximum number of tokens allowed")
                        || text.contains("INVALID_ARGUMENT")
                    {
                        return Err(LlmError::NonRetryableClientError { status, body: text });
                    }

                    last_err = format!("HTTP {status}: {text}");
                }
                Err(e) => {
                    last_err = format!("Transport error: {e}");
                }
            }
        }

        Err(LlmError::RetriesExhausted {
            attempts: 5,
            last_error: last_err,
        })
    }

    async fn call_gemini(
        &self,
        model: &str,
        system: Option<&str>,
        parts: Vec<Value>,
        temperature: Option<f32>,
        use_google_search: bool,
        image_aspect_ratio: Option<AspectRatio>,
        cancel: &CancellationToken,
    ) -> Result<Value, LlmError> {
        let model_clean = model.trim().trim_start_matches("models/");
        let mut body = serde_json::Map::new();
        body.insert(
            "contents".to_string(),
            json!([{ "role": "user", "parts": parts }]),
        );
        if let Some(sys) = system.map(str::trim).filter(|s| !s.is_empty()) {
            body.insert(
                "systemInstruction".to_string(),
                json!({ "parts": [{ "text": sys }] }),
            );
        }

        let mut gen_cfg = serde_json::Map::new();
        if let Some(t) = temperature {
            gen_cfg.insert("temperature".to_string(), json!(t));
        }
        if let Some(ratio) = image_aspect_ratio {
            gen_cfg.insert("responseModalities".to_string(), json!(["IMAGE"]));
            gen_cfg.insert(
                "imageConfig".to_string(),
                json!({
                    "aspectRatio": ratio.as_str(),
                    "imageSize": "1K"
                }),
            );
        }
        if !gen_cfg.is_empty() {
            body.insert("generationConfig".to_string(), Value::Object(gen_cfg));
        }

        if use_google_search {
            body.insert("tools".to_string(), json!([{ "google_search": {} }]));
        }

        let payload = Value::Object(body);

        // Vertex AI takes precedence if VERTEX_AI_PROJECT + VERTEX_AI_LOCATION are configured
        if let Some((project, location)) = self.use_vertex() {
            let token = self.resolve_vertex_token().await?;
            let base = self
                .vertex_base_url_override
                .clone()
                .unwrap_or_else(|| format!("https://{location}-aiplatform.googleapis.com/v1"));
            let url = format!(
                "{base}/projects/{project}/locations/{location}/publishers/google/models/{model_clean}:generateContent"
            );
            return self
                .send_with_retries(cancel, || {
                    self.http
                        .post(&url)
                        .bearer_auth(&token)
                        .json(&payload)
                        .timeout(Duration::from_secs(180))
                        .send()
                })
                .await;
        }

        let api_key = self
            .gemini_api_key
            .as_deref()
            .filter(|k| !k.trim().is_empty())
            .ok_or_else(|| LlmError::MissingCredentials {
                provider: "Gemini",
                details: "Set GEMINI_API_KEY or configure Vertex AI project + location."
                    .to_string(),
            })?;

        let url = format!(
            "{}/models/{model_clean}:generateContent",
            self.gemini_base_url
        );
        self.send_with_retries(cancel, || {
            self.http
                .post(&url)
                .header("x-goog-api-key", api_key)
                .json(&payload)
                .timeout(Duration::from_secs(180))
                .send()
        })
        .await
    }

    async fn call_openai_chat(
        &self,
        model: &str,
        system: Option<&str>,
        user_content: Value,
        temperature: f32,
        cancel: &CancellationToken,
    ) -> Result<String, LlmError> {
        if let Some(route) = self.resolve_custom_openai_route(model) {
            return self
                .call_openai_chat_at(
                    &route.endpoint_url,
                    route.api_key.as_deref(),
                    route.is_local,
                    &route.provider_id,
                    model,
                    system,
                    user_content,
                    temperature,
                    cancel,
                )
                .await;
        }
        self.call_openai_chat_at(
            &self.openai_base_url,
            self.openai_api_key.as_deref(),
            false,
            "OpenAI",
            model,
            system,
            user_content,
            temperature,
            cancel,
        )
        .await
    }

    async fn call_openai_chat_at(
        &self,
        endpoint_url: &str,
        api_key_opt: Option<&str>,
        allow_empty_key: bool,
        provider_label: &str,
        model: &str,
        system: Option<&str>,
        user_content: Value,
        temperature: f32,
        cancel: &CancellationToken,
    ) -> Result<String, LlmError> {
        let clean_key = api_key_opt.map(str::trim).filter(|k| !k.is_empty());
        if !allow_empty_key && clean_key.is_none() {
            return Err(LlmError::MissingCredentials {
                provider: "OpenAI-Compatible",
                details: format!(
                    "Set API key for provider `{provider_label}` in AI Hub or Paper Synthesis API Keys."
                ),
            });
        }

        let is_reasoning = LlmProviderKind::is_openai_reasoning(model);
        let mut messages = Vec::new();
        if let Some(sys) = system.map(str::trim).filter(|s| !s.is_empty()) {
            let role = if is_reasoning { "developer" } else { "system" };
            messages.push(json!({ "role": role, "content": sys }));
        }
        messages.push(json!({ "role": "user", "content": user_content }));

        let mut body = serde_json::Map::new();
        body.insert("model".to_string(), json!(model));
        body.insert("messages".to_string(), Value::Array(messages));
        if !is_reasoning {
            body.insert("temperature".to_string(), json!(temperature));
        }

        let payload = Value::Object(body);
        let url = normalize_openai_chat_url(endpoint_url);

        let resp_json = self
            .send_with_retries(cancel, || {
                let mut req = self.http.post(&url);
                if let Some(key) = clean_key {
                    req = req.bearer_auth(key);
                }
                req.json(&payload).timeout(Duration::from_secs(180)).send()
            })
            .await?;

        extract_openai_text(&resp_json)
    }
}

fn normalize_openai_chat_url(endpoint_url: &str) -> String {
    let trimmed = endpoint_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/chat/completions") {
        trimmed.to_string()
    } else if trimmed == "http://127.0.0.1:11434" || trimmed == "http://localhost:11434" {
        format!("{trimmed}/v1/chat/completions")
    } else {
        format!("{trimmed}/chat/completions")
    }
}

#[async_trait]
impl LlmClient for DefaultLlmClient {
    async fn generate_text(
        &self,
        model: &str,
        system: Option<&str>,
        prompt: &str,
        temperature: f32,
        cancel: &CancellationToken,
    ) -> Result<String, LlmError> {
        if self.resolve_custom_openai_route(model).is_some()
            || LlmProviderKind::from_model(model) == LlmProviderKind::OpenAi
        {
            return self
                .call_openai_chat(model, system, json!(prompt), temperature, cancel)
                .await;
        }
        let val = self
            .call_gemini(
                model,
                system,
                vec![json!({ "text": prompt })],
                Some(temperature),
                false,
                None,
                cancel,
            )
            .await?;
        extract_gemini_text(&val)
    }

    async fn generate_with_search(
        &self,
        model: &str,
        system: Option<&str>,
        prompt: &str,
        search_query_hint: &str,
        cutoff_date: &str,
        temperature: f32,
        cancel: &CancellationToken,
    ) -> Result<String, LlmError> {
        if self.resolve_custom_openai_route(model).is_some()
            || LlmProviderKind::from_model(model) == LlmProviderKind::OpenAi
        {
            let hits = self
                .web_search
                .search_for_literature(search_query_hint, cutoff_date, 12, cancel)
                .await
                .unwrap_or_default();
            let formatted = WebSearchAdapter::format_hits_for_prompt(&hits);
            let augmented_prompt = format!("{prompt}\n\n{formatted}");
            return self
                .call_openai_chat(model, system, json!(augmented_prompt), temperature, cancel)
                .await;
        }
        let val = self
            .call_gemini(
                model,
                system,
                vec![json!({ "text": prompt })],
                Some(temperature),
                true,
                None,
                cancel,
            )
            .await?;
        extract_gemini_text(&val)
    }

    async fn generate_with_images(
        &self,
        model: &str,
        system: Option<&str>,
        prompt: &str,
        images: &[ImageInput],
        temperature: f32,
        cancel: &CancellationToken,
    ) -> Result<String, LlmError> {
        if self.resolve_custom_openai_route(model).is_some()
            || LlmProviderKind::from_model(model) == LlmProviderKind::OpenAi
        {
            let mut content = vec![json!({ "type": "text", "text": prompt })];
            for img in images {
                let url = format!("data:{};base64,{}", img.mime_type, img.base64_data);
                content.push(json!({
                    "type": "image_url",
                    "image_url": { "url": url }
                }));
            }
            return self
                .call_openai_chat(model, system, Value::Array(content), temperature, cancel)
                .await;
        }
        let mut parts = Vec::with_capacity(images.len() + 1);
        for img in images {
            parts.push(json!({
                "inlineData": {
                    "mimeType": img.mime_type,
                    "data": img.base64_data,
                }
            }));
        }
        parts.push(json!({ "text": prompt }));
        let val = self
            .call_gemini(model, system, parts, Some(temperature), false, None, cancel)
            .await?;
        extract_gemini_text(&val)
    }

    async fn generate_with_pdf(
        &self,
        model: &str,
        system: Option<&str>,
        prompt: &str,
        pdf_path: &Path,
        temperature: f32,
        multimodal_vision: bool,
        cancel: &CancellationToken,
    ) -> Result<String, LlmError> {
        if self.resolve_custom_openai_route(model).is_some()
            || LlmProviderKind::from_model(model) == LlmProviderKind::OpenAi
        {
            let extracted_text = pdf_render::load_paper(pdf_path)
                .map_err(|e| LlmError::AssetIo(format!("PDF extract error: {e}")))?;
            let full_text = format!("{prompt}\n\n=== Extracted PDF Text ===\n{extracted_text}");
            let mut content = vec![json!({ "type": "text", "text": full_text })];

            if multimodal_vision {
                if let Ok(page_jpegs) = pdf_render::pdf_to_page_jpegs(
                    pdf_path,
                    15,
                    1.5,
                    self.pdftoppm_override.as_deref(),
                    cancel,
                )
                .await
                {
                    for b64 in page_jpegs {
                        content.push(json!({
                            "type": "image_url",
                            "image_url": { "url": format!("data:image/jpeg;base64,{b64}") }
                        }));
                    }
                }
            }

            return self
                .call_openai_chat(model, system, Value::Array(content), temperature, cancel)
                .await;
        }
        let bytes = tokio::fs::read(pdf_path)
            .await
            .map_err(|e| LlmError::AssetIo(format!("{pdf_path:?}: {e}")))?;
        let parts = vec![
            json!({
                "inlineData": {
                    "mimeType": "application/pdf",
                    "data": STANDARD.encode(bytes),
                }
            }),
            json!({ "text": prompt }),
        ];
        let val = self
            .call_gemini(model, system, parts, Some(temperature), false, None, cancel)
            .await?;
        extract_gemini_text(&val)
    }

    async fn generate_with_two_pdfs(
        &self,
        model: &str,
        system: Option<&str>,
        prompt: &str,
        pdf_a_path: &Path,
        pdf_b_path: &Path,
        temperature: f32,
        cancel: &CancellationToken,
    ) -> Result<String, LlmError> {
        if self.resolve_custom_openai_route(model).is_some()
            || LlmProviderKind::from_model(model) == LlmProviderKind::OpenAi
        {
            let text_a = pdf_render::load_paper(pdf_a_path)
                .map_err(|e| LlmError::AssetIo(format!("PDF A extract error: {e}")))?;
            let text_b = pdf_render::load_paper(pdf_b_path)
                .map_err(|e| LlmError::AssetIo(format!("PDF B extract error: {e}")))?;

            let combined_prompt = format!(
                "{prompt}\n\n=== Paper1 Extracted Text ===\n{text_a}\n\n=== Paper2 Extracted Text ===\n{text_b}"
            );
            let mut content = vec![json!({ "type": "text", "text": combined_prompt })];

            // Attach up to 15 rendered page JPEGs split across both manuscripts (7 each max)
            for (label, path) in [("Paper1 Pages:", pdf_a_path), ("Paper2 Pages:", pdf_b_path)] {
                if let Ok(jpegs) = pdf_render::pdf_to_page_jpegs(
                    path,
                    7,
                    1.5,
                    self.pdftoppm_override.as_deref(),
                    cancel,
                )
                .await
                {
                    content.push(json!({ "type": "text", "text": label }));
                    for b64 in jpegs {
                        content.push(json!({
                            "type": "image_url",
                            "image_url": { "url": format!("data:image/jpeg;base64,{b64}") }
                        }));
                    }
                }
            }

            return self
                .call_openai_chat(model, system, Value::Array(content), temperature, cancel)
                .await;
        }
        let bytes_a = tokio::fs::read(pdf_a_path)
            .await
            .map_err(|e| LlmError::AssetIo(format!("{pdf_a_path:?}: {e}")))?;
        let bytes_b = tokio::fs::read(pdf_b_path)
            .await
            .map_err(|e| LlmError::AssetIo(format!("{pdf_b_path:?}: {e}")))?;
        let parts = vec![
            json!({ "text": "=== Paper1 PDF ===" }),
            json!({
                "inlineData": {
                    "mimeType": "application/pdf",
                    "data": STANDARD.encode(bytes_a),
                }
            }),
            json!({ "text": "=== Paper2 PDF ===" }),
            json!({
                "inlineData": {
                    "mimeType": "application/pdf",
                    "data": STANDARD.encode(bytes_b),
                }
            }),
            json!({ "text": prompt }),
        ];
        let val = self
            .call_gemini(model, system, parts, Some(temperature), false, None, cancel)
            .await?;
        extract_gemini_text(&val)
    }

    async fn generate_image(
        &self,
        model: &str,
        prompt: &str,
        aspect_ratio: AspectRatio,
        cancel: &CancellationToken,
    ) -> Result<GeneratedImage, LlmError> {
        match LlmProviderKind::from_model(model) {
            LlmProviderKind::Gemini => {
                let val = self
                    .call_gemini(
                        model,
                        None,
                        vec![json!({ "text": prompt })],
                        None,
                        false,
                        Some(aspect_ratio),
                        cancel,
                    )
                    .await?;
                extract_gemini_image(&val)
            }
            LlmProviderKind::OpenAi => {
                let api_key = self
                    .openai_api_key
                    .as_deref()
                    .filter(|k| !k.trim().is_empty())
                    .ok_or_else(|| LlmError::MissingCredentials {
                        provider: "OpenAI",
                        details: "Set OPENAI_API_KEY for OpenAI image generation.".to_string(),
                    })?;

                let size = match aspect_ratio {
                    AspectRatio::Ratio16x9
                    | AspectRatio::Ratio21x9
                    | AspectRatio::Ratio3x2
                    | AspectRatio::Ratio4x3
                    | AspectRatio::Ratio5x4
                    | AspectRatio::Ratio4x1 => "1536x1024",
                    AspectRatio::Ratio9x16
                    | AspectRatio::Ratio2x3
                    | AspectRatio::Ratio3x4
                    | AspectRatio::Ratio4x5
                    | AspectRatio::Ratio1x4 => "1024x1536",
                    AspectRatio::Ratio1x1 => "1024x1024",
                };
                let url = format!("{}/images/generations", self.openai_base_url);
                let payload = json!({
                    "model": model,
                    "prompt": prompt,
                    "size": size,
                    "response_format": "b64_json",
                    "n": 1
                });
                let val = self
                    .send_with_retries(cancel, || {
                        self.http
                            .post(&url)
                            .bearer_auth(api_key)
                            .json(&payload)
                            .timeout(Duration::from_secs(180))
                            .send()
                    })
                    .await?;
                let b64 = val["data"][0]["b64_json"]
                    .as_str()
                    .ok_or_else(|| {
                        LlmError::MalformedResponse(format!("Missing data[0].b64_json: {val}"))
                    })?
                    .to_string();
                let bytes = STANDARD.decode(&b64).map_err(|e| {
                    LlmError::MalformedResponse(format!("Base64 decode failed: {e}"))
                })?;
                Ok(GeneratedImage {
                    mime_type: "image/png".to_string(),
                    bytes,
                    base64_data: b64,
                })
            }
        }
    }
}

fn extract_gemini_text(val: &Value) -> Result<String, LlmError> {
    let Some(parts) = val["candidates"][0]["content"]["parts"].as_array() else {
        return Err(LlmError::MalformedResponse(format!(
            "Gemini response missing candidates[0].content.parts: {val}"
        )));
    };
    let text = parts
        .iter()
        .filter_map(|p| p["text"].as_str())
        .collect::<Vec<_>>()
        .join("");
    Ok(text)
}

fn extract_gemini_image(val: &Value) -> Result<GeneratedImage, LlmError> {
    let Some(parts) = val["candidates"][0]["content"]["parts"].as_array() else {
        return Err(LlmError::MalformedResponse(format!(
            "Gemini image response missing candidates[0].content.parts: {val}"
        )));
    };
    for part in parts {
        if let Some(data) = part["inlineData"]["data"].as_str() {
            let mime = part["inlineData"]["mimeType"]
                .as_str()
                .unwrap_or("image/png")
                .to_string();
            let bytes = STANDARD
                .decode(data)
                .map_err(|e| LlmError::MalformedResponse(format!("Invalid base64 image: {e}")))?;
            return Ok(GeneratedImage {
                mime_type: mime,
                bytes,
                base64_data: data.to_string(),
            });
        }
    }
    Err(LlmError::MalformedResponse(format!(
        "Gemini image response contained no inlineData part: {val}"
    )))
}

fn extract_openai_text(val: &Value) -> Result<String, LlmError> {
    if let Some(text) = val["choices"][0]["message"]["content"].as_str() {
        return Ok(text.to_string());
    }
    if let Some(arr) = val["choices"][0]["message"]["content"].as_array() {
        let joined = arr
            .iter()
            .filter_map(|item| item["text"].as_str())
            .collect::<Vec<_>>()
            .join("");
        return Ok(joined);
    }
    Err(LlmError::MalformedResponse(format!(
        "OpenAI response missing choices[0].message.content: {val}"
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_routing_distinguishes_openai_reasoning_and_gemini() {
        assert_eq!(
            LlmProviderKind::from_model("gemini-3.1-pro-preview"),
            LlmProviderKind::Gemini
        );
        assert_eq!(
            LlmProviderKind::from_model("gpt-4o"),
            LlmProviderKind::OpenAi
        );
        assert_eq!(
            LlmProviderKind::from_model("o3-mini"),
            LlmProviderKind::OpenAi
        );
        assert!(LlmProviderKind::is_openai_reasoning("o1-preview"));
        assert!(LlmProviderKind::is_openai_reasoning("o3-mini"));
        assert!(!LlmProviderKind::is_openai_reasoning("gpt-4o"));
    }

    #[test]
    fn normalizes_openai_compatible_chat_endpoints_and_custom_routes() {
        assert_eq!(
            normalize_openai_chat_url("http://127.0.0.1:11434"),
            "http://127.0.0.1:11434/v1/chat/completions"
        );
        assert_eq!(
            normalize_openai_chat_url("https://integrate.api.nvidia.com/v1/"),
            "https://integrate.api.nvidia.com/v1/chat/completions"
        );
        assert_eq!(
            normalize_openai_chat_url("https://example.org/v1/chat/completions"),
            "https://example.org/v1/chat/completions"
        );

        let mut routes = HashMap::new();
        routes.insert(
            "llama3.2:latest".to_string(),
            ProviderModelRoute {
                provider_id: "ollama_local".to_string(),
                endpoint_url: "http://127.0.0.1:11434".to_string(),
                api_key: None,
                is_local: true,
                is_gemini: false,
            },
        );
        let client = DefaultLlmClient::from_settings(&OrchestratorSettings::default())
            .with_fallback_keys(
                Some("gem-fallback".to_string()),
                Some("oai-fallback".to_string()),
            )
            .with_provider_routes(routes);

        let route = client
            .resolve_custom_openai_route("llama3.2:latest")
            .unwrap();
        assert_eq!(route.provider_id, "ollama_local");
        assert!(route.is_local);
        assert_eq!(client.gemini_api_key.as_deref(), Some("gem-fallback"));
        assert_eq!(client.openai_api_key.as_deref(), Some("oai-fallback"));
    }
}
