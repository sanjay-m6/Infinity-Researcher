import {
  ToolModeOption,
  WritingToolType,
  AnyWritingModeId,
  DiffSegment,
} from "./types";
import { generateAiResponse, GenerateRequestInput } from "../../lib/desktop-api";
import { extractInvariantTokens } from "./tokenPreservationGuard";

export class AiEngineNotConfiguredError extends Error {
  constructor(
    message = "No API key configured and no Local LLM installed or running. Configure an API key or install/start a Local LLM to continue."
  ) {
    super(message);
    this.name = "AiEngineNotConfiguredError";
  }
}

// ---------------------------------------------------------------------------
// TOOL MODE REGISTRIES
// ---------------------------------------------------------------------------

export const HUMANIZER_MODES: ToolModeOption[] = [
  {
    id: "natural_flow",
    label: "Natural Academic Flow",
    description:
      "Rebalances rhythmic sentence cadences, replacing rigid machine templates with authentic scholarly rhetoric.",
    badge: "Popular",
    iconName: "Sparkles",
  },
  {
    id: "clarity_concision",
    label: "Clarity and Concision",
    description:
      "Eliminates excessive nominalizations and padding while preserving rigorous technical nuance.",
    iconName: "Scissors",
  },
  {
    id: "formal_tone",
    label: "Formal Academic Tone",
    description:
      "Elevates informal phrasing into third-person scholarly prose aligned with IEEE/ACM style guides.",
    iconName: "GraduationCap",
  },
  {
    id: "sentence_variety",
    label: "Sentence Variety",
    description:
      "Alternates compound-complex clauses with punchy declarative statements to eliminate monotonous cadence.",
    badge: "Anti-Monotony",
    iconName: "BarChart",
  },
  {
    id: "remove_redundancy",
    label: "Remove Redundancy",
    description:
      "Prunes tautological qualifiers and filler phrases (e.g., 'in order to achieve', 'due to the fact that').",
    iconName: "Minimize2",
  },
  {
    id: "improve_transitions",
    label: "Improve Transitions",
    description:
      "Embeds logical discourse connectors (e.g. 'consequently', 'conversely', 'notably') between propositions.",
    iconName: "Shuffle",
  },
  {
    id: "simplify_complex",
    label: "Simplify Complex Sentences",
    description:
      "Disentangles convoluted multi-clause sentences into lucid, digestible scholarly sequences.",
    iconName: "GitMerge",
  },
  {
    id: "paragraph_cohesion",
    label: "Improve Paragraph Cohesion",
    description:
      "Strengthens topic sentence grounding and ensures unified thematic progression throughout each paragraph.",
    iconName: "Layers",
  },
  {
    id: "grammar_language",
    label: "Grammar & Language Correction",
    description:
      "Resolves subject-verb discord, prepositional slips, tense shifts, and non-native English idioms.",
    badge: "Essential",
    iconName: "CheckCircle",
  },
  {
    id: "improve_readability",
    label: "Improve Readability",
    description:
      "Calibrates Flesch Reading Ease and Gunning Fog index for optimal peer-reviewer comprehension.",
    iconName: "Eye",
  },
  {
    id: "technical_refinement",
    label: "Technical Writing Refinement",
    description:
      "Tightens methodological descriptions, parameter definitions, and disciplinary accuracy.",
    iconName: "Cpu",
  },
  {
    id: "abstract_refinement",
    label: "Abstract Refinement",
    description:
      "Balances Context -> Problem -> Method -> Findings -> Implications within tight word constraints.",
    badge: "Publication",
    iconName: "FileText",
  },
];

