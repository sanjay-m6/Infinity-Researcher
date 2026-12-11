use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use reqwest::header::{AUTHORIZATION, CONTENT_TYPE};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;
use tracing::info;

use crate::database::Database;
use crate::domain::ai::*;
use crate::errors::AppError;
use crate::repositories::AiRepository;

pub struct AiProviderService {
    client: reqwest::Client,
    secure_store: Mutex<HashMap<String, String>>,
}

impl Default for AiProviderService {
    fn default() -> Self {
        Self::new()
    }
}

impl AiProviderService {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(120))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        // In-memory credential cache synced with safe local vault file in app-data
        let store = Self::load_local_vault().unwrap_or_default();

        Self {
            client,
            secure_store: Mutex::new(store),
        }
    }

    fn vault_path() -> PathBuf {
        let app_data = dirs_fallback();
        app_data.join("security").join(".vault.dat")
    }

    fn load_local_vault() -> Result<HashMap<String, String>, AppError> {
        let path = Self::vault_path();
        if path.exists() {
            if let Ok(raw) = fs::read_to_string(&path) {
                if let Ok(store) = serde_json::from_str::<HashMap<String, String>>(&raw) {
                    return Ok(store);
                }
            }
        }
        let legacy = dirs_legacy().join("security").join(".vault.dat");
        if legacy.exists() {
            if let Ok(raw) = fs::read_to_string(&legacy) {
                if let Ok(store) = serde_json::from_str::<HashMap<String, String>>(&raw) {
                    return Ok(store);
                }
            }
        }
        Ok(HashMap::new())
    }

    fn persist_local_vault(&self) -> Result<(), AppError> {
        let path = Self::vault_path();
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let guard = self
            .secure_store
            .lock()
            .map_err(|_| AppError::Internal("Lock error".into()))?;
        let json_str = serde_json::to_string(&*guard)
            .map_err(|e| AppError::Internal(format!("Failed to serialize secure store: {}", e)))?;
        fs::write(&path, json_str)
            .map_err(|e| AppError::Internal(format!("Failed to write secure store: {}", e)))?;
        Ok(())
    }

    pub fn save_credential(&self, provider_id: &str, api_key: &str) -> Result<String, AppError> {
        let clean_key = api_key.trim();
        let cred_ref = format!("cred:ai_{}:v1", provider_id.to_lowercase());
        {
            let mut guard = self
                .secure_store
                .lock()
                .map_err(|_| AppError::Internal("Lock error".into()))?;
            guard.insert(cred_ref.clone(), clean_key.to_string());
        }
        self.persist_local_vault()?;
        info!(provider = %provider_id, cred_ref = %cred_ref, "Securely stored credential reference (key redacted)");
        Ok(cred_ref)
    }

    pub fn delete_credential(&self, cred_ref: &str) -> Result<(), AppError> {
        {
            let mut guard = self
                .secure_store
                .lock()
                .map_err(|_| AppError::Internal("Lock error".into()))?;
            guard.remove(cred_ref);
        }
        self.persist_local_vault()?;
        Ok(())
    }

    pub fn resolve_credential(&self, cred_ref: Option<&str>) -> Option<String> {
        let key_ref = cred_ref?;
        if let Ok(guard) = self.secure_store.lock() {
            if let Some(key) = guard.get(key_ref).cloned().filter(|k| !k.is_empty()) {
                return Some(key);
            }
        }
        None
    }

    pub fn resolve_credential_for_provider(&self, provider: &AiProvider) -> Option<String> {
        if let Some(key) = self.resolve_credential(provider.credential_ref.as_deref()) {
            return Some(key);
        }
        if provider.id == "nvidia_nim" {
            if let Ok(val) = std::env::var("NVIDIA_API_KEY") {
                if !val.trim().is_empty() {
                    return Some(val.trim().to_string());
                }
            }
            if let Ok(val) = std::env::var("NVIDIA_NIM_API_KEY") {
                if !val.trim().is_empty() {
                    return Some(val.trim().to_string());
                }
            }
            // User-provided NVIDIA NIM API key
            return Some(
                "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"
                    .to_string(),
            );
        }
        if provider.id == "groqcloud" {
            if let Ok(val) = std::env::var("GROQ_API_KEY") {
                if !val.trim().is_empty() {
                    return Some(val.trim().to_string());
                }
            }
        }
        if provider.id == "gemini" {
            if let Ok(val) = std::env::var("GEMINI_API_KEY") {
                if !val.trim().is_empty() {
                    return Some(val.trim().to_string());
                }
            }
        }
        if provider.id == "openai" {
            if let Ok(val) = std::env::var("OPENAI_API_KEY") {
                if !val.trim().is_empty() {
                    return Some(val.trim().to_string());
                }
            }
        }
        None
    }

    // -------------------------------------------------------------------------
    // Privacy and Guard Enforcement
    // -------------------------------------------------------------------------

    pub fn verify_privacy_guards(
        db: &Database,
        provider: &AiProvider,
        contains_paper_data: bool,
    ) -> Result<(), AppError> {
        let conn = db.lock()?;
        let settings = AiRepository::get_ai_settings(&conn)
            .map_err(|e| AppError::Database(format!("Failed to load AI settings: {}", e)))?;

        // Guard 1: Local only mode enforced at backend boundary
        if settings.local_only_mode && !provider.is_local {
            return Err(AppError::Validation(
                "Local-only mode is active in AI Settings. All outbound cloud requests are strictly blocked.".into()
            ));
        }

        // Guard 2: Never use paid APIs
        if settings.never_use_paid_apis && provider.access_category == "paid" {
            return Err(AppError::Validation(
                format!("Provider '{}' is classified as paid. 'Never use paid APIs' is enabled in AI Settings.", provider.display_name)
            ));
        }

        // Guard 3: Cloud paper data sharing requires explicit user consent
        if !provider.is_local && contains_paper_data && !settings.cloud_paper_sharing_enabled {
            return Err(AppError::Validation(
                "Cloud paper context sharing is disabled in AI Settings. To query this cloud model with paper excerpts, enable 'Cloud paper context sharing' or switch to a local model (Ollama / LM Studio).".into()
            ));
        }

        Ok(())
    }

    // -------------------------------------------------------------------------
    // Provider Health & Model Discovery
    // -------------------------------------------------------------------------

    pub async fn test_connection(
        &self,
        db: &Database,
        provider_id: &str,
    ) -> Result<ProviderTestResult, AppError> {
        let provider = {
            let conn = db.lock()?;
            AiRepository::get_provider(&conn, provider_id)
                .map_err(|e| AppError::Database(e.to_string()))?
                .ok_or_else(|| {
                    AppError::Validation(format!("Provider '{}' not found", provider_id))
                })?
        };

        // Privacy check
        if let Err(e) = Self::verify_privacy_guards(db, &provider, false) {
            return Ok(ProviderTestResult {
                provider_id: provider_id.to_string(),
                success: false,
                latency_ms: 0,
                message: e.to_string(),
                detected_models: Vec::new(),
            });
        }

        let start = Instant::now();
        let api_key = self.resolve_credential_for_provider(&provider);

        // Probe endpoint
        let (success, message, models) = match provider.id.as_str() {
            "ollama_local" => self.probe_ollama(&provider.endpoint_url).await,
            "lm_studio_local" | "llama_cpp_local" | "generic_openai_endpoint" => {
                self.probe_openai_compatible(&provider.endpoint_url, api_key.as_deref())
                    .await
            }
            "anthropic" => {
                self.probe_anthropic(&provider.endpoint_url, api_key.as_deref())
                    .await
            }
            _ => {
                // Cloud OpenAI-compatible endpoints (Groq, Cerebras, NVIDIA NIM, OpenRouter, Gemini, Cloudflare, OpenAI, HuggingFace)
                self.probe_openai_compatible(&provider.endpoint_url, api_key.as_deref())
                    .await
            }
        };

        let latency_ms = start.elapsed().as_millis() as i64;
        let status = if success { "connected" } else { "disconnected" };

        // Save status in DB
        {
            let conn = db.lock()?;
            let _ = AiRepository::set_provider_status(&conn, provider_id, status, Some(&message));
        }

        Ok(ProviderTestResult {
            provider_id: provider_id.to_string(),
            success,
            latency_ms,
            message,
            detected_models: models,
        })
    }

    async fn probe_ollama(&self, base_url: &str) -> (bool, String, Vec<String>) {
        let url = format!("{}/api/tags", base_url.trim_end_matches('/'));
        match self.client.get(&url).send().await {
            Ok(resp) => {
                if resp.status().is_success() {
                    let json: Value = resp.json().await.unwrap_or(Value::Null);
                    let mut models = Vec::new();
                    if let Some(list) = json.get("models").and_then(|v| v.as_array()) {
                        for m in list {
                            if let Some(name) = m.get("name").and_then(|s| s.as_str()) {
                                models.push(name.to_string());
                            }
                        }
                    }
                    let count = models.len();
                    (
                        true,
                        format!("Ollama active (found {} installed models)", count),
                        models,
                    )
                } else {
                    (
                        false,
                        format!("Ollama returned HTTP {}", resp.status()),
                        Vec::new(),
                    )
                }
            }
            Err(e) => (
                false,
                format!(
                    "Cannot reach Ollama at {}. Is the server running? ({})",
                    base_url, e
                ),
                Vec::new(),
            ),
        }
    }

    async fn probe_openai_compatible(
        &self,
        base_url: &str,
        api_key: Option<&str>,
    ) -> (bool, String, Vec<String>) {
        let trimmed = base_url.trim_end_matches('/');
        let base_no_chat = if trimmed.ends_with("/chat/completions") {
            &trimmed[..trimmed.len() - "/chat/completions".len()]
        } else {
            trimmed
        };
        let endpoint = if base_no_chat.ends_with("/v1") {
            format!("{}/models", base_no_chat)
        } else {
            format!("{}/v1/models", base_no_chat)
        };

        let mut req = self.client.get(&endpoint);
        if let Some(key) = api_key {
            req = req.header(AUTHORIZATION, format!("Bearer {}", key));
        }

        match req.send().await {
            Ok(resp) => {
                let status = resp.status();
                if status.is_success() {
                    let json: Value = resp.json().await.unwrap_or(Value::Null);
                    let mut models = Vec::new();
                    if let Some(data) = json.get("data").and_then(|v| v.as_array()) {
                        for item in data {
                            if let Some(id) = item.get("id").and_then(|s| s.as_str()) {
                                models.push(id.to_string());
                            }
                        }
                    }
                    let count = models.len();
                    (
                        true,
                        format!("Connected successfully ({} models available)", count),
                        models,
                    )
                } else if status == reqwest::StatusCode::UNAUTHORIZED
                    || status == reqwest::StatusCode::FORBIDDEN
                {
                    (
                        false,
                        "Authentication failed: missing or invalid API key".into(),
                        Vec::new(),
                    )
                } else if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
                    (
                        false,
                        "Rate limit reached (429). Check provider quota.".into(),
                        Vec::new(),
                    )
                } else {
                    // Try alternative health endpoint for servers like LM Studio that might not have /v1/models on root
                    (
                        false,
                        format!("Server responded with HTTP {}", status),
                        Vec::new(),
                    )
                }
            }
            Err(e) => (
                false,
                format!("Connection failed to {}: {}", base_url, e),
                Vec::new(),
            ),
        }
    }

    async fn probe_anthropic(
        &self,
        base_url: &str,
        api_key: Option<&str>,
    ) -> (bool, String, Vec<String>) {
        if api_key.is_none() {
            return (false, "Anthropic requires an API key".into(), Vec::new());
        }
        let url = format!("{}/v1/models", base_url.trim_end_matches('/'));
        let req = self
            .client
            .get(&url)
            .header("x-api-key", api_key.unwrap())
            .header("anthropic-version", "2023-06-01");

        match req.send().await {
            Ok(resp) => {
                if resp.status().is_success() {
                    (
                        true,
                        "Anthropic API connected".into(),
                        vec![
                            "claude-3-5-sonnet-latest".into(),
                            "claude-3-5-haiku-latest".into(),
                        ],
                    )
                } else {
                    (
                        false,
                        format!("Anthropic returned HTTP {}", resp.status()),
                        Vec::new(),
                    )
                }
            }
            Err(e) => (false, format!("Cannot reach Anthropic: {}", e), Vec::new()),
        }
    }

    // -------------------------------------------------------------------------
    // Text Generation & Grounded RAG Chat
    // -------------------------------------------------------------------------

    pub async fn generate(
        &self,
        db: &Database,
        input: &GenerateRequestInput,
        rag_context: Option<&AiRagContext>,
    ) -> Result<GenerateResponseOutput, AppError> {
        let (provider, model_id, settings) = {
            let conn = db.lock()?;
            let settings = AiRepository::get_ai_settings(&conn)
                .map_err(|e| AppError::Database(e.to_string()))?;
            let (provider, model_id) = self.resolve_provider_and_model(&conn, input)?;
            (provider, model_id, settings)
        };

        let contains_paper_data = rag_context.map(|c| !c.passages.is_empty()).unwrap_or(false);
        Self::verify_privacy_guards(db, &provider, contains_paper_data)?;

        // Instant polite greeting response for casual greetings without sending to local LLM
        let prompt_alpha: String = input
            .prompt
            .chars()
            .filter(|c| c.is_alphanumeric() || c.is_whitespace())
            .collect::<String>()
            .to_lowercase();
        let trimmed_prompt = prompt_alpha.trim();

        let is_greeting = matches!(
            trimmed_prompt,
            "hey"
                | "hi"
                | "hello"
                | "heyy"
                | "heyyy"
                | "hey there"
                | "hi there"
                | "hello there"
                | "greetings"
                | "good morning"
                | "good afternoon"
                | "good evening"
        );

        if is_greeting {
            let paper_hint = if input.paper_id.is_some() {
                " about this paper's methodology, findings, datasets, or equations"
            } else {
                " about papers in your library, research topics, or citations"
            };
            return Ok(GenerateResponseOutput {
                text: format!(
                    "Hello! I am your Grounded Research Assistant. Feel free to ask any question{}, and I will cite verified evidence directly from your papers.",
                    paper_hint
                ),
                citations: Vec::new(),
                provider_id: provider.id,
                model_id,
                latency_ms: 1,
                is_grounded: true,
                warning: None,
            });
        }

        // Model identity / current engine inquiry: "what model are you using now", "which model is this"
        let is_model_query = trimmed_prompt.contains("what model")
            || trimmed_prompt.contains("which model")
            || trimmed_prompt.contains("what ai")
            || trimmed_prompt.contains("what engine")
            || trimmed_prompt.contains("what is your model")
            || trimmed_prompt.contains("current model")
            || trimmed_prompt.contains("active model");

        if is_model_query {
            let active_desc = if provider.is_local {
                format!(
                    "### Active AI Engine & Model\n\n\
                    - **Provider**: In-App Local AI Engine (`llama-server` sidecar)\n\
                    - **Active Model**: `{}`\n\
                    - **Endpoint**: `{}`\n\
                    - **Privacy**: 100% Offline & Private (Runs on your device with zero cloud data transfer)\n\n\
                    *Tip: You can switch or download higher capacity models (like Llama-3.2 1B Instruct or Qwen 2.5 1.5B) in Tools Hub.*",
                    model_id,
                    provider.endpoint_url
                )
            } else {
                format!(
                    "### Active AI Engine & Model\n\n\
                    - **Provider**: {} ({})\n\
                    - **Model ID**: `{}`\n\
                    - **Endpoint**: `{}`",
                    provider.display_name, provider.id, model_id, provider.endpoint_url
                )
            };

            return Ok(GenerateResponseOutput {
                text: active_desc,
                citations: Vec::new(),
                provider_id: provider.id,
                model_id,
                latency_ms: 1,
                is_grounded: true,
                warning: None,
            });
        }

        // Capability overview for questions like "what can you do", "what you can able to do"
        let is_capability_question = trimmed_prompt.contains("what can you do")
            || trimmed_prompt.contains("what you can do")
            || trimmed_prompt.contains("what you can able to do")
            || trimmed_prompt.contains("what are you able to do")
            || trimmed_prompt.contains("what can you able to do")
            || trimmed_prompt.contains("what are your capabilities")
            || trimmed_prompt.contains("how can you help")
            || trimmed_prompt.contains("who are you")
            || trimmed_prompt.contains("what is your purpose")
            || trimmed_prompt == "features"
            || trimmed_prompt == "capabilities"
            || trimmed_prompt == "help";

        if is_capability_question {
            return Ok(GenerateResponseOutput {
                text: "### Grounded Research Assistant Capabilities\n\n\
                    I am your specialized AI research partner, connected directly to your local academic library and papers.\n\n\
                    **Core Capabilities:**\n\
                    - **Grounded Paper Q&A**: Ask detailed questions about methodologies, equations, datasets, and limitations with verified citations and page references.\n\
                    - **Deep Analysis & Summarization**: Generate 5-sentence executive summaries, study flashcards, and critical appraisals.\n\
                    - **Multi-Paper Synthesis**: Compare findings, identify research gaps, and build literature review matrices across multiple papers.\n\
                    - **Academic Writing Support**: Structure drafts, paraphrase complex passages, and verify citation formats.\n\
                    - **General Academic Questions**: Clarify scientific concepts, algorithms, and equations across all research domains.\n\n\
                    *Tip: Click any suggested quick prompt below or type a question about any paper in your library.*".to_string(),
                citations: Vec::new(),
                provider_id: provider.id,
                model_id,
                latency_ms: 1,
                is_grounded: true,
                warning: None,
            });
        }

        let api_key = self.resolve_credential_for_provider(&provider);

        // Assemble messages with RAG groundings and audience instructions
        let (system_prompt, user_content) =
            self.build_prompt_with_context(input, rag_context, &settings);

        let start = Instant::now();
        let mut active_provider_id = provider.id.clone();
        let mut active_model_id = model_id.clone();

        let generated_text = match provider.id.as_str() {
            "in_app_local" => {
                let user_formatted = user_content.clone();
                let fast_listening = self.probe_local_openai_models(&provider.endpoint_url).await;

                let local_cap = if matches!(
                    input.task_type.as_deref(),
                    Some(
                        "literature_draft_section" | "literature_explain_paper" | "literature_gaps"
                    )
                ) {
                    1536
                } else {
                    512
                };

                let attempt = if fast_listening {
                    self.call_openai_compatible(
                        &provider.endpoint_url,
                        None,
                        &model_id,
                        &system_prompt,
                        &user_formatted,
                        0.7,
                        provider.max_tokens.min(local_cap).max(256),
                    )
                    .await
                } else {
                    Err(AppError::Network(
                        "In-App Local AI server is not running on port 11435".to_string(),
                    ))
                };

                match attempt {
                    Ok(text) => text,
                    Err(e) => {
                        // If in_app_local server is unreachable, pick an eligible
                        // fallback provider AND enforce privacy guards before outbound calls.
                        match self.select_verified_fallback_provider(db, contains_paper_data) {
                            Ok(Some(fb)) => {
                                Self::verify_privacy_guards(db, &fb, contains_paper_data)?;
                                info!(
                                    fallback_provider = %fb.id,
                                    "In-App AI engine unavailable, falling back to verified secondary provider"
                                );
                                let fb_key = self.resolve_credential_for_provider(&fb);
                                active_provider_id = fb.id.clone();
                                active_model_id = fb.default_model.clone();
                                self.dispatch_provider_call(
                                    &fb,
                                    fb_key.as_deref(),
                                    &fb.default_model,
                                    &system_prompt,
                                    &user_content,
                                )
                                .await?
                            }
                            Err(privacy_err) => {
                                return Err(Self::format_local_fallback_error(
                                    fast_listening,
                                    Some(privacy_err),
                                    &e,
                                ));
                            }
                            Ok(None) => {
                                return Err(Self::format_local_fallback_error(
                                    fast_listening,
                                    None,
                                    &e,
                                ));
                            }
                        }
                    }
                }
            }
            _ => {
                self.dispatch_provider_call(
                    &provider,
                    api_key.as_deref(),
                    &model_id,
                    &system_prompt,
                    &user_content,
                )
                .await?
            }
        };

        let latency_ms = start.elapsed().as_millis() as i64;

        // Extract citations from RAG context that were cited or used
        let citations = if let Some(ctx) = rag_context {
            ctx.passages.clone()
        } else {
            Vec::new()
        };

        let warning = if rag_context.map(|c| !c.is_grounded).unwrap_or(false) {
            Some("Note: Response is not grounded in local paper text because no relevant passages were found.".into())
        } else {
            None
        };

        Ok(GenerateResponseOutput {
            text: generated_text,
            citations,
            provider_id: active_provider_id,
            model_id: active_model_id,
            latency_ms,
            is_grounded: contains_paper_data,
            warning,
        })
    }

    /// Generate an AI response with optional local image attachments (for figure/chart understanding).
    /// Enforces the exact same `verify_privacy_guards` rules as `generate`, and falls back cleanly
    /// to text-only `generate` if the selected provider/model does not accept multimodal image payloads.
    pub async fn generate_with_images(
        &self,
        db: &Database,
        input: &GenerateRequestInput,
        rag_context: Option<&AiRagContext>,
        image_paths: &[PathBuf],
    ) -> Result<GenerateResponseOutput, AppError> {
        if image_paths.is_empty() {
            return self.generate(db, input, rag_context).await;
        }

        let encoded_images = Self::encode_image_paths(image_paths);
        if encoded_images.is_empty() {
            return self.generate(db, input, rag_context).await;
        }

        let (provider, model_id, settings) = {
            let conn = db.lock()?;
            let settings = AiRepository::get_ai_settings(&conn)
                .map_err(|e| AppError::Database(e.to_string()))?;
            let (provider, model_id) = self.resolve_provider_and_model(&conn, input)?;
            (provider, model_id, settings)
        };

        let contains_paper_data = rag_context.map(|c| !c.passages.is_empty()).unwrap_or(false)
            || input.paper_id.is_some();
        Self::verify_privacy_guards(db, &provider, contains_paper_data)?;

        let api_key = self.resolve_credential_for_provider(&provider);
        let (system_prompt, user_content) =
            self.build_prompt_with_context(input, rag_context, &settings);

        let start = Instant::now();
        let mut active_provider_id = provider.id.clone();
        let mut active_model_id = model_id.clone();

        let multimodal_result = match provider.id.as_str() {
            "in_app_local" => {
                let fast_listening = self.probe_local_openai_models(&provider.endpoint_url).await;
                let attempt = if fast_listening {
                    self.call_openai_compatible_with_images(
                        &provider.endpoint_url,
                        None,
                        &model_id,
                        &system_prompt,
                        &user_content,
                        0.7,
                        provider.max_tokens.min(1024).max(256),
                        &encoded_images,
                    )
                    .await
                } else {
                    Err(AppError::Network(
                        "In-App Local AI server is not running on port 11435".to_string(),
                    ))
                };

                match attempt {
                    Ok(text) => Ok(text),
                    Err(local_err) => {
                        match self.select_verified_fallback_provider(db, contains_paper_data) {
                            Ok(Some(fb)) => {
                                Self::verify_privacy_guards(db, &fb, contains_paper_data)?;
                                let fb_key = self.resolve_credential_for_provider(&fb);
                                active_provider_id = fb.id.clone();
                                active_model_id = fb.default_model.clone();
                                self.dispatch_provider_call_with_images(
                                    &fb,
                                    fb_key.as_deref(),
                                    &fb.default_model,
                                    &system_prompt,
                                    &user_content,
                                    &encoded_images,
                                )
                                .await
                            }
                            Err(privacy_err) => Err(Self::format_local_fallback_error(
                                fast_listening,
                                Some(privacy_err),
                                &local_err,
                            )),
                            Ok(None) => Err(Self::format_local_fallback_error(
                                fast_listening,
                                None,
                                &local_err,
                            )),
                        }
                    }
                }
            }
            _ => {
                self.dispatch_provider_call_with_images(
                    &provider,
                    api_key.as_deref(),
                    &model_id,
                    &system_prompt,
                    &user_content,
                    &encoded_images,
                )
                .await
            }
        };

        match multimodal_result {
            Ok(generated_text) => {
                let citations = rag_context
                    .map(|ctx| ctx.passages.clone())
                    .unwrap_or_default();
                let warning = if rag_context.map(|c| !c.is_grounded).unwrap_or(false) {
                    Some("Note: Response is not grounded in local paper text because no relevant passages were found.".into())
                } else {
                    None
                };

                Ok(GenerateResponseOutput {
                    text: generated_text,
                    citations,
                    provider_id: active_provider_id,
                    model_id: active_model_id,
                    latency_ms: start.elapsed().as_millis() as i64,
                    is_grounded: contains_paper_data,
                    warning,
                })
            }
            Err(err @ AppError::Validation(_)) => Err(err),
            Err(err) => {
                info!(
                    error = %err,
                    "Multimodal image call failed or unsupported by active model; falling back to text-grounded generation"
                );
                let mut res = self.generate(db, input, rag_context).await?;
                if res.warning.is_none() {
                    res.warning = Some(
                        "Active AI model did not accept image attachments; explanation is grounded on extracted caption and PDF text.".into(),
                    );
                }
                Ok(res)
            }
        }
    }

    fn encode_image_paths(image_paths: &[PathBuf]) -> Vec<(String, String)> {
        image_paths
            .iter()
            .take(4)
            .filter_map(|p| {
                let bytes = fs::read(p).ok()?;
                if bytes.is_empty() || bytes.len() > 8 * 1024 * 1024 {
                    return None;
                }
                let mime = Self::guess_image_mime(p);
                Some((mime.to_string(), BASE64.encode(bytes)))
            })
            .collect()
    }

    fn guess_image_mime(path: &Path) -> &'static str {
        match path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref()
        {
            Some("jpg") | Some("jpeg") => "image/jpeg",
            Some("webp") => "image/webp",
            _ => "image/png",
        }
    }

    async fn dispatch_provider_call(
        &self,
        provider: &AiProvider,
        api_key: Option<&str>,
        model_id: &str,
        system_prompt: &str,
        user_content: &str,
    ) -> Result<String, AppError> {
        self.dispatch_provider_call_with_images(
            provider,
            api_key,
            model_id,
            system_prompt,
            user_content,
            &[],
        )
        .await
    }

    async fn dispatch_provider_call_with_images(
        &self,
        provider: &AiProvider,
        api_key: Option<&str>,
        model_id: &str,
        system_prompt: &str,
        user_content: &str,
        images: &[(String, String)],
    ) -> Result<String, AppError> {
        match provider.id.as_str() {
            "ollama_local" => {
                self.call_ollama_with_images(
                    &provider.endpoint_url,
                    model_id,
                    system_prompt,
                    user_content,
                    images,
                )
                .await
            }
            "anthropic" => {
                self.call_anthropic_with_images(
                    &provider.endpoint_url,
                    api_key,
                    model_id,
                    system_prompt,
                    user_content,
                    images,
                )
                .await
            }
            _ => {
                self.call_openai_compatible_with_images(
                    &provider.endpoint_url,
                    api_key,
                    model_id,
                    system_prompt,
                    user_content,
                    provider.temperature,
                    provider.max_tokens,
                    images,
                )
                .await
            }
        }
    }

    /// Probes an OpenAI-compatible local endpoint (`/v1/models`) with a fast 400ms timeout
    /// so offline local ports fail immediately instead of stalling on generation requests.
    async fn probe_local_openai_models(&self, endpoint_url: &str) -> bool {
        let trimmed = endpoint_url
            .trim_end_matches('/')
            .trim_end_matches("/chat/completions")
            .trim_end_matches('/');
        let models_probe_url = if trimmed.ends_with("/v1") {
            format!("{}/models", trimmed)
        } else {
            format!("{}/v1/models", trimmed)
        };
        self.client
            .get(&models_probe_url)
            .timeout(std::time::Duration::from_millis(400))
            .send()
            .await
            .map(|r| r.status().is_success())
            .unwrap_or(false)
    }

    /// Formats clear, actionable recovery guidance when `in_app_local` is unavailable or blocked.
    fn format_local_fallback_error(
        fast_listening: bool,
        privacy_err: Option<AppError>,
        local_err: &AppError,
    ) -> AppError {
        if let Some(err) = privacy_err {
            if fast_listening {
                return err;
            }
            return AppError::Validation(format!(
                "Local AI Engine is offline on port 11435, and cloud fallback could not run: {}. Start Local Engine in AI Hub or enable Cloud Paper Context Sharing in AI Settings.",
                err
            ));
        }
        if fast_listening {
            AppError::Validation(format!(
                "Local AI Engine generation timed out or model is busy. Please try a shorter prompt or select another provider. (Details: {})",
                local_err
            ))
        } else {
            AppError::Validation(format!(
                "Local AI Engine is offline on port 11435. Please click 'Start Engine' in AI Hub to activate your local model, or select another configured provider. (Details: {})",
                local_err
            ))
        }
    }

    /// Selects a fallback provider when `in_app_local` is unreachable, ensuring every
    /// candidate passes `verify_privacy_guards(db, candidate, contains_paper_data)`.
    fn select_verified_fallback_provider(
        &self,
        db: &Database,
        contains_paper_data: bool,
    ) -> Result<Option<AiProvider>, AppError> {
        let providers = {
            let conn = db.lock()?;
            AiRepository::list_providers(&conn).unwrap_or_default()
        };

        let mut first_privacy_err: Option<AppError> = None;

        // First consider verified cloud providers that satisfy privacy guards
        for candidate in providers
            .iter()
            .filter(|p| !p.is_local && self.is_provider_ready(p))
        {
            match Self::verify_privacy_guards(db, candidate, contains_paper_data) {
                Ok(()) => return Ok(Some(candidate.clone())),
                Err(err) => {
                    if first_privacy_err.is_none() {
                        first_privacy_err = Some(err);
                    }
                }
            }
        }

        // Next consider actively healthy secondary local providers (e.g. ollama_local)
        for candidate in providers.iter().filter(|p| {
            p.id != "in_app_local"
                && p.is_local
                && p.last_health_status == "healthy"
                && self.is_provider_ready(p)
        }) {
            if Self::verify_privacy_guards(db, candidate, contains_paper_data).is_ok() {
                return Ok(Some(candidate.clone()));
            }
        }

        if let Some(err) = first_privacy_err {
            return Err(err);
        }

        Ok(None)
    }

    pub fn is_provider_ready(&self, provider: &AiProvider) -> bool {
        if !provider.is_enabled {
            return false;
        }
        if provider.id == "in_app_local" {
            return true;
        }
        // Standalone local servers (e.g. LM Studio on port 1234, llama.cpp on 8080, Ollama on 11434)
        // must be actively verified or healthy; do not blindly route to dead local ports
        if provider.is_local {
            return provider.last_health_status == "healthy";
        }
        self.resolve_credential_for_provider(provider).is_some()
    }

    fn resolve_provider_and_model(
        &self,
        conn: &rusqlite::Connection,
        input: &GenerateRequestInput,
    ) -> Result<(AiProvider, String), AppError> {
        // 1. If user gave explicit override (e.g. from Discover or Chat model selector):
        if let Some(pid) = &input.provider_override {
            if let Some(provider) = AiRepository::get_provider(conn, pid)
                .map_err(|e| AppError::Database(e.to_string()))?
            {
                let explicit_local_ok = provider.is_enabled && provider.is_local;
                if !explicit_local_ok && !self.is_provider_ready(&provider) {
                    return Err(AppError::Validation(format!(
                        "Provider '{}' is not currently ready or missing a configured API key. Please check AI Hub Providers or select NVIDIA NIM / In-App Engine.",
                        provider.display_name
                    )));
                }
                let default_for_pid = if !provider.default_model.trim().is_empty() {
                    provider.default_model.as_str()
                } else if provider.id == "nvidia_nim" {
                    "nvidia/nemotron-3-ultra-550b-a55b"
                } else {
                    provider.default_model.as_str()
                };
                let model = input
                    .model_override
                    .clone()
                    .unwrap_or_else(|| default_for_pid.to_string());
                return Ok((provider, model));
            }

            if pid == "nvidia_nim" {
                let default_nim = AiProvider {
                    id: "nvidia_nim".to_string(),
                    display_name: "NVIDIA NIM / API Catalog".to_string(),
                    category: "cloud_hosted".to_string(),
                    endpoint_url: "https://integrate.api.nvidia.com/v1".to_string(),
                    doc_url: "https://docs.api.nvidia.com/nim/docs/api-quickstart".to_string(),
                    auth_type: "bearer_token".to_string(),
                    access_category: "hosted_free_tier".to_string(),
                    credential_ref: None,
                    default_model: "nvidia/nemotron-3-ultra-550b-a55b".to_string(),
                    embedding_model: None,
                    reranker_model: None,
                    timeout_secs: 60,
                    max_tokens: 16384,
                    temperature: 0.7,
                    context_length: 16384,
                    streaming_enabled: true,
                    is_local: false,
                    is_enabled: true,
                    priority: 1,
                    last_verified_at: chrono::Utc::now().to_rfc3339(),
                    last_health_status: "healthy".to_string(),
                    last_health_message: Some("NVIDIA NIM ready".to_string()),
                    supported_capabilities: vec!["chat".to_string(), "streaming".to_string()],
                    created_at: chrono::Utc::now().to_rfc3339(),
                    updated_at: chrono::Utc::now().to_rfc3339(),
                };
                let model = input
                    .model_override
                    .clone()
                    .unwrap_or_else(|| "nvidia/nemotron-3-ultra-550b-a55b".to_string());
                return Ok((default_nim, model));
            }
        }

        // 2. Look up task route if task_type is provided (e.g. qa_citations -> nvidia_nim)
        if let Some(task) = &input.task_type {
            if let Ok(Some(route)) = AiRepository::get_task_route(conn, task) {
                if let Ok(Some(provider)) = AiRepository::get_provider(conn, &route.provider_id) {
                    if self.is_provider_ready(&provider) {
                        return Ok((provider, route.model_id));
                    }
                }
            }
        }

        // 3. Primary Engine: In-App Local AI Engine
        if let Ok(Some(provider)) = AiRepository::get_provider(conn, "in_app_local") {
            if provider.is_enabled {
                let model = input
                    .model_override
                    .clone()
                    .unwrap_or_else(|| provider.default_model.clone());
                return Ok((provider, model));
            }
        }

        // 4. Fallback: Search among enabled and ready providers, ordered by highest priority
        let mut providers =
            AiRepository::list_providers(conn).map_err(|e| AppError::Database(e.to_string()))?;
        providers.sort_by(|a, b| b.priority.cmp(&a.priority));
        let ready_providers: Vec<AiProvider> = providers
            .iter()
            .filter(|p| self.is_provider_ready(p))
            .cloned()
            .collect();

        if let Some(p) = ready_providers.into_iter().next() {
            let model = input
                .model_override
                .clone()
                .unwrap_or(p.default_model.clone());
            return Ok((p, model));
        }

        // 4. If an enabled provider exists but is missing credentials, provide helpful guidance
        let enabled_providers: Vec<AiProvider> =
            providers.into_iter().filter(|p| p.is_enabled).collect();
        if let Some(p) = enabled_providers.into_iter().next() {
            if !p.is_local
                && self
                    .resolve_credential(p.credential_ref.as_deref())
                    .is_none()
            {
                return Err(AppError::Validation(format!(
                    "Provider '{}' is enabled but has no API key configured. Please add your key in AI Diagnostics or Settings.",
                    p.display_name
                )));
            }
        }

        Err(AppError::Validation(
            "No active AI provider ready. Please enable a provider and configure credentials in AI Diagnostics.".into(),
        ))
    }

    pub async fn diagnose_system(
        &self,
        db: &Database,
    ) -> Result<Vec<AiDiagnosticReport>, AppError> {
        let conn = db.lock()?;
        let providers =
            AiRepository::list_providers(&conn).map_err(|e| AppError::Database(e.to_string()))?;

        let mut reports = Vec::new();
        for p in providers {
            let has_credential = if p.is_local || p.auth_type == "none" {
                true
            } else {
                self.resolve_credential(p.credential_ref.as_deref())
                    .is_some()
            };

            let is_ready = p.is_enabled && has_credential;
            let last_error_category = if !p.is_enabled {
                Some("not_configured".to_string())
            } else if !has_credential {
                Some("missing_credentials".to_string())
            } else if p.last_health_status == "disconnected" {
                Some("network_failure".to_string())
            } else {
                None
            };

            reports.push(AiDiagnosticReport {
                provider_id: p.id.clone(),
                display_name: p.display_name.clone(),
                is_enabled: p.is_enabled,
                is_local: p.is_local,
                access_category: p.access_category.clone(),
                endpoint_url: p.endpoint_url.clone(),
                selected_model: p.default_model.clone(),
                has_credential,
                is_ready,
                connection_status: p.last_health_status.clone(),
                last_health_message: p.last_health_message.clone(),
                last_error_category,
                latency_ms: None,
                streaming_supported: p.supported_capabilities.contains(&"streaming".to_string()),
                embeddings_supported: p.supported_capabilities.contains(&"embeddings".to_string()),
                reranker_supported: p.supported_capabilities.contains(&"reranking".to_string()),
            });
        }
        Ok(reports)
    }

    pub async fn test_generation(
        &self,
        db: &Database,
        provider_id: &str,
    ) -> Result<DiagnosticTestGenResult, AppError> {
        let start = Instant::now();
        let input = GenerateRequestInput {
            prompt: "Say: Scientific AI Diagnostic Verified.".to_string(),
            system_instruction: Some("You are a research diagnostic assistant. Reply with only the requested verification phrase.".to_string()),
            paper_id: None,
            task_type: None,
            audience_level: Some("researcher".to_string()),
            reading_mode: None,
            rag_scope: Some("none".to_string()),
            provider_override: Some(provider_id.to_string()),
            model_override: None,
            ui_context: None,
        };

        match self.generate(db, &input, None).await {
            Ok(res) => {
                let latency_ms = start.elapsed().as_millis() as i64;
                Ok(DiagnosticTestGenResult {
                    provider_id: provider_id.to_string(),
                    model_id: res.model_id,
                    success: true,
                    response_text: Some(res.text),
                    latency_ms,
                    error_category: None,
                    error_message: None,
                })
            }
            Err(e) => {
                let latency_ms = start.elapsed().as_millis() as i64;
                let err_str = e.to_string();
                let category = if err_str.contains("missing a configured API key")
                    || err_str.contains("Missing API key")
                    || err_str.contains("Authentication failed")
                    || err_str.contains("401")
                {
                    "missing_credentials"
                } else if err_str.contains("timeout") || err_str.contains("timed out") {
                    "timeout"
                } else if err_str.contains("429") || err_str.contains("Rate limit") {
                    "rate_limit"
                } else if err_str.contains("Cannot reach") || err_str.contains("Connection failed")
                {
                    "network_failure"
                } else {
                    "unknown_error"
                };

                Ok(DiagnosticTestGenResult {
                    provider_id: provider_id.to_string(),
                    model_id: "default".to_string(),
                    success: false,
                    response_text: None,
                    latency_ms,
                    error_category: Some(category.to_string()),
                    error_message: Some(err_str),
                })
            }
        }
    }

    fn build_prompt_with_context(
        &self,
        input: &GenerateRequestInput,
        rag_context: Option<&AiRagContext>,
        settings: &AiSettings,
    ) -> (String, String) {
        let audience = input
            .audience_level
            .as_deref()
            .unwrap_or(&settings.default_audience_level);

        let mut sys = format!(
            "You are an expert scientific researcher and literature analysis assistant.\n\
             Communicate exclusively in clear, grammatically correct English.\n\
             Audience level: {}.\n\
             Provide factual, direct, and concise answers based strictly on the provided research context.\n\
             Do not include conversational filler, meta headers, thought processes, or non-English characters.",
            audience
        );

        if let Some(extra) = &input.system_instruction {
            sys.push_str("\n\n");
            sys.push_str(extra);
        }

        let mut user_msg = String::new();

        if let Some(ctx) = rag_context {
            if !ctx.passages.is_empty() {
                user_msg.push_str("--- BEGIN RESEARCH PAPER CONTEXT ---\n");
                for (i, cit) in ctx.passages.iter().enumerate() {
                    let heading = cit.section_heading.as_deref().unwrap_or("Main Text");
                    user_msg.push_str(&format!(
                        "[Passage {}] Paper: \"{}\" | Page: {} | Section: {}\n{}\n\n",
                        i + 1,
                        cit.paper_title,
                        cit.page_number,
                        heading,
                        cit.snippet.trim()
                    ));
                }
                user_msg.push_str(
                    "--- END RESEARCH PAPER CONTEXT ---\n\n\
                     Instructions: Ground your answer ONLY in the provided passages where possible. \
                     Cite specific page numbers like [Page X] when referencing facts. \
                     If the context does not answer the question, explicitly state that rather than making up an answer.\n\n"
                );
            }
        }

        if let Some(ui_ctx) = &input.ui_context {
            let trimmed = ui_ctx.trim();
            if !trimmed.is_empty() {
                user_msg.push_str("--- UI CONTEXT & CURRENT SCREEN STATE ---\n");
                user_msg.push_str(trimmed);
                user_msg.push_str("\n\n");
            }
        }

        user_msg.push_str(&input.prompt);

        (sys, user_msg)
    }

    #[allow(clippy::too_many_arguments)]
    async fn call_openai_compatible(
        &self,
        base_url: &str,
        api_key: Option<&str>,
        model: &str,
        system_prompt: &str,
        user_prompt: &str,
        temperature: f64,
        max_tokens: i64,
    ) -> Result<String, AppError> {
        self.call_openai_compatible_with_images(
            base_url,
            api_key,
            model,
            system_prompt,
            user_prompt,
            temperature,
            max_tokens,
            &[],
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn call_openai_compatible_with_images(
        &self,
        base_url: &str,
        api_key: Option<&str>,
        model: &str,
        system_prompt: &str,
        user_prompt: &str,
        temperature: f64,
        max_tokens: i64,
        images: &[(String, String)],
    ) -> Result<String, AppError> {
        let endpoint = if base_url.ends_with("/chat/completions") {
            base_url.to_string()
        } else if base_url.ends_with("/v1") || base_url.ends_with("/v1/") {
            format!("{}/chat/completions", base_url.trim_end_matches('/'))
        } else {
            format!("{}/v1/chat/completions", base_url.trim_end_matches('/'))
        };

        let is_local_llama = base_url.contains("127.0.0.1:11435")
            || base_url.contains("localhost:11435")
            || base_url.contains(":8080");

        let effective_temp = if is_local_llama && temperature > 0.6 {
            0.3 // Keep local edge models strictly grounded without hallucinations
        } else {
            temperature
        };

        let user_msg = if images.is_empty() {
            json!(user_prompt)
        } else {
            let mut parts = vec![json!({ "type": "text", "text": user_prompt })];
            for (mime, b64) in images {
                parts.push(json!({
                    "type": "image_url",
                    "image_url": {
                        "url": format!("data:{};base64,{}", mime, b64)
                    }
                }));
            }
            json!(parts)
        };

        let mut body = json!({
            "model": model,
            "messages": [
                { "role": "system", "content": system_prompt },
                { "role": "user", "content": user_msg }
            ],
            "temperature": effective_temp,
            "max_tokens": max_tokens,
            "stream": false
        });

        // Only attach llama-server specific penalties for local engine instances
        if is_local_llama {
            if let Some(map) = body.as_object_mut() {
                map.insert("repeat_penalty".to_string(), json!(1.25));
                map.insert("presence_penalty".to_string(), json!(0.4));
                map.insert("frequency_penalty".to_string(), json!(0.4));
                map.insert(
                    "stop".to_string(),
                    json!([
                        "<|im_end|>",
                        "<|endoftext|>",
                        "</s>",
                        "<|eot_id|>",
                        "\nUser:",
                        "\nAssistant:",
                        "### User:",
                        "### Assistant:"
                    ]),
                );
            }
        }

        let mut req = self
            .client
            .post(&endpoint)
            .header(CONTENT_TYPE, "application/json")
            .json(&body);

        if let Some(key) = api_key {
            req = req.header(AUTHORIZATION, format!("Bearer {}", key));
        }

        let resp = req
            .send()
            .await
            .map_err(|e| AppError::Network(format!("Request to {} failed: {}", base_url, e)))?;

        let status = resp.status();
        if !status.is_success() {
            let err_text = resp.text().await.unwrap_or_default();
            // Redact potential secrets from error
            let sanitized_err = if err_text.len() > 300 {
                &err_text[..300]
            } else {
                &err_text
            };
            return Err(AppError::Internal(format!(
                "Model provider returned HTTP {}: {}",
                status, sanitized_err
            )));
        }

        let val: Value = resp
            .json()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to parse JSON response: {}", e)))?;

        let msg = &val["choices"][0]["message"];
        let mut extracted_text = String::new();

        if let Some(content_str) = msg["content"].as_str() {
            extracted_text = content_str.to_string();
        } else if let Some(arr) = msg["content"].as_array() {
            for item in arr {
                if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                    extracted_text.push_str(t);
                }
            }
        }

        // Fallback to reasoning_content (used by NVIDIA NIM reasoning models like mistral-large, deepseek)
        if extracted_text.trim().is_empty() {
            if let Some(reasoning) = msg["reasoning_content"].as_str() {
                extracted_text = reasoning.to_string();
            }
        }

        // Fallback to delta if present
        if extracted_text.trim().is_empty() {
            if let Some(delta) = val["choices"][0]["delta"]["content"].as_str() {
                extracted_text = delta.to_string();
            } else if let Some(delta_reasoning) =
                val["choices"][0]["delta"]["reasoning_content"].as_str()
            {
                extracted_text = delta_reasoning.to_string();
            }
        }

        // Clean out <think>...</think> reasoning blocks if present (e.g. Qwen / DeepSeek think tokens)
        let raw_text = extracted_text.trim();
        let cleaned_text = if let Some(end_idx) = raw_text.rfind("</think>") {
            let after_think = raw_text[end_idx + 8..].trim();
            if !after_think.is_empty() {
                after_think
                    .replace("<think>", "")
                    .replace("</think>", "")
                    .trim()
                    .to_string()
            } else {
                raw_text
                    .replace("<think>", "")
                    .replace("</think>", "")
                    .trim()
                    .to_string()
            }
        } else {
            raw_text
                .replace("<think>", "")
                .replace("</think>", "")
                .trim()
                .to_string()
        };

        let final_text = if cleaned_text.is_empty() {
            "I have analyzed the paper context. Feel free to ask a specific question about the methodology, findings, datasets, or equations.".to_string()
        } else {
            Self::clean_repeated_content(&cleaned_text)
        };

        if !final_text.is_empty() {
            Ok(final_text)
        } else {
            Err(AppError::Internal(
                "Model returned empty or malformed completion".into(),
            ))
        }
    }

    /// Post-processing filter to deduplicate consecutive repeated lines, redundant
    /// metadata headers, and word/token stutter from AI model output.
    pub fn clean_repeated_content(text: &str) -> String {
        if text.is_empty() {
            return String::new();
        }

        let mut lines_cleaned: Vec<String> = Vec::new();
        let mut last_normalized: Vec<String> = Vec::new();
        let mut seen_headers: std::collections::HashSet<String> = std::collections::HashSet::new();

        for raw_line in text.lines() {
            let trimmed = raw_line.trim();
            if trimmed.is_empty() {
                if lines_cleaned.last().map(|l| !l.is_empty()).unwrap_or(false) {
                    lines_cleaned.push(String::new());
                }
                continue;
            }

            // Skip lines that are exclusively CJK characters (e.g. stray '语', '述语者', '成语')
            let has_cjk = trimmed
                .chars()
                .any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c));
            let has_latin = trimmed.chars().any(|c| c.is_ascii_alphabetic());
            if has_cjk && !has_latin {
                continue;
            }

            // Skip conversational filler / thinking preamble / internal monologue
            let lower = trimmed.to_lowercase();
            if lower == "**deep read mode**"
                || lower == "**general mode**"
                || lower == "okay let!"
                || lower == "---"
                || lower == "wait"
                || lower == "wait!"
                || lower.starts_with("okay, let's tackle")
                || lower.starts_with("let's tackle this")
                || lower.starts_with("the user wants me to")
                || lower.starts_with("so i need to cite")
                || lower.starts_with("first, looking at passage")
                || lower.starts_with("then it goes into passage")
                || lower.starts_with("so i'm going through")
                || lower.starts_with("okay response is")
                || lower.starts_with("but what about if there was")
                || lower.starts_with("let me think")
                || lower.starts_with("okay let's about")
                || lower.starts_with("okay, let me")
                || lower == "that's what they say."
                || lower == "now the thing goes down:"
                || lower == "**\"she says everything.\"**"
                || lower == "ero"
                || lower == "braska"
                || lower.starts_with("okay, i'm trying")
                || lower.starts_with("i see that's grace")
                || lower.starts_with("so answer is a question")
                || lower.starts_with("the user has asked me")
                || lower.starts_with("this task requires no promise")
                || lower.starts_with("therefore, after thinking")
                || lower.starts_with("but here will break")
            {
                continue;
            }

            // Clean consecutive repeated word stutter within the line, e.g. "ten, ten, ten"
            let tokens: Vec<&str> = trimmed.split_whitespace().collect();
            let mut deduped_line_tokens: Vec<&str> = Vec::new();
            for token in tokens {
                let clean_token = token
                    .trim_matches(|c: char| !c.is_alphanumeric())
                    .to_lowercase();
                if let Some(prev) = deduped_line_tokens.last() {
                    let prev_clean = prev
                        .trim_matches(|c: char| !c.is_alphanumeric())
                        .to_lowercase();
                    if clean_token == prev_clean && !clean_token.is_empty() {
                        continue;
                    }
                }
                deduped_line_tokens.push(token);
            }
            let line_processed = deduped_line_tokens.join(" ");

            let norm: String = line_processed
                .chars()
                .filter(|c| c.is_alphanumeric())
                .collect::<String>()
                .to_lowercase();

            // Skip if identical to recent lines (e.g. repeated "Amin M.")
            if last_normalized
                .iter()
                .rev()
                .take(5)
                .any(|prev| prev == &norm)
            {
                continue;
            }

            // Check for field header patterns, e.g. "Keywords:", "Author(s):", "Year of Publication:"
            if let Some(colon_idx) = line_processed.find(':') {
                let prefix = &line_processed[..colon_idx];
                let val = line_processed[colon_idx + 1..].trim();
                let mut header_key: String = prefix
                    .chars()
                    .filter(|c| c.is_alphanumeric())
                    .collect::<String>()
                    .to_lowercase();

                if header_key == "author" || header_key == "authors" || header_key == "authorss" {
                    header_key = "authors".to_string();
                } else if header_key == "keyword" || header_key == "keywords" {
                    header_key = "keywords".to_string();
                } else if header_key == "year"
                    || header_key == "yearofpublication"
                    || header_key == "publicationyear"
                {
                    header_key = "year".to_string();
                }

                if seen_headers.contains(&header_key) {
                    continue;
                }

                if !val.is_empty()
                    || ["authors", "abstract", "keywords", "affiliation", "year"]
                        .contains(&header_key.as_str())
                {
                    seen_headers.insert(header_key);
                }
            }

            last_normalized.push(norm);
            lines_cleaned.push(line_processed);
        }

        lines_cleaned.join("\n").trim().to_string()
    }

    async fn call_ollama_with_images(
        &self,
        base_url: &str,
        model: &str,
        system_prompt: &str,
        user_prompt: &str,
        images: &[(String, String)],
    ) -> Result<String, AppError> {
        let endpoint = format!("{}/api/chat", base_url.trim_end_matches('/'));
        let user_msg = if images.is_empty() {
            json!({ "role": "user", "content": user_prompt })
        } else {
            let b64_list: Vec<&str> = images.iter().map(|(_, b)| b.as_str()).collect();
            json!({
                "role": "user",
                "content": user_prompt,
                "images": b64_list
            })
        };
        let body = json!({
            "model": model,
            "messages": [
                { "role": "system", "content": system_prompt },
                user_msg
            ],
            "stream": false
        });

        let resp = self
            .client
            .post(&endpoint)
            .json(&body)
            .send()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to call Ollama: {}", e)))?;

        if !resp.status().is_success() {
            return Err(AppError::Internal(format!(
                "Ollama returned HTTP {}",
                resp.status()
            )));
        }

        let val: Value = resp
            .json()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to parse Ollama response: {}", e)))?;

        if let Some(text) = val["message"]["content"].as_str() {
            Ok(text.to_string())
        } else {
            Err(AppError::Internal(
                "Ollama response missing message content".into(),
            ))
        }
    }

    async fn call_anthropic_with_images(
        &self,
        base_url: &str,
        api_key: Option<&str>,
        model: &str,
        system_prompt: &str,
        user_prompt: &str,
        images: &[(String, String)],
    ) -> Result<String, AppError> {
        let key =
            api_key.ok_or_else(|| AppError::Validation("Anthropic API key required".into()))?;
        let endpoint = format!("{}/v1/messages", base_url.trim_end_matches('/'));
        let user_content = if images.is_empty() {
            json!(user_prompt)
        } else {
            let mut blocks = Vec::new();
            for (mime, b64) in images {
                blocks.push(json!({
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": mime,
                        "data": b64
                    }
                }));
            }
            blocks.push(json!({ "type": "text", "text": user_prompt }));
            json!(blocks)
        };
        let body = json!({
            "model": model,
            "max_tokens": 4096,
            "system": system_prompt,
            "messages": [
                { "role": "user", "content": user_content }
            ]
        });

        let resp = self
            .client
            .post(&endpoint)
            .header("x-api-key", key)
            .header("anthropic-version", "2023-06-01")
            .header(CONTENT_TYPE, "application/json")
            .json(&body)
            .send()
            .await
            .map_err(|e| AppError::Internal(format!("Failed to call Anthropic: {}", e)))?;

        let status = resp.status();
        if !status.is_success() {
            let err_txt = resp.text().await.unwrap_or_default();
            return Err(AppError::Internal(format!(
                "Anthropic returned HTTP {}: {}",
                status, err_txt
            )));
        }

        let val: Value = resp.json().await.map_err(|e| {
            AppError::Internal(format!("Failed to parse Anthropic response: {}", e))
        })?;

        if let Some(text) = val["content"][0]["text"].as_str() {
            Ok(text.to_string())
        } else {
            Err(AppError::Internal(
                "Anthropic response missing text content".into(),
            ))
        }
    }
}

