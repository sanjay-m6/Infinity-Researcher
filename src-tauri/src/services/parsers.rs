//! Fault-tolerant parsers for LLM JSON, LaTeX, and dual JSON+LaTeX responses.

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;

/// Errors raised while parsing malformed or fenced LLM outputs.
#[derive(Debug, Error)]
pub enum ParserError {
    #[error("No valid JSON payload found in LLM response")]
    MissingOrInvalidJson,
    #[error("No valid LaTeX payload found in dual JSON+LaTeX LLM response")]
    MissingLatexBlock,
    #[error("Failed to deserialize JSON into target type: {0}")]
    DeserializeError(#[from] serde_json::Error),
}

/// Combined JSON worklog + full LaTeX document extracted from a refinement response.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JsonLatexPair {
    pub json: Value,
    pub latex: String,
}

/// Parses a possibly fenced, malformed, or LaTeX-escaped JSON payload from an LLM response.
///
/// Strategy:
/// 1. Check ```` ```json ... ``` ```` fenced code blocks first.
/// 2. Check balanced `{...}` or `[...]` spans (largest valid span).
/// 3. Apply progressive JSON repair (remove control chars, trailing commas, and unescaped
///    LaTeX backslashes such as `\alpha` or `\usepackage`) and re-try extraction, including
///    first-`{`..last-`}` and first-`[`..last-`]` slices.
pub fn parse_json_results(raw: &str) -> Result<Value, ParserError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(ParserError::MissingOrInvalidJson);
    }

    if let Ok(direct) = serde_json::from_str::<Value>(trimmed) {
        return Ok(direct);
    }

    // 1. Try fenced ```json ... ``` blocks
    for block in extract_fenced_blocks(trimmed, &["json", "JSON", ""]) {
        if let Ok(val) = try_parse_or_repair_json(&block) {
            return Ok(val);
        }
    }

    // 2. Try balanced JSON object/array slices ordered by descending length
    let mut candidates = find_balanced_json_candidates(trimmed);
    candidates.sort_by_key(|s| std::cmp::Reverse(s.len()));
    for cand in candidates {
        if let Ok(val) = try_parse_or_repair_json(&cand) {
            return Ok(val);
        }
    }

    // 3. First '{'..last '}' and first '['..last ']' fallback
    for (open, close) in [('{', '}'), ('[', ']')] {
        if let (Some(start), Some(end)) = (trimmed.find(open), trimmed.rfind(close)) {
            if start < end {
                let slice = &trimmed[start..=end];
                if let Ok(val) = try_parse_or_repair_json(slice) {
                    return Ok(val);
                }
            }
        }
    }

    Err(ParserError::MissingOrInvalidJson)
}

/// Deserializes an LLM JSON response directly into a strongly typed Rust struct.
pub fn parse_json_typed<T: for<'de> Deserialize<'de>>(raw: &str) -> Result<T, ParserError> {
    let val = parse_json_results(raw)?;
    Ok(serde_json::from_value(val)?)
}

/// Extracts LaTeX source from ```` ```latex ... ``` ```` or ```` ```tex ... ``` ```` fences,
/// falling back to the raw input string.
#[must_use]
pub fn parse_latex_results(raw: &str) -> String {
    let trimmed = raw.trim();
    let blocks = extract_fenced_blocks(trimmed, &["latex", "tex", "LaTeX"]);
    if let Some(best) = blocks.into_iter().max_by_key(|b| b.len()) {
        return best.trim().to_string();
    }

    // Fallback: locate \documentclass ... \end{document} if present with prose noise
    if let Some(doc_start) = trimmed.find("\\documentclass") {
        if let Some(doc_end_rel) = trimmed[doc_start..].rfind("\\end{document}") {
            let end_idx = doc_start + doc_end_rel + "\\end{document}".len();
            return trimmed[doc_start..end_idx].trim().to_string();
        }
    }

    // Strip generic ``` fences if present
    let mut generic = extract_fenced_blocks(trimmed, &[""]);
    if let Some(best) = generic.pop() {
        return best.trim().to_string();
    }

    trimmed.to_string()
}