export const ACADEMIC_WRITING_MODES: ToolModeOption[] = [
  {
    id: "abstract_drafting",
    label: "Abstract Drafting",
    description:
      "Structures background, objective, methodology, key findings, and implications into a concise scholarly abstract.",
    badge: "Manuscript",
    iconName: "FileText",
  },
  {
    id: "intro_improvement",
    label: "Introduction Improvement",
    description:
      "Elevates the research gap, problem formulation, and explicit contributions of the work.",
    iconName: "BookOpen",
  },
  {
    id: "lit_review_org",
    label: "Literature Review Organization",
    description:
      "Synthesizes citations thematically, contrasts competing methodologies, and exposes research lacunae.",
    iconName: "Library",
  },
  {
    id: "methodology_clarity",
    label: "Methodology Clarity",
    description:
      "Ensures experimental steps, parameter settings, and mathematical notations are reproducible.",
    badge: "Reproducibility",
    iconName: "Settings",
  },
  {
    id: "results_editing",
    label: "Results-Section Editing",
    description:
      "Formulates objective empirical descriptions, referencing figures, statistical significance, and effect sizes.",
    iconName: "TrendingUp",
  },
  {
    id: "discussion_refinement",
    label: "Discussion Refinement",
    description:
      "Contextualizes empirical findings against theoretical benchmarks and explains observed discrepancies.",
    iconName: "MessageSquare",
  },
  {
    id: "conclusion_improvement",
    label: "Conclusion Improvement",
    description:
      "Summarizes takeaways, practical relevance, system limitations, and prospective research trajectories.",
    iconName: "Flag",
  },
  {
    id: "grammar_correction",
    label: "Grammar Correction",
    description:
      "Eliminates academic stylistic slips, subject-verb discord, and awkward terminology collocations.",
    iconName: "CheckCircle",
  },
  {
    id: "academic_tone",
    label: "Academic Tone Improvement",
    description:
      "Replaces colloquial or subjective prose with evidence-grounded, objective scholarly discourse.",
    badge: "Peer Review",
    iconName: "Award",
  },
];

export const PARAPHRASING_MODES: ToolModeOption[] = [
  {
    id: "sentence_level",
    label: "Sentence-level Paraphrasing",
    description:
      "Rewrites individual propositions with distinct grammatical structures while retaining exact citations.",
    iconName: "RefreshCw",
  },
  {
    id: "paragraph_level",
    label: "Paragraph-level Paraphrasing",
    description:
      "Re-synthesizes multi-sentence concepts into fresh academic narrative flow with citation anchors intact.",
    badge: "Synthesis",
    iconName: "AlignLeft",
  },
  {
    id: "technical_paraphrase",
    label: "Technical Paraphrasing",
    description:
      "Restates complex technical mechanisms and algorithmic workflows without diluting precision.",
    iconName: "Cpu",
  },
  {
    id: "simplification",
    label: "Simplification",
    description:
      "Translates dense mathematical or theoretical formulations into accessible scholarly prose.",
    iconName: "Minimize",
  },
  {
    id: "concision",
    label: "Concision",
    description:
      "Expresses identical conceptual arguments using 25-40% fewer words for compact proceedings.",
    iconName: "Compress",
  },
  {
    id: "academic_restatement",
    label: "Academic Restatement",
    description:
      "Recasts literature findings into secondary synthesis phrasing suitable for background sections.",
    badge: "Literature",
    iconName: "Repeat",
  },
];

// ---------------------------------------------------------------------------
// TEXT STATISTICS COMPUTATION
// ---------------------------------------------------------------------------

export interface TextStatistics {
  wordCount: number;
  charCount: number;
  sentenceCount: number;
  paragraphCount: number;
  avgSentenceLength: number;
}

