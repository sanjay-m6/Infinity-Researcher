import type { ResearchProject, UpdateProjectInput } from "../../lib/desktop-api/types";

export function parseProjectTags(tagsJson: string | undefined | null): string[] {
  if (!tagsJson) return [];
  try {
    const parsed = JSON.parse(tagsJson);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

/**
 * Builds a complete UpdateProjectInput payload from the current persisted project row
 * so partial edits (Notes, Settings, CPM Dates, Completion status) never wipe omitted
 * columns to NULL or reset tags_json to "[]" in ProjectRepository::update_project.
 */
export function buildFullUpdateProjectInput(
  project: ResearchProject,
  overrides: Partial<Omit<UpdateProjectInput, "id">> = {}
): UpdateProjectInput {
  return {
    id: project.id,
    title: overrides.title !== undefined ? overrides.title : project.title,
    description:
      overrides.description !== undefined
        ? overrides.description
        : (project.description ?? null),
    objective:
      overrides.objective !== undefined
        ? overrides.objective
        : (project.objective ?? null),
    research_questions:
      overrides.research_questions !== undefined
        ? overrides.research_questions
        : (project.research_questions ?? null),
    hypotheses:
      overrides.hypotheses !== undefined
        ? overrides.hypotheses
        : (project.hypotheses ?? null),
    expected_outcomes:
      overrides.expected_outcomes !== undefined
        ? overrides.expected_outcomes
        : (project.expected_outcomes ?? null),
    primary_domain_id:
      overrides.primary_domain_id !== undefined
        ? overrides.primary_domain_id
        : (project.primary_domain_id ?? null),
    subdomain_id:
      overrides.subdomain_id !== undefined
        ? overrides.subdomain_id
        : (project.subdomain_id ?? null),
    custom_domain_text:
      overrides.custom_domain_text !== undefined
        ? overrides.custom_domain_text
        : (project.custom_domain_text ?? null),
    status: overrides.status !== undefined ? overrides.status : project.status,
    priority: overrides.priority !== undefined ? overrides.priority : project.priority,
    start_date:
      overrides.start_date !== undefined
        ? overrides.start_date
        : (project.start_date ?? null),
    target_deadline:
      overrides.target_deadline !== undefined
        ? overrides.target_deadline
        : (project.target_deadline ?? null),
    tags:
      overrides.tags !== undefined
        ? overrides.tags
        : parseProjectTags(project.tags_json),
    notes: overrides.notes !== undefined ? overrides.notes : (project.notes ?? null),
  };
}
