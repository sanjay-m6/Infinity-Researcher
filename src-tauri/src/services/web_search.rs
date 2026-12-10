//! Fallback Web Search adapter used when running literature discovery on non-Gemini LLMs
//! (such as OpenAI GPT/o1/o3 models that lack Gemini's built-in `google_search` tool).

use std::time::Duration;

use reqwest::Client;
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio_util::sync::CancellationToken;

use crate::domain::paper_orchestra::{OrchestratorSettings, WebSearchProvider};
use crate::services::scholar::{is_date_valid, ScholarClient};

/// Normalized web/scholarly search hit injected into LLM prompts.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebSearchHit {
    pub title: String,
    pub url: String,
    pub snippet: String,
    pub year: Option<i32>,
    pub source: String,
}

/// Errors raised during fallback web search execution.
#[derive(Debug, Error)]
pub enum WebSearchError {
    #[error("Web search cancelled")]
    Cancelled,
    #[error("HTTP request failed: {0}")]
    Http(#[from] reqwest::Error),
    #[error("Search provider error ({status}): {body}")]
    ProviderStatus { status: u16, body: String },
}

/// Configurable web search client supporting Tavily, Serper, and zero-key DuckDuckGo + Scholarly API.
#[derive(Debug, Clone)]
pub struct WebSearchAdapter {
    http: Client,
    provider: WebSearchProvider,
    tavily_key: Option<String>,
    serper_key: Option<String>,
    scholar: ScholarClient,
    tavily_endpoint: String,
    serper_endpoint: String,
    ddg_endpoint: String,
}

#[derive(Debug, Serialize)]
struct TavilyReq<'a> {
    api_key: &'a str,
    query: &'a str,
    max_results: usize,
    search_depth: &'a str,
}

#[derive(Debug, Deserialize)]
struct TavilyResp {
    #[serde(default)]
    results: Vec<TavilyResult>,
}

#[derive(Debug, Deserialize)]
struct TavilyResult {
    title: Option<String>,
    url: Option<String>,
    content: Option<String>,
}

#[derive(Debug, Serialize)]
struct SerperReq<'a> {
    q: &'a str,
    num: usize,
}

#[derive(Debug, Deserialize)]
struct SerperResp {
    #[serde(default)]
    organic: Vec<SerperOrganic>,
}

#[derive(Debug, Deserialize)]
struct SerperOrganic {
    title: Option<String>,
    link: Option<String>,
    snippet: Option<String>,
}

impl WebSearchAdapter {
    /// Builds a `WebSearchAdapter` from persisted settings + environment fallback.
    #[must_use]
    pub fn from_settings(settings: &OrchestratorSettings) -> Self {
        let tavily_key = settings
            .tavily_api_key
            .clone()
            .or_else(|| std::env::var("TAVILY_API_KEY").ok())
            .filter(|s| !s.trim().is_empty());
        let serper_key = settings
            .serper_api_key
            .clone()
            .or_else(|| std::env::var("SERPER_API_KEY").ok())
            .filter(|s| !s.trim().is_empty());
        let s2_key = settings
            .semantic_scholar_api_key
            .clone()
            .or_else(|| std::env::var("SEMANTIC_SCHOLAR_API_KEY").ok())
            .filter(|s| !s.trim().is_empty());

        Self {
            http: Client::new(),
            provider: settings.web_search_provider,
            tavily_key,
            serper_key,
            scholar: ScholarClient::new(s2_key),
            tavily_endpoint: "https://api.tavily.com/search".to_string(),
            serper_endpoint: "https://google.serper.dev/search".to_string(),
            ddg_endpoint: "https://html.duckduckgo.com/html/".to_string(),
        }
    }

    /// Overrides endpoints for deterministic `wiremock` integration testing.
    #[must_use]
    pub fn with_endpoints(
        mut self,
        tavily_endpoint: String,
        serper_endpoint: String,
        ddg_endpoint: String,
        scholar_base_url: String,
    ) -> Self {
        self.tavily_endpoint = tavily_endpoint;
        self.serper_endpoint = serper_endpoint;
        self.ddg_endpoint = ddg_endpoint;
        self.scholar = ScholarClient::with_base_url(scholar_base_url, None);
        self
    }

