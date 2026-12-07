//! Step 2A: `HybridLiteratureAgent` — concurrent web/search discovery, sequential Semantic Scholar
//! verification with cutoff filtering, citation key assignment, `references.bib` + `citation_map.json`
//! + `outline_v1.json` generation, and Introduction + Related Work synthesis.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use futures_util::stream::{FuturesUnordered, StreamExt};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

use crate::agents::{emit_log, AgentError, EventTx};
use crate::domain::paper_orchestra::{
    CandidatePaper, CitationMapEntry, DiscoveryResult, Outline, PaperData, RunConfig,
};
use crate::prompts::literature::{
    build_discovery_prompt, build_intro_related_work_writer_prompt, DiscoveryMode,
};
use crate::services::llm::LlmClient;
use crate::services::parsers::{parse_json_typed, parse_latex_results};
use crate::services::scholar::{is_date_valid, ScholarClient};

#[derive(Debug, Clone)]
struct SearchTask {
    section_name: String,
    query: String,
    mode: DiscoveryMode,
}

#[derive(Debug, Clone)]
struct SectionCandidate {
    section_name: String,
    candidate: CandidatePaper,
}

/// Consolidated outputs emitted by `HybridLiteratureAgent`.
#[derive(Debug, Clone)]
pub struct LiteratureOutputs {
    pub collected_papers: Vec<PaperData>,
    pub citation_map: Vec<CitationMapEntry>,
    pub references_bib: String,
    pub outline_v1: Outline,
    pub updated_template_tex: String,
}

/// Runs the complete 3-phase `HybridLiteratureAgent` with configurable S2 delay (default `1.0s`).
#[allow(clippy::too_many_arguments)]
pub async fn run_literature_agent(
    llm: &dyn LlmClient,
    scholar: &ScholarClient,
    config: &RunConfig,
    outline: &Outline,
    template_tex: &str,
    idea_md: &str,
    experimental_log_md: &str,
    guidelines_md: &str,
    s2_sequential_delay: Duration,
    events: &EventTx,
    cancel: &CancellationToken,
) -> Result<LiteratureOutputs, AgentError> {
    if cancel.is_cancelled() {
        return Err(AgentError::Cancelled);
    }

    // Phase 1a: Collect discovery search tasks across Intro, Related Work, and Section Hints
    let tasks = build_search_tasks(outline);
    emit_log(
        events,
        &config.run_id,
        "literature",
        "info",
        format!(
            "Phase 1a: Launching {} literature discovery queries (concurrency=10)",
            tasks.len()
        ),
    );

    let raw_candidates = discover_candidates_parallel(
        llm,
        &config.writer_model_name,
        &config.research_cutoff,
        &tasks,
        events,
        &config.run_id,
        cancel,
    )
    .await?;

    emit_log(
        events,
        &config.run_id,
        "literature",
        "info",
        format!(
            "Phase 1b: Verifying {} unique candidate titles against Semantic Scholar (cutoff <= {})",
            raw_candidates.len(),
            config.research_cutoff
        ),
    );

    // Phase 1b: Sequential Semantic Scholar verification with deduplication & cutoff enforcement
    let collected_papers = verify_candidates_sequential(
        scholar,
        raw_candidates,
        &config.research_cutoff,
        s2_sequential_delay,
        events,
        &config.run_id,
        cancel,
    )
    .await?;

    // Phase 2: Generate references.bib, citation_map.json, outline_v1.json
    let references_bib = render_bibtex(&collected_papers);
    let citation_map: Vec<CitationMapEntry> = collected_papers.iter().map(Into::into).collect();
    let outline_v1 = inject_citations_into_outline(outline, &collected_papers);

    let out_dir = Path::new(&config.output_dir);
    let latex_dir = out_dir.join("latex_writeup");
    tokio::fs::create_dir_all(&latex_dir).await?;

    tokio::fs::write(out_dir.join("references.bib"), references_bib.as_bytes()).await?;
    tokio::fs::write(latex_dir.join("references.bib"), references_bib.as_bytes()).await?;
    tokio::fs::write(
        out_dir.join("citation_map.json"),
        serde_json::to_string_pretty(&citation_map)?.as_bytes(),
    )
    .await?;
    tokio::fs::write(
        out_dir.join("outline_v1.json"),
        serde_json::to_string_pretty(&outline_v1)?.as_bytes(),
    )
    .await?;

    // Phase 3: Write Introduction and Related Work into updated_template.tex
    let min_citations = ((collected_papers.len() as f64) * 0.9).floor() as usize;
    emit_log(
        events,
        &config.run_id,
        "literature",
        "info",
        format!(
            "Phase 3: Synthesizing Introduction & Related Work across {} verified papers (min citations={})",
            collected_papers.len(),
            min_citations
        ),
    );

    let outline_v1_str = serde_json::to_string_pretty(&outline_v1)?;
    let papers_str = serde_json::to_string_pretty(&citation_map)?;
    let (writer_sys, writer_user) = build_intro_related_work_writer_prompt(
        template_tex,
        idea_md,
        experimental_log_md,
        &outline_v1_str,
        &papers_str,
        min_citations,
        &config.research_cutoff,
        guidelines_md,
    );

    let raw_tex = llm
        .generate_text(
            &config.writer_model_name,
            Some(&writer_sys),
            &writer_user,
            0.4,
            cancel,
        )
        .await?;
    let updated_template_tex = sanitize_cleveref_typo(&parse_latex_results(&raw_tex));
    tokio::fs::write(
        out_dir.join("updated_template.tex"),
        updated_template_tex.as_bytes(),
    )
    .await?;

    Ok(LiteratureOutputs {
        collected_papers,
        citation_map,
        references_bib,
        outline_v1,
        updated_template_tex,
    })
}

