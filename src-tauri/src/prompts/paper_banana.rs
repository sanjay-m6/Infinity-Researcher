//! PaperBanana 5-stage prompt builders for statistical plots and technical architecture diagrams.

use crate::domain::paper_orchestra::{PlotPlanItem, PlotType};

/// Stage 1 Retriever prompt selecting up to 10 most relevant reference examples from `ref.json`.
#[must_use]
pub fn build_retriever_prompt(
    plan: &PlotPlanItem,
    raw_content: &str,
    catalog_summary_json: &str,
) -> (String, String) {
    let system = "You are a visual research curator selecting the Top-10 most helpful reference visualizations for few-shot in-context style and structure planning. Output valid JSON only.".to_string();
    let user = format!(
        r#"Target Figure:
- ID: {fig_id}
- Title: {title}
- Modality: {plot_type}
- Objective: {obj}
- Aspect Ratio: {ratio}

Grounding Text Excerpt:
{excerpt}

Available Reference Catalog (`ref.json`):
{catalog_summary_json}

Select up to 10 matching `id` values ordered by relevance and return ONLY JSON:
```json
{{
  "selected_ids": ["id_1", "id_2"]
}}
```"#,
        fig_id = plan.figure_id,
        title = plan.title,
        plot_type = plan.plot_type.as_str(),
        obj = plan.objective,
        ratio = plan.aspect_ratio.as_str(),
        excerpt = truncate_excerpt(raw_content, 4000),
    );
    (system, user)
}

/// Stage 2 Multimodal Planner prompt translating raw methodology/logs + few-shot images
/// into an exact visual specification.
#[must_use]
pub fn build_planner_prompt(
    plan: &PlotPlanItem,
    raw_content: &str,
    reference_notes: &str,
) -> (String, String) {
    let modality_guidance = match plan.plot_type {
        PlotType::Plot => {
            "Specify EXACT numeric values taken strictly from the grounding text, axis labels with units, tick ranges, legend placement, color palette hex codes, line/bar markers, error bars (if present), font sizes, and whitespace proportions."
        }
        PlotType::Diagram => {
            "Specify clean hierarchical spatial layout (left-to-right or top-to-bottom), block dimensions, tensor/feature flow arrows, exact mathematical symbols, and conventional technical icons (e.g., snowflake = frozen parameters, flame = trainable module). Explicitly ensure NO figure title banner inside the artwork."
        }
    };

    let system = "You are an expert scientific visualization architect writing detailed visual specifications for top AI conferences (NeurIPS/CVPR/ICLR). Never fabricate experimental numbers.".to_string();
    let user = format!(
        r#"Create a complete visual specification for:
- Figure ID: {fig_id}
- Title: {title}
- Plot Type: {plot_type}
- Objective: {obj}
- Target Aspect Ratio: {ratio}

Guidance:
{modality_guidance}

{reference_notes}

Grounding Content (`idea.md` / `experimental_log.md`):
{content}

Return a clear, detailed textual visual description ready for publication styling."#,
        fig_id = plan.figure_id,
        title = plan.title,
        plot_type = plan.plot_type.as_str(),
        obj = plan.objective,
        ratio = plan.aspect_ratio.as_str(),
        content = truncate_excerpt(raw_content, 12000),
    );

    (system, user)
}

/// Stage 3 Stylist prompt polishing aesthetics against the NeurIPS 2025 style guide (if present)
/// while preserving strict quantitative/semantic accuracy.
#[must_use]
pub fn build_stylist_prompt(
    plan: &PlotPlanItem,
    planned_description: &str,
    style_guide: Option<&str>,
) -> (String, String) {
    let guide_block = style_guide
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(
            "Default Academic Style Guide: crisp vector typography, harmonious colorblind-safe Okabe-Ito/Tol palette, generous margins, clean subtle gridlines, zero overlapping annotations, white background (#FFFFFF), and high readability at half-column conference scale.",
        );

    let system = "You are an Academic Design Director refining visual specifications against publication style standards without altering any numerical data, equations, or module names.".to_string();
    let user = format!(
        r#"Refine the following {plot_type} visual specification for figure `{fig_id}` ({ratio}) according to the Style Guide below.
Keep every numerical value, metric, and technical icon convention (e.g., snowflake = frozen, flame = trainable) intact.

=== STYLE GUIDE ===
{guide_block}

=== DRAFT VISUAL DESCRIPTION ===
{planned_description}

Return the complete refined visual description."#,
        plot_type = plan.plot_type.as_str(),
        fig_id = plan.figure_id,
        ratio = plan.aspect_ratio.as_str(),
    );

    (system, user)
}