    /// Searches external sources using configured priority and formats results for prompt context.
    pub async fn search_for_literature(
        &self,
        query: &str,
        cutoff_date: &str,
        max_results: usize,
        cancel: &CancellationToken,
    ) -> Result<Vec<WebSearchHit>, WebSearchError> {
        if cancel.is_cancelled() {
            return Err(WebSearchError::Cancelled);
        }

        let effective = match self.provider {
            WebSearchProvider::Auto => {
                if self.tavily_key.is_some() {
                    WebSearchProvider::Tavily
                } else if self.serper_key.is_some() {
                    WebSearchProvider::Serper
                } else {
                    WebSearchProvider::DuckDuckGo
                }
            }
            explicit => explicit,
        };

        let mut hits = match effective {
            WebSearchProvider::Tavily => {
                if let Some(key) = &self.tavily_key {
                    match self.search_tavily(key, query, max_results, cancel).await {
                        Ok(res) => res,
                        Err(_) => self.search_ddg_and_s2(query, cutoff_date, cancel).await?,
                    }
                } else {
                    self.search_ddg_and_s2(query, cutoff_date, cancel).await?
                }
            }
            WebSearchProvider::Serper => {
                if let Some(key) = &self.serper_key {
                    match self.search_serper(key, query, max_results, cancel).await {
                        Ok(res) => res,
                        Err(_) => self.search_ddg_and_s2(query, cutoff_date, cancel).await?,
                    }
                } else {
                    self.search_ddg_and_s2(query, cutoff_date, cancel).await?
                }
            }
            WebSearchProvider::DuckDuckGo | WebSearchProvider::Auto => {
                self.search_ddg_and_s2(query, cutoff_date, cancel).await?
            }
        };

        hits.truncate(max_results);
        Ok(hits)
    }

    /// Renders search hits into a clean prompt block appended to LLM literature discovery prompts.
    #[must_use]
    pub fn format_hits_for_prompt(hits: &[WebSearchHit]) -> String {
        if hits.is_empty() {
            return "No external web results returned; rely conservatively on explicit scholarly citations matching the query."
                .to_string();
        }
        let mut lines = vec!["External Web & Scholarly Search Results:".to_string()];
        for (idx, h) in hits.iter().enumerate() {
            let year_tag = h.year.map(|y| format!(" ({y})")).unwrap_or_default();
            lines.push(format!(
                "{}. {}{} [{}]\n   URL: {}\n   Snippet: {}",
                idx + 1,
                h.title,
                year_tag,
                h.source,
                h.url,
                h.snippet
            ));
        }
        lines.join("\n")
    }

