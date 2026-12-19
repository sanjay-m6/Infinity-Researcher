//! Offline proposal generation. No network, model, random ranking or database access.
use std::collections::{BTreeMap, BTreeSet};

pub struct Proposal {
    pub title: String,
    pub question: String,
    pub summary: String,
    pub references: Vec<usize>,
}

// Each design has a different question, procedure and deliverable. The first
// group suits limited compute; the second prioritizes measurement and evaluation.
const DESIGNS: [(&str,&str,&str);20] = [
("Evidence Mapping","Which questions have received the most attention","Code the objectives, methods and settings of recent studies. Produce a searchable evidence map and flag underrepresented settings for follow-up."),
("Reporting Quality","How consistently are research methods documented","Build a checklist for data provenance, evaluation and limitations. Apply it to eligible articles and propose a reporting template based on the omissions."),
("A Taxonomy of Methods","Which methodological choices distinguish the main approaches","Group methods by inputs, assumptions and outputs. Compare the groups in a decision table and document ambiguous cases."),
("Reproducibility Audit","Which published approaches could another researcher reproduce","Inspect the stated procedures, accessible materials and version information. Publish a reproducibility checklist that separates missing documentation from unavailable resources."),
("Data Availability and Access","What evidence can independent researchers obtain and reuse","Inventory the data sources cited in the literature. Verify their access conditions and document gaps in availability, licensing and coverage."),
("Research Trends over Three Years","How have research priorities shifted across the selected period","Group dated records into comparable periods and code the recurring themes. Present changes alongside source coverage and sample size to avoid treating retrieval counts as field-wide trends."),
("Comparing Evaluation Criteria","How do evaluation choices affect interpretation","Extract the definitions and assumptions of reported measures. Identify incompatible comparisons and propose a minimum evaluation protocol."),
("Limitations and Open Questions","Which limitations recur across independent studies","Review explicit limitations and future-work sections. Match each proposed follow-up to supporting and contradictory evidence before prioritizing it."),
("A Practical Decision Guide","How should practitioners select an approach under resource constraints","Identify the prerequisites and trade-offs of candidate approaches. Develop a decision guide and test its consistency on representative scenarios."),
("Terminology and Search Coverage","How does vocabulary influence which studies are found","Compare controlled searches with alternative terms and record overlaps. Prepare a reusable keyword dictionary with documented inclusion rules."),
("Baseline Comparison","How well do alternative approaches perform under identical conditions","Select two feasible baselines and hold the evaluation conditions constant. Report uncertainty, measured costs and cases where neither approach is clearly preferable."),
("Robustness across Settings","Do conclusions transfer between settings","Define comparable outcomes for two contexts. Evaluate the same procedure in each and document changes in performance and likely confounding factors."),
("Resource Efficiency","Which approach offers the best trade-off between cost and quality","Measure runtime, memory and outcome quality under a fixed budget. Summarize trade-offs and identify where extra computation stops improving outcomes."),
("Sensitivity to Input Quality","How does missing or inconsistent information affect the outcome","Introduce controlled levels of input variation and repeat the evaluation. Plot the response at each level and propose checks for unreliable inputs."),
("Error Patterns and Failure Cases","Which types of cases are most difficult to handle","Define a failure taxonomy and annotate a held-out sample. Compare error frequencies by category and evaluate one targeted improvement."),
("Small-Sample Evaluation","How much evidence is needed for a stable comparison","Repeat the analysis with increasing sample sizes and fixed selection rules. Estimate uncertainty and identify conclusions that depend on sample composition."),
("A Replication Study","Can a published finding be reproduced independently","Choose a study with accessible materials and specify the replication criteria in advance. Compare the replicated estimates with the published results and document deviations."),
("Component Contribution Analysis","Which individual steps contribute most to the observed outcome","Establish a reference workflow and vary one component at a time. Compare outcomes and resource requirements to identify redundant steps."),
("Consistency of Human Assessment","How consistently do reviewers apply the same criteria","Develop an assessment rubric and arrange independent ratings where permitted. Summarize disagreement and revise ambiguous criteria before a second assessment."),
("Prototype Development and Evaluation","Can a small prototype address a clearly defined user need","Select a bounded workflow from the literature and build a minimal prototype. Evaluate it against a documented baseline using completion time, errors and resource use."),
];