fn build_search_tasks(outline: &Outline) -> Vec<SearchTask> {
    let mut tasks = Vec::new();
    for q in &outline
        .intro_related_work_plan
        .introduction_strategy
        .search_directions
    {
        if !q.trim().is_empty() {
            tasks.push(SearchTask {
                section_name: "Introduction".to_string(),
                query: q.clone(),
                mode: DiscoveryMode::Exploration,
            });
        }
    }

    for rw in &outline
        .intro_related_work_plan
        .related_work_strategy
        .subsections
    {
        let sec = format!("Related Work: {}", rw.subsection_title);
        for q in &rw.limitation_search_queries {
            if !q.trim().is_empty() {
                tasks.push(SearchTask {
                    section_name: sec.clone(),
                    query: q.clone(),
                    mode: DiscoveryMode::Exploration,
                });
            }
        }
    }

    for sec in &outline.section_plan {
        for sub in &sec.subsections {
            if let Some(hints) = &sub.citation_hints {
                let sec_label = format!("{} - {}", sec.section_title, sub.subsection_title);
                for hint in hints {
                    if !hint.trim().is_empty() {
                        tasks.push(SearchTask {
                            section_name: sec_label.clone(),
                            query: hint.clone(),
                            mode: DiscoveryMode::Targeted,
                        });
                    }
                }
            }
        }
    }

    tasks
}