    async fn search_tavily(
        &self,
        api_key: &str,
        query: &str,
        max_results: usize,
        cancel: &CancellationToken,
    ) -> Result<Vec<WebSearchHit>, WebSearchError> {
        let req = self
            .http
            .post(&self.tavily_endpoint)
            .json(&TavilyReq {
                api_key,
                query,
                max_results,
                search_depth: "basic",
            })
            .timeout(Duration::from_secs(12));

        let resp = tokio::select! {
            _ = cancel.cancelled() => return Err(WebSearchError::Cancelled),
            res = req.send() => res?,
        };
        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            let body = resp.text().await.unwrap_or_default();
            return Err(WebSearchError::ProviderStatus { status, body });
        }
        let parsed: TavilyResp = resp.json().await?;
        Ok(parsed
            .results
            .into_iter()
            .filter_map(|r| {
                Some(WebSearchHit {
                    title: r.title?,
                    url: r.url.unwrap_or_default(),
                    snippet: r.content.unwrap_or_default(),
                    year: None,
                    source: "tavily".to_string(),
                })
            })
            .collect())
    }

    async fn search_serper(
        &self,
        api_key: &str,
        query: &str,
        max_results: usize,
        cancel: &CancellationToken,
    ) -> Result<Vec<WebSearchHit>, WebSearchError> {
        let req = self
            .http
            .post(&self.serper_endpoint)
            .header("X-API-KEY", api_key)
            .json(&SerperReq {
                q: query,
                num: max_results,
            })
            .timeout(Duration::from_secs(12));

        let resp = tokio::select! {
            _ = cancel.cancelled() => return Err(WebSearchError::Cancelled),
            res = req.send() => res?,
        };
        if !resp.status().is_success() {
            let status = resp.status().as_u16();
            let body = resp.text().await.unwrap_or_default();
            return Err(WebSearchError::ProviderStatus { status, body });
        }
        let parsed: SerperResp = resp.json().await?;
        Ok(parsed
            .organic
            .into_iter()
            .filter_map(|r| {
                Some(WebSearchHit {
                    title: r.title?,
                    url: r.link.unwrap_or_default(),
                    snippet: r.snippet.unwrap_or_default(),
                    year: None,
                    source: "serper".to_string(),
                })
            })
            .collect())
    }

    async fn search_ddg_and_s2(
        &self,
        query: &str,
        cutoff_date: &str,
        cancel: &CancellationToken,
    ) -> Result<Vec<WebSearchHit>, WebSearchError> {
        let mut hits = Vec::new();

        // Zero-key Semantic Scholar query first
        if let Ok(Some(paper)) = self
            .scholar
            .s2_title_search(query, None, Duration::from_secs(5), cancel)
            .await
        {
            if is_date_valid(paper.publication_date.as_deref(), paper.year, cutoff_date) {
                if let Some(title) = paper.title {
                    hits.push(WebSearchHit {
                        title,
                        url: "https://www.semanticscholar.org".to_string(),
                        snippet: paper.abstract_text.unwrap_or_default(),
                        year: paper.year,
                        source: "semantic_scholar".to_string(),
                    });
                }
            }
        }

        // DuckDuckGo HTML fallback for broader paper discovery
        let ddg_req = self
            .http
            .get(&self.ddg_endpoint)
            .query(&[("q", query)])
            .header(
                "User-Agent",
                concat!(
                    "InfinityResearcher/",
                    env!("CARGO_PKG_VERSION"),
                    " (desktop-research-assistant)"
                ),
            )
            .timeout(Duration::from_secs(10));

        if let Ok(resp) = tokio::select! {
            _ = cancel.cancelled() => return Err(WebSearchError::Cancelled),
            res = ddg_req.send() => res,
        } {
            if resp.status().is_success() {
                if let Ok(html) = resp.text().await {
                    hits.extend(parse_ddg_html(&html));
                }
            }
        }

        Ok(hits)
    }
}

fn parse_ddg_html(html: &str) -> Vec<WebSearchHit> {
    let doc = Html::parse_document(html);
    let Ok(title_sel) = Selector::parse("a.result__a") else {
        return Vec::new();
    };
    let Ok(snippet_sel) = Selector::parse("a.result__snippet, div.result__snippet") else {
        return Vec::new();
    };

    let titles: Vec<_> = doc.select(&title_sel).collect();
    let snippets: Vec<_> = doc.select(&snippet_sel).collect();

    titles
        .into_iter()
        .enumerate()
        .filter_map(|(idx, anchor)| {
            let title = anchor
                .text()
                .collect::<Vec<_>>()
                .join("")
                .trim()
                .to_string();
            if title.is_empty() {
                return None;
            }
            let url = anchor.value().attr("href").unwrap_or_default().to_string();
            let snippet = snippets
                .get(idx)
                .map(|s| s.text().collect::<Vec<_>>().join("").trim().to_string())
                .unwrap_or_default();
            Some(WebSearchHit {
                title,
                url,
                snippet,
                year: None,
                source: "duckduckgo".to_string(),
            })
        })
        .collect()
}