fn terms(s: &str) -> BTreeSet<String> {
    s.split(|c: char| c.is_ascii_punctuation() || c.is_whitespace())
        .map(str::to_lowercase)
        .filter(|w| {
            w.chars().count() > 1
                && !matches!(
                    w.as_str(),
                    "the"
                        | "and"
                        | "for"
                        | "of"
                        | "to"
                        | "in"
                        | "on"
                        | "with"
                        | "from"
                        | "using"
                        | "an"
                        | "based"
                        | "study"
                        | "analysis"
                        | "research"
                )
        })
        .collect()
}

pub fn propose(
    query: &str,
    papers: &[&str],
    interests: &[String],
    count: usize,
    lightweight: bool,
    review: bool,
) -> Vec<Proposal> {
    let subject = query.trim();
    if subject.is_empty() {
        return vec![];
    }
    let query_terms = terms(subject);
    let prefs = terms(&interests.join(" "));
    let mut ranked = Vec::new();
    let mut themes = BTreeMap::<String, Vec<usize>>::new();
    let mut seen = BTreeSet::new();
    for (i, title) in papers.iter().enumerate() {
        let tokens = terms(title);
        let matches = tokens.intersection(&query_terms).count();
        if matches == 0 || !seen.insert(title.trim().to_lowercase()) {
            continue;
        }
        ranked.push((matches * 4 + tokens.intersection(&prefs).count(), i));
        for word in tokens.difference(&query_terms) {
            if word.chars().count() >= 4 && word.chars().any(char::is_alphabetic) {
                themes.entry(word.clone()).or_default().push(i);
            }
        }
    }
    ranked.sort_by_key(|(score, i)| (std::cmp::Reverse(*score), *i));
    let mut recurring: Vec<_> = themes
        .into_iter()
        .filter(|(_, ids)| ids.len() >= 2)
        .collect();
    recurring.sort_by_key(|(word, ids)| {
        (
            std::cmp::Reverse(prefs.contains(word)),
            std::cmp::Reverse(ids.len()),
        )
    });
    let offset = if lightweight || review { 0 } else { 10 };
    (0..20).map(|n| {
        let idx = (n + offset) % 20;
        let (design, focus, procedure) = DESIGNS[idx];
        let mut references: Vec<_> = ranked.iter().take(3).map(|(_, i)| *i).collect();
        let theme = recurring.get(n % recurring.len().max(1));
        let (area,scope) = if let Some((word,ids)) = theme {
            references = ids.iter().take(3).copied().collect();
            (format!("{subject} with a Focus on {word}"),format!("The study will check how the related papers define and use the term '{word}' before selecting material for comparison."))
        } else if let Some(&i) = references.get(n % references.len().max(1)) {
            (subject.to_string(),format!("The initial literature search will follow up on '{}' and screen related work for comparable evidence.",papers[i]))
        } else {
            (subject.to_string(),"The first step will be to locate relevant studies and verify that suitable material is available.".to_string())
        };
        let question = format!("{focus} in {area}?");
        let method = if review && idx >= 10 {
            format!("Review how existing studies address this question. Extract and compare their protocols against this proposed design: {procedure}")
        } else if lightweight && idx >= 10 {
            format!("Use a small pilot with a fixed resource budget. {procedure}")
        } else {procedure.to_string()};
        let kind = if review && idx>=10 {"Review of "} else {""};
        let mut title = format!("{area}: {kind}{design}");
        if seen.contains(&title.to_lowercase()) {
            title = format!("{kind}{design} for {area}: A Research Proposal");
        }
        Proposal {title, summary:format!("This proposed project examines {subject}. {question} {scope} {method}"), question, references}
    }).take(count.clamp(10,20)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn limits_and_unique() {
        for count in [1, 10, 15, 20, 99] {
            let a = propose("தமிழ் NLP", &[], &[], count, true, false);
            assert_eq!(a.len(), count.clamp(10, 20));
            assert_eq!(
                a.iter().map(|p| &p.title).collect::<BTreeSet<_>>().len(),
                a.len()
            );
            assert!(a.iter().all(|p| p.summary.contains("தமிழ்")
                && p.references.is_empty()
                && !p.question.is_empty()));
        }
    }
    #[test]
    fn preference_and_relevance() {
        let papers = [
            "Tamil language models",
            "Tamil language sentiment",
            "Tamil sentiment evaluation",
            "Unrelated topic",
        ];
        let a = propose("Tamil", &papers, &["sentiment".into()], 10, true, false);
        assert!(a[0].summary.contains("sentiment"));
        assert_eq!(a[0].references, vec![1, 2]);
        assert_ne!(
            a[0].title,
            propose("Tamil", &papers, &[], 10, false, false)[0].title
        );
        assert!(propose(" ", &papers, &[], 10, true, true).is_empty());
    }
}