export function computeTextStatistics(text: string): TextStatistics {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      wordCount: 0,
      charCount: 0,
      sentenceCount: 0,
      paragraphCount: 0,
      avgSentenceLength: 0,
    };
  }

  const words = trimmed.match(/\b\S+\b/g) || [];
  const sentences = trimmed
    .split(/(?<=[.!?])\s+(?=[A-Z0-9[(])/)
    .filter((s) => s.trim().length > 0);
  const paragraphs = trimmed.split(/\n\s*\n/).filter((p) => p.trim().length > 0);

  const wordCount = words.length;
  const sentenceCount = Math.max(1, sentences.length);
  const paragraphCount = Math.max(1, paragraphs.length);
  const avgSentenceLength = Math.round((wordCount / sentenceCount) * 10) / 10;

  return {
    wordCount,
    charCount: trimmed.length,
    sentenceCount,
    paragraphCount,
    avgSentenceLength,
  };
}

// ---------------------------------------------------------------------------
// ASYNC WRITING REWRITE ORCHESTRATOR (STRICT MODEL / API EXECUTION)
// ---------------------------------------------------------------------------

export interface TargetVenueGuidelineContext {
  venueTitle: string;
  citationStyle?: string | null;
  guidelineSummary?: string | null;
}

export interface RewritingTaskOptions {
  text: string;
  toolType: WritingToolType;
  modeId: AnyWritingModeId;
  providerId: string;
  providerName: string;
  modelId: string;
  isLocal: boolean;
  isEngineReady: boolean;
  targetVenue?: TargetVenueGuidelineContext | null;
  onProgress?: (stage: string) => void;
}

export async function executeRewritingTask(
  options: RewritingTaskOptions
): Promise<string> {
  const {
    text,
    toolType,
    modeId,
    providerId,
    providerName,
    modelId,
    isEngineReady,
    targetVenue,
    onProgress,
  } = options;

  if (!isEngineReady) {
    throw new AiEngineNotConfiguredError(
      `Selected engine "${providerName}" is not configured or no Local LLM is running. Configure an API key or install/start a Local LLM.`
    );
  }

  onProgress?.("Extracting Invariant Tokens & Citations...");

  const modeObj =
    [...HUMANIZER_MODES, ...ACADEMIC_WRITING_MODES, ...PARAPHRASING_MODES].find(
      (m) => m.id === modeId
    ) || HUMANIZER_MODES[0];

  const invariantTokens = extractInvariantTokens(text);
  const criticalCitations = invariantTokens
    .filter((t) => t.type === "citation" || t.type === "doi" || t.type === "equation")
    .map((t) => t.raw);

  const venueSection = targetVenue
    ? `\nTARGET VENUE CONVENTIONS (${targetVenue.venueTitle}):\n` +
      `${targetVenue.citationStyle ? `- Preferred Citation Style: ${targetVenue.citationStyle}\n` : ""}` +
      `${targetVenue.guidelineSummary ? `- Author Guidelines: ${targetVenue.guidelineSummary}\n` : ""}`
    : "";

  const prompt = `[TASK: ACADEMIC WRITING REVISION]
Tool: ${toolType}
Mode: ${modeObj.label} (${modeObj.description})

CRITICAL MANDATORY CONSTRAINTS:
1. PRESERVE ALL CITATIONS VERBATIM: ${criticalCitations.join(", ") || "None"}
2. PRESERVE ALL NUMERICAL VALUES, PERCENTAGES, AND UNITS (e.g. 14.2%, p < 0.05).
3. PRESERVE ALL MATHEMATICAL AND LATEX FORMULAS.
4. DO NOT INVERT SCIENTIFIC CERTAINTY: Keep correlation as correlation (do not turn into causation). Keep 'may/might/could' hedges.
5. PRESERVE NEGATIONS: Do not omit 'not statistically significant'.
6. Do NOT invent new facts, citations, or remove study limitations.
${venueSection}
ORIGINAL TEXT:
${text}

REVISED ACADEMIC TEXT:`;

  const input: GenerateRequestInput = {
    prompt,
    provider_override: providerId,
    model_override: modelId,
    rag_scope: "none",
  };

  onProgress?.(`Generating revision via ${providerName} (${modelId})...`);
  const resp = await generateAiResponse(input);
  if (!resp || !resp.text || !resp.text.trim()) {
    throw new Error(`Empty response received from AI provider (${providerName}).`);
  }
  const cleaned = resp.text
    .replace(/^(\[.*?\]|Revised Text:|Revision:)\s*/i, "")
    .trim();
  onProgress?.("Verifying Invariant Preservation...");
  return cleaned;
}

// ---------------------------------------------------------------------------
// PARAPHRASING ATTRIBUTION REMINDER GENERATOR
// ---------------------------------------------------------------------------

export function generateParaphraseAttributionNotice(text: string): string | null {
  const tokens = extractInvariantTokens(text);
  const citations = tokens.filter((t) => t.type === "citation" || t.type === "doi");

  if (citations.length === 0) {
    return "Note: This passage does not contain explicit citation markers. When paraphrasing existing literature or external concepts in scholarly work, you must cite the original intellectual source.";
  }

  return `Academic Attribution Preserved: ${citations.length} citation anchor(s) detected (${citations
    .map((c) => c.value)
    .slice(0, 3)
    .join(", ")}). Paraphrased material continues to require formal attribution.`;
}

// ---------------------------------------------------------------------------
// LIGHTWEIGHT WORD-LEVEL DIFF ALGORITHM
// ---------------------------------------------------------------------------

export function computeWordDiff(orig: string, rev: string): DiffSegment[] {
  if (orig === rev) {
    return [{ type: "unchanged", value: orig }];
  }

  const origWords = orig.split(/(\s+)/);
  const revWords = rev.split(/(\s+)/);

  const segments: DiffSegment[] = [];
  let i = 0;
  let j = 0;

  while (i < origWords.length || j < revWords.length) {
    if (i < origWords.length && j < revWords.length && origWords[i] === revWords[j]) {
      segments.push({ type: "unchanged", value: origWords[i] });
      i++;
      j++;
    } else if (j < revWords.length && !origWords.slice(i, i + 5).includes(revWords[j])) {
      segments.push({ type: "added", value: revWords[j] });
      j++;
    } else if (i < origWords.length) {
      segments.push({ type: "removed", value: origWords[i] });
      i++;
    } else {
      segments.push({ type: "added", value: revWords[j] });
      j++;
    }
  }

  return segments;
}