async fn discover_candidates_parallel(
    llm: &dyn LlmClient,
    model_name: &str,
    cutoff_date: &str,
    tasks: &[SearchTask],
    events: &EventTx,
    run_id: &str,
    cancel: &CancellationToken,
) -> Result<Vec<SectionCandidate>, AgentError> {
    let sem = Arc::new(Semaphore::new(10));
    let mut futs = FuturesUnordered::new();

    for task in tasks {
        let sem_ref = &sem;
        let t = task.clone();
        futs.push(async move {
            let Ok(_permit) = sem_ref.acquire().await else {
                return Ok(Vec::new());
            };
            let temp = match t.mode {
                DiscoveryMode::Targeted => 0.1,
                DiscoveryMode::Exploration => 0.4,
            };
            let (sys, user) =
                build_discovery_prompt(&t.section_name, &t.query, t.mode, cutoff_date);

            let mut last_err = None;
            for _attempt in 0..3usize {
                if cancel.is_cancelled() {
                    return Err(AgentError::Cancelled);
                }
                match llm
                    .generate_with_search(
                        model_name,
                        Some(&sys),
                        &user,
                        &t.query,
                        cutoff_date,
                        temp,
                        cancel,
                    )
                    .await
                {
                    Ok(raw) => match parse_json_typed::<DiscoveryResult>(&raw) {
                        Ok(parsed) if !parsed.candidates.is_empty() => {
                            return Ok(parsed
                                .candidates
                                .into_iter()
                                .map(|c| SectionCandidate {
                                    section_name: t.section_name.clone(),
                                    candidate: c,
                                })
                                .collect());
                        }
                        Ok(_) => last_err = Some("Empty candidate array".to_string()),
                        Err(e) => last_err = Some(e.to_string()),
                    },
                    Err(e) => {
                        if cancel.is_cancelled() {
                            return Err(AgentError::Cancelled);
                        }
                        last_err = Some(e.to_string());
                    }
                }
            }

            emit_log(
                events,
                run_id,
                "literature",
                "warn",
                format!(
                    "Discovery query `{}` failed after 3 attempts: {}",
                    t.query,
                    last_err.unwrap_or_default()
                ),
            );
            Ok::<Vec<SectionCandidate>, AgentError>(Vec::new())
        });
    }

    let mut all = Vec::new();
    while let Some(res) = futs.next().await {
        if cancel.is_cancelled() {
            return Err(AgentError::Cancelled);
        }
        all.extend(res?);
    }
    Ok(all)
}

async fn verify_candidates_sequential(
    scholar: &ScholarClient,
    raw_candidates: Vec<SectionCandidate>,
    cutoff_date: &str,
    delay: Duration,
    events: &EventTx,
    run_id: &str,
    cancel: &CancellationToken,
) -> Result<Vec<PaperData>, AgentError> {
    let mut seen_norm_titles = HashSet::new();
    let mut used_keys = HashSet::new();
    let mut verified = Vec::new();

    for (idx, item) in raw_candidates.into_iter().enumerate() {
        if cancel.is_cancelled() {
            return Err(AgentError::Cancelled);
        }

        let cand_norm = normalize_alnum(&item.candidate.title);
        if cand_norm.is_empty() || !seen_norm_titles.insert(cand_norm) {
            continue;
        }

        if idx > 0 && !delay.is_zero() {
            tokio::select! {
                _ = cancel.cancelled() => return Err(AgentError::Cancelled),
                _ = tokio::time::sleep(delay) => {}
            }
        }

        let year_hint = (item.candidate.year > 0).then_some(item.candidate.year);
        let s2_opt = match scholar
            .s2_title_search(
                &item.candidate.title,
                year_hint,
                Duration::from_secs(5),
                cancel,
            )
            .await
        {
            Ok(hit) => hit,
            Err(_) if cancel.is_cancelled() => return Err(AgentError::Cancelled),
            Err(e) => {
                emit_log(
                    events,
                    run_id,
                    "literature",
                    "warn",
                    format!(
                        "Semantic Scholar lookup error for `{}`: {e}",
                        item.candidate.title
                    ),
                );
                continue;
            }
        };

        let Some(s2) = s2_opt else {
            continue;
        };

        if !is_date_valid(s2.publication_date.as_deref(), s2.year, cutoff_date) {
            continue;
        }

        let raw_abs = s2.abstract_text.unwrap_or_default().trim().to_string();
        if raw_abs.is_empty() {
            continue;
        }
        let abstract_text = truncate_abstract(&raw_abs);
        let verified_title = s2.title.unwrap_or(item.candidate.title);
        // Also prevent duplicate verified titles resolved via slightly different query titles
        let verified_norm = normalize_alnum(&verified_title);
        if verified
            .iter()
            .any(|p: &PaperData| normalize_alnum(&p.title) == verified_norm)
        {
            continue;
        }

        let authors: Vec<String> = s2.authors.into_iter().filter_map(|a| a.name).collect();
        let year = s2.year.unwrap_or(item.candidate.year);
        let base_key = generate_base_citation_key(&authors, year, &verified_title);
        let citation_key = assign_unique_citation_key(&mut used_keys, &base_key);

        let (journal_name, volume, pages) = match s2.journal {
            Some(j) => (j.name.filter(|s| !s.trim().is_empty()), j.volume, j.pages),
            None => (None, None, None),
        };
        let venue = s2
            .venue
            .filter(|v| !v.trim().is_empty())
            .or_else(|| journal_name.clone())
            .unwrap_or_else(|| "arXiv preprint".to_string());

        verified.push(PaperData {
            citation_key,
            title: verified_title,
            authors,
            venue,
            year,
            abstract_text,
            citation_count: s2.citation_count.unwrap_or(0),
            found_in_section: item.section_name,
            reason: item.candidate.reason,
            journal: journal_name,
            volume,
            pages,
            publication_date: s2.publication_date,
        });
    }

    Ok(verified)
}