/// Stage 4A Visualizer prompt for `plot_type == Plot`: emits standalone Matplotlib script.
#[must_use]
pub fn build_plot_code_prompt(
    plan: &PlotPlanItem,
    styled_description: &str,
    raw_content: &str,
) -> (String, String) {
    let (w, h) = plan.aspect_ratio.matplotlib_figsize();
    let system = "You are a scientific data visualization engineer writing clean, self-contained Python 3 Matplotlib code. Output ONLY valid Python code inside ```python ... ``` fences.".to_string();
    let user = format!(
        r#"Write a standalone Python script using `matplotlib` and `numpy` to render this publication plot cleanly.

Requirements:
- Use non-interactive `Agg` rendering conventions (NO `plt.show()`).
- Set `figsize=({w:.2}, {h:.2})` matching aspect ratio `{ratio}`.
- Embed all exact numbers from the data source directly as Python arrays/lists (never load external files).
- Prevent overlapping tick labels or legends (`bbox_inches="tight"`, adequate padding).
- Save the final image strictly to `"output.jpg"` at `dpi=300` with `facecolor="white"`.
- Do NOT draw a redundant `"Figure X:"` caption inside the plot title if superfluous; keep clean concise plot/subplot titles.

=== STYLED SPECIFICATION ===
{styled_description}

=== GROUNDING NUMBERS & LOGS ===
{content}

Output ONLY a single ```python ... ``` code block."#,
        ratio = plan.aspect_ratio.as_str(),
        content = truncate_excerpt(raw_content, 9000),
    );
    (system, user)
}

/// Stage 4B Visualizer prompt for `plot_type == Diagram`: prompts multimodal image model.
#[must_use]
pub fn build_diagram_image_prompt(plan: &PlotPlanItem, styled_description: &str) -> String {
    format!(
        "Create a crisp, publication-grade scientific architecture diagram on a pure white background (#FFFFFF) at {ratio} aspect ratio for a top AI conference paper ({title}). STRICT REQUIREMENT: Do NOT render any figure number or caption prefix such as \"Figure 1:\" or title banner inside the image. Ensure clean sharp vector-like geometry, legible sans-serif labels, uncluttered spacing, and distinct visual icons matching this specification:\n\n{styled_description}",
        ratio = plan.aspect_ratio.as_str(),
        title = plan.title,
    )
}

/// Stage 5 Critic VLM prompt inspecting rendered plot/diagram (or Python execution error)
/// and returning `{ "critic_suggestions": ..., "revised_description": ... }`.
#[must_use]
pub fn build_critic_prompt(
    plan: &PlotPlanItem,
    current_description: &str,
    raw_content: &str,
    exec_error: Option<&str>,
) -> (String, String) {
    let system = "You are a strict conference paper Figure Critic auditing visual fidelity, numeric consistency against experimental logs, legibility, and typography. Return valid JSON only.".to_string();

    let error_notice = match exec_error {
        Some(err) => format!(
            "\n\n[SYSTEM NOTICE]: Code execution failed or produced no image. Error log:\n{err}\nYou MUST fix the specification so valid Matplotlib code runs cleanly without syntax/shape/API errors."
        ),
        None => "\n\nInspect the attached rendered figure image carefully for clipping, overlapping labels, tiny text, unreadable contrast, missing numbers, or wrong data values compared to the logs.".to_string(),
    };

    let user = format!(
        r#"Audit figure `{fig_id}` ({title}, {plot_type}).
Objective: {obj}
{error_notice}

Current Visual Description:
{current_description}

Grounding Reference Data:
{content}

Respond ONLY in valid JSON with this exact schema:
- If no defects remain and the visual is publication-ready, set `"critic_suggestions": "No changes needed."` and keep `"revised_description"` identical.
- Otherwise provide concise actionable fixes in `"critic_suggestions"` and the full updated `"revised_description"`.
```json
{{
  "critic_suggestions": "No changes needed.",
  "revised_description": "..."
}}
```"#,
        fig_id = plan.figure_id,
        title = plan.title,
        plot_type = plan.plot_type.as_str(),
        obj = plan.objective,
        content = truncate_excerpt(raw_content, 6000),
    );

    (system, user)
}

/// Stage 6 Caption Writer prompt producing concise plain-text LaTeX-ready caption.
#[must_use]
pub fn build_caption_prompt(plan: &PlotPlanItem, final_description: &str) -> (String, String) {
    let system = "You write concise, informative LaTeX figure captions for machine learning conference papers. Return plain text ONLY (no markdown, no quotes, and NO \"Figure X:\" prefix).".to_string();
    let user = format!(
        "Write a publication-ready caption (2–4 sentences) describing the attached final image for figure `{}` ({}).\nObjective: {}\nVisual Description Summary: {}\n\nConstraints:\n- Do NOT start with \"Figure 1:\" or \"Fig. X:\" (LaTeX `\\caption{{...}}` adds numbering automatically).\n- Plain prose text only (escape or write math cleanly if needed, no markdown fences).",
        plan.figure_id, plan.title, plan.objective, final_description
    );
    (system, user)
}

fn truncate_excerpt(raw: &str, max_chars: usize) -> &str {
    if raw.len() <= max_chars {
        return raw;
    }
    let mut end = max_chars;
    while end > 0 && !raw.is_char_boundary(end) {
        end -= 1;
    }
    &raw[..end]
}
