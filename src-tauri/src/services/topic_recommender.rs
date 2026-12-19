//! Native research proposals from Discover metadata.
use crate::domain::project_phase2::*;
use chrono::Utc;
use std::collections::HashSet;
use uuid::Uuid;

#[path = "title_engine.rs"]
mod engine;

pub struct TopicRecommenderService;
impl TopicRecommenderService {
    /// Filters candidate supporting sources strictly against the verified fetched set
    /// so hallucinated DOIs or invented titles can never reach the user interface.
    pub fn filter_verified_sources(
        fetched: &[TopicSupportingSource],
        claimed_dois: &[String],
        claimed_titles: &[String],
    ) -> Vec<TopicSupportingSource> {
        let norm = |s: &str| s.trim().to_ascii_lowercase();
        let doi_set: HashSet<String> = claimed_dois
            .iter()
            .map(|d| norm(d))
            .filter(|d| !d.is_empty())
            .collect();
        let title_set: HashSet<String> = claimed_titles
            .iter()
            .map(|t| norm(t))
            .filter(|t| !t.is_empty())
            .collect();

        fetched
            .iter()
            .filter(|src| {
                let doi_match = src
                    .doi
                    .as_deref()
                    .map(|d| doi_set.contains(&norm(d)))
                    .unwrap_or(false);
                let title_match = title_set.contains(&norm(&src.title));
                doi_match || title_match
            })
            .cloned()
            .collect()
    }

    pub fn recommend_titles(input: &RecommendTopicsInput) -> RecommendTopicsResponse {
        let papers: Vec<_> = input
            .fetched_sources
            .iter()
            .take(20)
            .map(|p| p.title.as_str())
            .collect();
        let limited = input.available_hardware.as_deref() == Some("CPU laptop only")
            || input
                .experience_level
                .as_deref()
                .is_some_and(|s| s.starts_with("Beginner"))
            || input.duration_days.is_some_and(|d| d <= 30)
            || input.available_data.as_deref() == Some("Literature only");
        let review = input.purpose.as_deref() == Some("Literature Review")
            || input.intended_output.as_deref() == Some("Literature review")
            || input.available_data.as_deref() == Some("Literature only");
        let ideas = engine::propose(
            &input.keywords,
            &papers,
            &input.interests,
            input.result_count.unwrap_or(10),
            limited,
            review,
        );
        let mut cited = HashSet::new();
        let candidates: Vec<_> = ideas
            .into_iter()
            .map(|idea| {
                cited.extend(idea.references.iter().copied());
                TopicCandidate {
                    id: format!("topic_{}", Uuid::new_v4()),
                    project_id: input.project_id.clone(),
                    session_key: input.session_key.clone().unwrap_or_else(|| "wizard".into()),
                    title: idea.title,
                    problem_statement: idea.summary,
                    research_question: idea.question,
                    proposed_solution: String::new(),
                    gap_note: String::new(),
                    difficulty: "Unassessed".into(),
                    estimated_days: None,
                    required_data: String::new(),
                    hardware_needs: String::new(),
                    limitations: String::new(),
                    supporting_sources: idea
                        .references
                        .iter()
                        .map(|&i| input.fetched_sources[i].clone())
                        .collect(),
                    status: "suggested".into(),
                    created_at: Utc::now().to_rfc3339(),
                }
            })
            .collect();
        RecommendTopicsResponse {
            mode: "native".into(),
            message: format!(
                "{} project proposals. Abstracts describe planned work, not published findings.",
                candidates.len()
            ),
            suggested_keywords: input
                .keywords
                .split([',', ';', '\n'])
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .collect(),
            verified_source_count: cited.len(),
            candidates,
        }
    }
}