/// Generates `<FirstAuthorLastName><Year><FirstTwoCapitalizedNonStopwordTitleWords>`.
#[must_use]
pub fn generate_base_citation_key(authors: &[String], year: i32, title: &str) -> String {
    const STOPWORDS: &[&str] = &[
        "a", "an", "the", "of", "in", "on", "at", "for", "to", "with", "and", "or", "by", "from",
        "via", "using", "is", "are", "as", "into", "through", "over", "under", "toward", "towards",
    ];

    let last_name = authors
        .first()
        .and_then(|full| full.split_whitespace().last())
        .map(clean_ascii_alnum)
        .filter(|s| !s.is_empty())
        .map(|s| capitalize_first(&s))
        .unwrap_or_else(|| "Anon".to_string());

    let year_part = if year > 0 {
        format!("{year}")
    } else {
        "0000".to_string()
    };

    let words: Vec<String> = title
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .filter(|w| !STOPWORDS.contains(&w.to_ascii_lowercase().as_str()))
        .take(2)
        .map(capitalize_first)
        .collect();

    format!("{last_name}{year_part}{}", words.join(""))
}

/// Disambiguates duplicate citation keys using lowercase alphabetical suffixes (`a`, `b`, `c`, ...).
pub fn assign_unique_citation_key(used: &mut HashSet<String>, base_key: &str) -> String {
    if used.insert(base_key.to_string()) {
        return base_key.to_string();
    }
    for idx in 0usize.. {
        let suffix = index_to_alpha_suffix(idx);
        let candidate = format!("{base_key}{suffix}");
        if used.insert(candidate.clone()) {
            return candidate;
        }
    }
    base_key.to_string()
}

fn index_to_alpha_suffix(mut idx: usize) -> String {
    let mut chars = Vec::new();
    loop {
        let rem = (idx % 26) as u8;
        chars.push((b'a' + rem) as char);
        if idx < 26 {
            break;
        }
        idx = idx / 26 - 1;
    }
    chars.into_iter().rev().collect()
}

/// Formats verified papers into valid BibTeX entries (`@article` if journal else `@inproceedings`).
#[must_use]
pub fn render_bibtex(papers: &[PaperData]) -> String {
    let mut entries = Vec::with_capacity(papers.len());
    for p in papers {
        let entry_type = if p.journal.as_deref().is_some_and(|j| !j.trim().is_empty()) {
            "article"
        } else {
            "inproceedings"
        };
        let authors = if p.authors.is_empty() {
            "Anonymous".to_string()
        } else {
            p.authors
                .iter()
                .map(|a| escape_bibtex_value(a))
                .collect::<Vec<_>>()
                .join(" and ")
        };

        let mut fields = vec![
            format!("  title={{{}}}", escape_bibtex_value(&p.title)),
            format!("  author={{{authors}}}"),
        ];
        if entry_type == "article" {
            let j = p.journal.as_deref().unwrap_or(&p.venue);
            fields.push(format!("  journal={{{}}}", escape_bibtex_value(j)));
        } else {
            fields.push(format!("  booktitle={{{}}}", escape_bibtex_value(&p.venue)));
        }
        if p.year > 0 {
            fields.push(format!("  year={{{}}}", p.year));
        }
        if let Some(vol) = p.volume.as_deref().filter(|s| !s.trim().is_empty()) {
            fields.push(format!("  volume={{{}}}", escape_bibtex_value(vol)));
        }
        if let Some(pages) = p.pages.as_deref().filter(|s| !s.trim().is_empty()) {
            fields.push(format!("  pages={{{}}}", escape_bibtex_value(pages)));
        }

        entries.push(format!(
            "@{}{{{},\n{}\n}}",
            entry_type,
            p.citation_key,
            fields.join(",\n")
        ));
    }
    entries.join("\n\n")
}