/// Extracts BOTH a JSON worklog block (```` ```json ... ``` ````) and a full LaTeX block
/// (```` ```latex ... ``` ````) from a single refinement response.
pub fn parse_json_latex_response(raw: &str) -> Result<JsonLatexPair, ParserError> {
    let json_blocks = extract_fenced_blocks(raw, &["json", "JSON"]);
    let latex_blocks = extract_fenced_blocks(raw, &["latex", "tex", "LaTeX"]);

    let latex = if let Some(best_tex) = latex_blocks.into_iter().max_by_key(|b| b.len()) {
        best_tex.trim().to_string()
    } else if let Some(doc_start) = raw.find("\\documentclass") {
        if let Some(doc_end_rel) = raw[doc_start..].rfind("\\end{document}") {
            let end_idx = doc_start + doc_end_rel + "\\end{document}".len();
            raw[doc_start..end_idx].trim().to_string()
        } else {
            return Err(ParserError::MissingLatexBlock);
        }
    } else {
        return Err(ParserError::MissingLatexBlock);
    };

    if latex.is_empty() {
        return Err(ParserError::MissingLatexBlock);
    }

    let json = if let Some(first_json) = json_blocks
        .into_iter()
        .find_map(|b| try_parse_or_repair_json(&b).ok())
    {
        first_json
    } else {
        // Attempt parsing portion outside the LaTeX document
        let without_latex = raw.replace(&latex, "");
        parse_json_results(&without_latex)?
    };

    Ok(JsonLatexPair { json, latex })
}

fn try_parse_or_repair_json(candidate: &str) -> Result<Value, ParserError> {
    if let Ok(val) = serde_json::from_str::<Value>(candidate) {
        return Ok(val);
    }
    let repaired = repair_json_string(candidate);
    serde_json::from_str::<Value>(&repaired).map_err(ParserError::from)
}

/// Performs deterministic repair on malformed LLM JSON:
/// - Removes non-whitespace ASCII control bytes `[0x00..=0x1F, 0x7F]` outside strings and escapes
///   raw control bytes inside string literals.
/// - Escapes stray backslashes not forming valid JSON escapes (`\\`, `\"`, `\/`, `\b`, `\f`,
///   `\n`, `\r`, `\t`, or `\uXXXX`).
/// - Strips trailing commas immediately preceding `]` or `}`.
fn repair_json_string(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len() + 32);
    let mut i = 0usize;
    let mut in_string = false;

    while i < chars.len() {
        let c = chars[i];
        if !in_string {
            if c == '"' {
                in_string = true;
                out.push(c);
            } else if c == '\x7F' || (c.is_control() && c != '\n' && c != '\r' && c != '\t') {
                // strip stray control chars outside strings
            } else {
                out.push(c);
            }
            i += 1;
            continue;
        }

        // Inside string literal
        match c {
            '"' => {
                in_string = false;
                out.push('"');
                i += 1;
            }
            '\\' => {
                if i + 1 < chars.len() {
                    let next = chars[i + 1];
                    let valid_simple =
                        matches!(next, '\\' | '"' | '/' | 'b' | 'f' | 'n' | 'r' | 't');
                    let valid_unicode = next == 'u'
                        && i + 5 < chars.len()
                        && chars[i + 2..=i + 5].iter().all(|h| h.is_ascii_hexdigit());
                    if valid_simple || valid_unicode {
                        out.push('\\');
                        out.push(next);
                        i += 2;
                    } else {
                        // Escape stray backslash (e.g., \alpha, \mathbb, \usepackage)
                        out.push('\\');
                        out.push('\\');
                        i += 1;
                    }
                } else {
                    out.push('\\');
                    out.push('\\');
                    i += 1;
                }
            }
            '\n' => {
                out.push_str("\\n");
                i += 1;
            }
            '\r' => {
                out.push_str("\\r");
                i += 1;
            }
            '\t' => {
                out.push_str("\\t");
                i += 1;
            }
            c if c.is_control() || c == '\x7F' => {
                i += 1;
            }
            other => {
                out.push(other);
                i += 1;
            }
        }
    }

    strip_trailing_commas(&out)
}

fn strip_trailing_commas(input: &str) -> String {
    let re = Regex::new(r",(\s*[\]}])");
    match re {
        Ok(regex) => {
            // Apply outside string literals cleanly via char scan if regex would touch strings;
            // here we do a quick quote-aware pass so string content like ", ]" is untouched.
            let _ = regex;
            strip_trailing_commas_quote_aware(input)
        }
        Err(_) => input.to_string(),
    }
}

fn strip_trailing_commas_quote_aware(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0usize;
    let mut in_string = false;
    let mut escaped = false;

    while i < chars.len() {
        let c = chars[i];
        if in_string {
            out.push(c);
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
            i += 1;
            continue;
        }

        if c == '"' {
            in_string = true;
            out.push(c);
            i += 1;
            continue;
        }

        if c == ',' {
            let mut lookahead = i + 1;
            while lookahead < chars.len() && chars[lookahead].is_whitespace() {
                lookahead += 1;
            }
            if lookahead < chars.len() && (chars[lookahead] == ']' || chars[lookahead] == '}') {
                // Skip trailing comma
                i += 1;
                continue;
            }
        }

        out.push(c);
        i += 1;
    }

    out
}