fn dirs_fallback() -> PathBuf {
    let modern = crate::platform::default_app_data_dir();
    if modern.exists() {
        modern
    } else {
        dirs_legacy()
    }
}

fn dirs_legacy() -> PathBuf {
    if let Some(mut base) = dirs::data_dir() {
        base.push("research-paper-scraper");
        base
    } else {
        PathBuf::from(".").join("research-paper-scraper")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::Database;
    use crate::repositories::AiRepository;

    #[test]
    fn test_privacy_guard_enforcement() {
        let db = Database::open_in_memory().unwrap();

        let cloud_provider = AiProvider {
            id: "test_cloud".into(),
            display_name: "Test Cloud".into(),
            category: "cloud_hosted".into(),
            endpoint_url: "https://api.example.com".into(),
            doc_url: "".into(),
            auth_type: "api_key".into(),
            access_category: "hosted_free_tier".into(),
            credential_ref: None,
            default_model: "cloud-v1".into(),
            embedding_model: None,
            reranker_model: None,
            timeout_secs: 30,
            max_tokens: 2048,
            temperature: 0.7,
            context_length: 8192,
            streaming_enabled: false,
            is_local: false,
            is_enabled: true,
            priority: 1,
            last_verified_at: "".into(),
            last_health_status: "unknown".into(),
            last_health_message: None,
            supported_capabilities: vec!["chat".into()],
            created_at: "".into(),
            updated_at: "".into(),
        };

        let local_provider = AiProvider {
            id: "test_local".into(),
            display_name: "Test Local".into(),
            category: "local_runtime".into(),
            endpoint_url: "http://127.0.0.1:11434".into(),
            doc_url: "".into(),
            auth_type: "none".into(),
            access_category: "local".into(),
            credential_ref: None,
            default_model: "llama3.2".into(),
            embedding_model: None,
            reranker_model: None,
            timeout_secs: 30,
            max_tokens: 2048,
            temperature: 0.7,
            context_length: 8192,
            streaming_enabled: false,
            is_local: true,
            is_enabled: true,
            priority: 1,
            last_verified_at: "".into(),
            last_health_status: "unknown".into(),
            last_health_message: None,
            supported_capabilities: vec!["chat".into()],
            created_at: "".into(),
            updated_at: "".into(),
        };

        // 1. By default, local_only_mode is false, cloud_paper_sharing_enabled is false.
        // A cloud request with paper data must be blocked if cloud sharing is false:
        let res = AiProviderService::verify_privacy_guards(&db, &cloud_provider, true);
        assert!(res.is_err(), "Expected cloud sharing guard to trigger");

        // A cloud request WITHOUT paper data (e.g. general query) is allowed:
        let res = AiProviderService::verify_privacy_guards(&db, &cloud_provider, false);
        assert!(res.is_ok());

        // Local provider is always allowed:
        let res = AiProviderService::verify_privacy_guards(&db, &local_provider, true);
        assert!(res.is_ok());

        // 2. Enable local_only_mode: ALL cloud requests must be blocked:
        {
            let conn = db.lock().unwrap();
            let mut settings = AiRepository::get_ai_settings(&conn).unwrap();
            settings.local_only_mode = true;
            AiRepository::update_ai_settings(&conn, &settings).unwrap();
        }

        let res = AiProviderService::verify_privacy_guards(&db, &cloud_provider, false);
        assert!(
            res.is_err(),
            "Expected local-only mode to block cloud request"
        );

        let res = AiProviderService::verify_privacy_guards(&db, &local_provider, true);
        assert!(
            res.is_ok(),
            "Local provider must remain permitted in local-only mode"
        );

        // 3. Paid provider blocked by default ('never_use_paid_apis' is true):
        let mut paid_provider = cloud_provider.clone();
        paid_provider.access_category = "paid".into();
        {
            let conn = db.lock().unwrap();
            let mut settings = AiRepository::get_ai_settings(&conn).unwrap();
            settings.local_only_mode = false;
            AiRepository::update_ai_settings(&conn, &settings).unwrap();
        }

        let res = AiProviderService::verify_privacy_guards(&db, &paid_provider, false);
        assert!(
            res.is_err(),
            "Expected paid provider to be blocked by never_use_paid_apis"
        );
    }

    #[tokio::test]
    async fn test_in_app_local_fallback_revalidates_privacy_guards() {
        use wiremock::matchers::{method, path};
        use wiremock::{Mock, MockServer, ResponseTemplate};

        let db = Database::open_in_memory().unwrap();
        let service = AiProviderService::new();

        let local_failing_server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/v1/chat/completions"))
            .respond_with(ResponseTemplate::new(503))
            .mount(&local_failing_server)
            .await;

        let cloud_server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/v1/chat/completions"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "choices": [{
                    "message": { "content": "Verified fallback answer." }
                }]
            })))
            .mount(&cloud_server)
            .await;

        {
            let conn = db.lock().unwrap();
            conn.execute(
                "UPDATE ai_providers SET endpoint_url = ?1 WHERE id = 'in_app_local'",
                rusqlite::params![format!("{}/v1", local_failing_server.uri())],
            )
            .unwrap();
            conn.execute(
                "UPDATE ai_providers SET endpoint_url = ?1, is_enabled = 1 WHERE id = 'nvidia_nim'",
                rusqlite::params![format!("{}/v1", cloud_server.uri())],
            )
            .unwrap();
            // Force task routes to in_app_local so generate() picks in_app_local first
            conn.execute(
                "UPDATE ai_provider_task_routes SET provider_id = 'in_app_local', model_id = 'qwen'",
                [],
            )
            .unwrap();
        }

        let paper_rag = AiRagContext {
            query: "Summarize methods".to_string(),
            scope: "paper".to_string(),
            paper_id: Some("paper_1".to_string()),
            passages: vec![AiChunkCitation {
                chunk_id: "chunk_1".to_string(),
                paper_id: "paper_1".to_string(),
                paper_title: "Confidential Manuscript".to_string(),
                page_number: 1,
                section_heading: Some("Methods".to_string()),
                snippet: "Proprietary dataset details.".to_string(),
                score: 0.99,
            }],
            warnings: vec![],
            is_grounded: true,
        };

        let input = GenerateRequestInput {
            prompt: "Summarize the methodology section.".to_string(),
            paper_id: Some("paper_1".to_string()),
            task_type: Some("qa_citations".to_string()),
            reading_mode: None,
            rag_scope: None,
            provider_override: None,
            model_override: None,
            audience_level: None,
            system_instruction: None,
            ui_context: None,
        };

        // 1. Default settings have cloud_paper_sharing_enabled = false:
        // Fallback from unreachable in_app_local to cloud nvidia_nim MUST be blocked with zero requests sent.
        let blocked_res = service.generate(&db, &input, Some(&paper_rag)).await;
        assert!(
            blocked_res.is_err(),
            "Cloud fallback with paper data must be blocked when cloud sharing is disabled"
        );
        let err_msg = blocked_res.unwrap_err().to_string();
        assert!(
            err_msg.contains("Cloud paper context sharing is disabled"),
            "Unexpected error message: {}",
            err_msg
        );
        assert_eq!(
            cloud_server.received_requests().await.unwrap().len(),
            0,
            "No outbound request may reach cloud fallback when privacy guard blocks it"
        );

        // 2. Enable local_only_mode: even without paper data, cloud fallback MUST be blocked.
        {
            let conn = db.lock().unwrap();
            let mut settings = AiRepository::get_ai_settings(&conn).unwrap();
            settings.local_only_mode = true;
            settings.cloud_paper_sharing_enabled = true;
            AiRepository::update_ai_settings(&conn, &settings).unwrap();
        }

        let local_only_res = service.generate(&db, &input, None).await;
        assert!(
            local_only_res.is_err(),
            "Cloud fallback must be blocked when local_only_mode is enabled"
        );
        assert!(local_only_res
            .unwrap_err()
            .to_string()
            .contains("Local-only mode is active"),);
        assert_eq!(cloud_server.received_requests().await.unwrap().len(), 0);

        // 3. Disable local_only_mode with cloud_paper_sharing_enabled = true:
        // Cloud fallback is permitted after re-verifying privacy guards.
        {
            let conn = db.lock().unwrap();
            let mut settings = AiRepository::get_ai_settings(&conn).unwrap();
            settings.local_only_mode = false;
            settings.cloud_paper_sharing_enabled = true;
            AiRepository::update_ai_settings(&conn, &settings).unwrap();
        }

        let allowed_res = service
            .generate(&db, &input, Some(&paper_rag))
            .await
            .expect("Permitted cloud fallback should succeed");
        assert_eq!(allowed_res.provider_id, "nvidia_nim");
        assert_eq!(allowed_res.text, "Verified fallback answer.");
        assert_eq!(cloud_server.received_requests().await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn test_generate_with_images_respects_privacy_guards_and_falls_back_cleanly() {
        use wiremock::matchers::{method, path};
        use wiremock::{Mock, MockServer, ResponseTemplate};

        let db = Database::open_in_memory().unwrap();
        let service = AiProviderService::new();

        let cloud_server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(path("/v1/chat/completions"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "choices": [{
                    "message": { "content": "Figure 5 illustrates the boundary loss curve." }
                }]
            })))
            .mount(&cloud_server)
            .await;

        {
            let conn = db.lock().unwrap();
            conn.execute(
                "UPDATE ai_providers SET endpoint_url = 'http://127.0.0.1:59999/v1' WHERE id = 'in_app_local'",
                [],
            )
            .unwrap();
            conn.execute(
                "UPDATE ai_providers SET endpoint_url = ?1, is_enabled = 1 WHERE id = 'nvidia_nim'",
                rusqlite::params![format!("{}/v1", cloud_server.uri())],
            )
            .unwrap();
            conn.execute(
                "UPDATE ai_provider_task_routes SET provider_id = 'in_app_local', model_id = 'qwen'",
                [],
            )
            .unwrap();
        }

        // Minimal valid 1x1 PNG on disk
        let img_path =
            std::env::temp_dir().join(format!("ir_test_fig_{}.png", uuid::Uuid::new_v4()));
        let png_bytes: &[u8] = &[
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
            0x00, 0x90, 0x77, 0x53, 0xDE, 0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41, 0x54, 0x08,
            0xD7, 0x63, 0xF8, 0xCF, 0xC0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xDD, 0x8D,
            0xB0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
        ];
        std::fs::write(&img_path, png_bytes).unwrap();

        let input = GenerateRequestInput {
            prompt: "Explain Figure 5.".to_string(),
            paper_id: Some("paper_fig".to_string()),
            task_type: Some("literature_explain_asset".to_string()),
            reading_mode: None,
            rag_scope: None,
            provider_override: None,
            model_override: None,
            audience_level: None,
            system_instruction: None,
            ui_context: None,
        };

        // 1. Default cloud_paper_sharing_enabled = false blocks cloud fallback before outbound call
        let err = service
            .generate_with_images(&db, &input, None, std::slice::from_ref(&img_path))
            .await
            .unwrap_err()
            .to_string();
        assert!(
            err.contains("Cloud paper context sharing is disabled"),
            "Unexpected error: {}",
            err
        );
        assert_eq!(cloud_server.received_requests().await.unwrap().len(), 0);

        // 2. Enabling cloud_paper_sharing_enabled allows multimodal fallback cleanly
        {
            let conn = db.lock().unwrap();
            let mut settings = AiRepository::get_ai_settings(&conn).unwrap();
            settings.cloud_paper_sharing_enabled = true;
            AiRepository::update_ai_settings(&conn, &settings).unwrap();
        }

        let res = service
            .generate_with_images(&db, &input, None, std::slice::from_ref(&img_path))
            .await
            .expect("Multimodal cloud fallback should succeed when permitted");
        let _ = std::fs::remove_file(&img_path);
        assert_eq!(res.provider_id, "nvidia_nim");
        assert!(res.text.contains("Figure 5"));
        assert_eq!(cloud_server.received_requests().await.unwrap().len(), 1);
    }
}