fn inject_citations_into_outline(outline: &Outline, papers: &[PaperData]) -> Outline {
    let mut by_section: HashMap<String, Vec<String>> = HashMap::new();
    for p in papers {
        by_section
            .entry(p.found_in_section.clone())
            .or_default()
            .push(p.citation_key.clone());
    }

    let mut out = outline.without_citation_hints();
    if let Some(intro_keys) = by_section.get("Introduction") {
        out.intro_related_work_plan
            .introduction_strategy
            .citation_candidates = Some(intro_keys.clone());
    }
    for rw in &mut out
        .intro_related_work_plan
        .related_work_strategy
        .subsections
    {
        let key = format!("Related Work: {}", rw.subsection_title);
        if let Some(keys) = by_section.get(&key) {
            rw.citation_candidates = Some(keys.clone());
        }
    }
    for sec in &mut out.section_plan {
        for sub in &mut sec.subsections {
            let key = format!("{} - {}", sec.section_title, sub.subsection_title);
            if let Some(keys) = by_section.get(&key) {
                sub.citation_candidates = Some(keys.clone());
            }
        }
    }
    out
}

/// Guards against LLM hallucination of the common `cleverref` misspelling.
#[must_use]
pub fn sanitize_cleveref_typo(tex: &str) -> String {
    tex.replace("cleverref", "cleveref")
}

fn truncate_abstract(raw: &str) -> String {
    if raw.len() <= 1500 {
        return raw.to_string();
    }
    let mut end = 1500usize;
    while end > 0 && !raw.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}... [Truncated]", &raw[..end])
}

fn clean_ascii_alnum(raw: &str) -> String {
    raw.chars().filter(char::is_ascii_alphanumeric).collect()
}

fn capitalize_first(raw: &str) -> String {
    let mut chars = raw.chars();
    match chars.next() {
        Some(first) => {
            let head = first.to_ascii_uppercase();
            format!("{head}{}", chars.as_str())
        }
        None => String::new(),
    }
}

fn normalize_alnum(raw: &str) -> String {
    raw.chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn escape_bibtex_value(raw: &str) -> String {
    raw.replace('&', "\\&").replace('%', "\\%")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_expected_citation_keys_and_collision_suffixes() {
        let k1 = generate_base_citation_key(
            &["Ashish Vaswani".to_string(), "Noam Shazeer".to_string()],
            2017,
            "Attention Is All You Need",
        );
        assert_eq!(k1, "Vaswani2017AttentionAll");

        let k2 = generate_base_citation_key(
            &["Jane Author".to_string()],
            2024,
            "First and Second Words of Method",
        );
        assert_eq!(k2, "Author2024FirstSecond");

        let mut used = HashSet::new();
        assert_eq!(
            assign_unique_citation_key(&mut used, "Author2024FirstTwo"),
            "Author2024FirstTwo"
        );
        assert_eq!(
            assign_unique_citation_key(&mut used, "Author2024FirstTwo"),
            "Author2024FirstTwoa"
        );
        assert_eq!(
            assign_unique_citation_key(&mut used, "Author2024FirstTwo"),
            "Author2024FirstTwob"
        );
        assert_eq!(
            assign_unique_citation_key(&mut used, "Author2024FirstTwo"),
            "Author2024FirstTwoc"
        );
    }
}