/// Extracts contents of fenced markdown blocks whose language tag matches one of `langs`.
fn extract_fenced_blocks(raw: &str, langs: &[&str]) -> Vec<String> {
    let mut results = Vec::new();
    let lines: Vec<&str> = raw.lines().collect();
    let mut i = 0usize;

    while i < lines.len() {
        let trimmed = lines[i].trim_start();
        if let Some(after_ticks) = trimmed.strip_prefix("```") {
            let tag = after_ticks.trim();
            let matches_tag = langs.iter().any(|l| {
                if l.is_empty() {
                    tag.is_empty()
                } else {
                    tag.eq_ignore_ascii_case(l)
                }
            });
            if matches_tag {
                let mut body = Vec::new();
                i += 1;
                let mut closed = false;
                while i < lines.len() {
                    if lines[i].trim() == "```" {
                        closed = true;
                        break;
                    }
                    body.push(lines[i]);
                    i += 1;
                }
                if closed || !body.is_empty() {
                    results.push(body.join("\n"));
                }
            }
        }
        i += 1;
    }

    results
}

/// Finds top-level balanced `{...}` or `[...]` substrings inside prose.
fn find_balanced_json_candidates(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = raw.as_bytes();
    let mut idx = 0usize;

    while idx < bytes.len() {
        let start_ch = bytes[idx];
        if start_ch == b'{' || start_ch == b'[' {
            let mut depth = 0usize;
            let mut in_str = false;
            let mut esc = false;
            let mut j = idx;
            while j < bytes.len() {
                let b = bytes[j];
                if in_str {
                    if esc {
                        esc = false;
                    } else if b == b'\\' {
                        esc = true;
                    } else if b == b'"' {
                        in_str = false;
                    }
                } else {
                    match b {
                        b'"' => in_str = true,
                        b'{' | b'[' => depth += 1,
                        b'}' | b']' => {
                            depth = depth.saturating_sub(1);
                            if depth == 0 {
                                if let Some(slice) = raw.get(idx..=j) {
                                    out.push(slice.to_string());
                                }
                                break;
                            }
                        }
                        _ => {}
                    }
                }
                j += 1;
            }
        }
        idx += 1;
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_malformed_json_with_control_chars_trailing_commas_and_latex_backslashes() {
        let raw = "Here is the output:\n```json\n{\n  \"equation\": \"\\alpha + \\sigma = \\gamma\\u03b1\",\n  \"items\": [\n    \"line1\nwith raw newline and \x07bell\",\n    \"trailing\",\n  ],\n}\n```\n";
        let val = parse_json_results(raw).expect("should repair and parse JSON");
        assert_eq!(
            val["equation"].as_str(),
            Some("\\alpha + \\sigma = \\gamma\u{03b1}")
        );
        assert_eq!(
            val["items"][0].as_str(),
            Some("line1\nwith raw newline and bell")
        );
        assert_eq!(val["items"].as_array().map(Vec::len), Some(2));
    }

    #[test]
    fn parses_unfenced_json_embedded_in_prose_with_trailing_commas() {
        let raw = "Sure! Based on the analysis: {\"score\": 8, \"notes\": [\"good\",], } Hope this helps.";
        let val = parse_json_results(raw).expect("should extract and repair inline JSON");
        assert_eq!(val["score"], 8);
        assert_eq!(val["notes"][0], "good");
    }

    #[test]
    fn parses_dual_json_and_latex_blocks() {
        let raw = r#"
Here is the revision plan and updated manuscript:

```json
{
  "addressed_weaknesses": ["Clarified ablation table"],
  "integrated_answers": ["Added parameter count"],
  "actions_taken": ["Updated Table 1 and Section 3"]
}
```

```latex
\documentclass{article}
\begin{document}
Hello \alpha world.
\end{document}
```
"#;
        let pair = parse_json_latex_response(raw).expect("should parse dual JSON+LaTeX");
        assert_eq!(
            pair.json["addressed_weaknesses"][0],
            "Clarified ablation table"
        );
        assert!(pair.latex.contains("\\documentclass{article}"));
        assert!(pair.latex.contains("\\end{document}"));
    }

    #[test]
    fn parses_latex_results_fallback() {
        let raw = "Prose intro\n```latex\n\\section{Intro}\nContent.\n```\nTail note";
        assert_eq!(parse_latex_results(raw), "\\section{Intro}\nContent.");
        let unfenced =
            "Some header\n\\documentclass{article}\n\\begin{document}Hi\\end{document}\nBye";
        assert_eq!(
            parse_latex_results(unfenced),
            "\\documentclass{article}\n\\begin{document}Hi\\end{document}"
        );
    }
}
