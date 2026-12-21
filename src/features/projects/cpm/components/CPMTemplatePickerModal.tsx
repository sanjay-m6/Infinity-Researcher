import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  Info,
  LayoutTemplate,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Badge, Button, Modal, Skeleton } from "../../../../components/ui";
import {
  applyCpmResearchTemplate,
  listCpmResearchTemplates,
  type ResearchTemplateDefinition,
  type TemplateActivitySpec,
} from "../../../../lib/desktop-api/cpm";
import { convertMinutesToUnit, parseDurationToMinutes } from "../utils/durationFormat";
import { PHASE_LABELS, formatPhaseLabel } from "../utils/scheduleFormat";

interface CPMTemplatePickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  workingMinutesPerDay: number;
  onApplied: () => void;
  onToast?: (msg: string, type: "success" | "error" | "info" | "warning") => void;
}

export const CPMTemplatePickerModal: React.FC<CPMTemplatePickerModalProps> = ({
  isOpen,
  onClose,
  projectId,
  workingMinutesPerDay,
  onApplied,
  onToast,
}) => {
  const [templates, setTemplates] = useState<ResearchTemplateDefinition[]>([]);
  const [selected, setSelected] = useState<ResearchTemplateDefinition | null>(null);
  const [editableActivities, setEditableActivities] = useState<TemplateActivitySpec[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoadingTemplates(true);
    setSearchQuery("");
    void listCpmResearchTemplates()
      .then((list) => {
        if (!active) return;
        setTemplates(list);
        if (list.length > 0 && !selected) {
          setSelected(list[0]);
          setEditableActivities(
            list[0].activities.map((a) => ({ ...a, predecessors: [...a.predecessors] }))
          );
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingTemplates(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const selectTemplate = (tpl: ResearchTemplateDefinition) => {
    setSelected(tpl);
    setEditableActivities(
      tpl.activities.map((a) => ({ ...a, predecessors: [...a.predecessors] }))
    );
  };

  const resetCurrentTemplate = () => {
    if (!selected) return;
    setEditableActivities(
      selected.activities.map((a) => ({ ...a, predecessors: [...a.predecessors] }))
    );
  };

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return templates;
    return templates.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
    );
  }, [templates, searchQuery]);

  const totalEstimatedDays = useMemo(() => {
    const totalMins = editableActivities.reduce(
      (acc, act) =>
        acc + (act.is_milestone ? 0 : Math.max(0, act.estimated_duration_minutes)),
      0
    );
    return convertMinutesToUnit(totalMins, "days", workingMinutesPerDay);
  }, [editableActivities, workingMinutesPerDay]);

  const milestoneCount = useMemo(
    () => editableActivities.filter((a) => a.is_milestone).length,
    [editableActivities]
  );

  const updateActivityTitle = (idx: number, title: string) => {
    setEditableActivities((prev) =>
      prev.map((a, i) => (i === idx ? { ...a, title } : a))
    );
  };

  const updateActivityPhase = (idx: number, phase: string) => {
    setEditableActivities((prev) =>
      prev.map((a, i) => (i === idx ? { ...a, phase } : a))
    );
  };

  const updateActivityDays = (idx: number, daysVal: string) => {
    const num = Math.max(0, Number(daysVal || "0"));
    if (Number.isNaN(num)) return;
    const mins = parseDurationToMinutes(num, "days", workingMinutesPerDay);
    setEditableActivities((prev) =>
      prev.map((a, i) => (i === idx ? { ...a, estimated_duration_minutes: mins } : a))
    );
  };

  const removeActivityRow = (idx: number) => {
    setEditableActivities((prev) => {
      if (prev.length <= 1) return prev;
      const removedCode = prev[idx].code;
      return prev
        .filter((_, i) => i !== idx)
        .map((a) => ({
          ...a,
          predecessors: a.predecessors.filter((p) => p !== removedCode),
        }));
    });
  };

  const addCustomStep = () => {
    setEditableActivities((prev) => {
      const existing = new Set(prev.map((a) => a.code));
      let n = prev.length + 1;
      let code = `S${n}`;
      while (existing.has(code)) {
        n += 1;
        code = `S${n}`;
      }
      const last = prev[prev.length - 1];
      return [
        ...prev,
        {
          code,
          title: "Custom Research Activity",
          description: "Custom step added during template review.",
          phase: last?.phase ?? "experimentation",
          priority: "medium",
          estimated_duration_minutes: workingMinutesPerDay * 2,
          duration_unit: "days",
          predecessors: last ? [last.code] : [],
          dependency_type: "finish_to_start",
          lag_minutes: 0,
          is_milestone: false,
        },
      ];
    });
  };

  const handleApply = async () => {
    if (!selected || applying || editableActivities.length === 0) return;
    const sanitized = editableActivities.map((a) => ({
      ...a,
      title: a.title.trim() || `Activity ${a.code}`,
    }));
    setApplying(true);
    try {
      const token = `${projectId}_${selected.id}_${Date.now()}`;
      await applyCpmResearchTemplate({
        project_id: projectId,
        template_id: selected.id,
        idempotency_token: token,
        activities: sanitized,
      });
      onToast?.(
        `Imported ${sanitized.length} activities from "${selected.name}".`,
        "success"
      );
      onApplied();
      onClose();
    } catch (err) {
      onToast?.(
        err instanceof Error ? err.message : "Could not apply template.",
        "error"
      );
    } finally {
      setApplying(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Academic Research Project Templates"
      description="Preview and customize activities, phases, and duration estimates before importing into your project schedule."
      maxWidth="5xl"
      bodyClassName="p-0 flex-1 min-h-0 overflow-hidden flex flex-col text-xs text-foreground"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums min-w-0">
            {selected ? (
              <>
                <span className="font-semibold text-foreground truncate max-w-[260px]">
                  {selected.name}
                </span>
                <span className="text-border" aria-hidden="true">
                  |
                </span>
                <span>
                  {editableActivities.length}{" "}
                  {editableActivities.length === 1 ? "activity" : "activities"}
                </span>
                {milestoneCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {milestoneCount}{" "}
                      {milestoneCount === 1 ? "milestone" : "milestones"}
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[11px] text-foreground">
                  ~{totalEstimatedDays}d sum
                </span>
              </>
            ) : (
              "Select a research template to preview"
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              isLoading={applying}
              disabled={applying || !selected || editableActivities.length === 0}
              onClick={() => void handleApply()}
              className="gap-1.5"
            >
              <Check className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>
                {applying
                  ? "Importing..."
                  : `Import ${editableActivities.length} ${
                      editableActivities.length === 1 ? "Activity" : "Activities"
                    }`}
              </span>
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-1 min-h-0 flex-col md:flex-row h-[min(68vh,640px)]">
        {/* Left Template Selector Column */}
        <aside className="w-full md:w-64 lg:w-[272px] shrink-0 border-b md:border-b-0 md:border-r border-border bg-surface-muted/60 flex flex-col min-h-0">
          <div className="p-3 border-b border-border shrink-0">
            <div className="relative flex items-center">
              <Search
                className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 pointer-events-none"
                strokeWidth={1.5}
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Filter ${templates.length || 14} templates...`}
                aria-label="Filter research templates"
                className="w-full rounded-lg border border-input bg-background pl-8 pr-7 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear template filter"
                  className="absolute right-2 p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="h-3 w-3" strokeWidth={1.5} />
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1 max-h-48 md:max-h-none">
            {loadingTemplates && templates.length === 0 ? (
              <div className="space-y-2 p-1">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-border bg-card p-3 space-y-2"
                  >
                    <Skeleton className="h-3.5 w-4/5" />
                    <div className="flex justify-between gap-2">
                      <Skeleton className="h-2.5 w-20" />
                      <Skeleton className="h-2.5 w-12" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filteredTemplates.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground space-y-1">
                <p className="font-medium text-foreground">No matches</p>
                <p>No templates match &ldquo;{searchQuery}&rdquo;.</p>
              </div>
            ) : (
              filteredTemplates.map((tpl) => {
                const active = selected?.id === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => selectTemplate(tpl)}
                    aria-pressed={active}
                    className={`relative w-full rounded-lg border px-3 py-2.5 text-left transition-[background-color,border-color,color,transform] duration-150 cursor-pointer active:scale-[0.99] ${
                      active
                        ? "border-primary/50 bg-card text-foreground shadow-xs dark:shadow-none"
                        : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-2 bottom-2 w-0.5 rounded-r bg-primary"
                      />
                    )}
                    <div
                      className={`text-xs font-medium leading-snug ${
                        active ? "text-foreground" : "text-foreground/90"
                      }`}
                    >
                      {tpl.name}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span className="truncate">{tpl.category}</span>
                      <span className="shrink-0 tabular-nums font-mono px-1.5 py-0.5 rounded bg-muted/80 text-[10px] text-muted-foreground">
                        ~{tpl.estimated_total_days}d · {tpl.activities.length}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Preview & Editable Table Workspace */}
        <section className="flex-1 min-w-0 flex flex-col min-h-0 bg-card">
          {selected ? (
            <div
              key={selected.id}
              className="flex flex-col flex-1 min-h-0 motion-subview-enter"
            >
              {/* Template Header */}
              <div className="px-5 py-4 border-b border-border flex flex-wrap items-start justify-between gap-3 shrink-0">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="p-1.5 rounded-lg bg-primary/10 text-primary shrink-0">
                      <LayoutTemplate className="h-4 w-4" strokeWidth={1.5} />
                    </div>
                    <h4 className="text-base font-semibold tracking-tight text-foreground">
                      {selected.name}
                    </h4>
                    <Badge variant="secondary" size="sm">
                      {selected.category}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed max-w-2xl">
                    {selected.description}
                  </p>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={resetCurrentTemplate}
                  className="shrink-0 gap-1.5 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Reset defaults</span>
                </Button>
              </div>

              {/* Subtle Advisory Callout */}
              <div className="px-5 pt-3 shrink-0">
                <div className="flex items-start gap-2 rounded-lg border border-border bg-surface-muted px-3 py-2 text-[11px] text-muted-foreground leading-relaxed">
                  <Info
                    className="h-3.5 w-3.5 shrink-0 mt-0.5 text-warning"
                    strokeWidth={1.5}
                  />
                  <span>{selected.disclaimer}</span>
                </div>
              </div>

              {/* Editable Activity Schedule Table */}
              <div className="flex-1 min-h-0 px-5 py-3 flex flex-col gap-3">
                <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto rounded-xl border border-border bg-background">
                  <table className="w-full min-w-[520px] text-left border-collapse">
                    <thead className="bg-surface-muted text-[11px] font-medium text-muted-foreground sticky top-0 z-10 border-b border-border">
                      <tr>
                        <th className="px-3 py-2.5 w-14">Code</th>
                        <th className="px-3 py-2.5">Activity title</th>
                        <th className="px-3 py-2.5 w-36">Phase</th>
                        <th className="px-3 py-2.5 w-20">Preds</th>
                        <th className="px-3 py-2.5 w-24 text-right">Est. days</th>
                        <th className="px-2 py-2.5 w-9 text-center" aria-label="Actions" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-subtle bg-card">
                      {editableActivities.map((act, idx) => (
                        <tr
                          key={act.code}
                          className="group hover:bg-surface-muted/60 transition-colors"
                        >
                          <td className="px-3 py-2">
                            <span className="inline-flex items-center justify-center min-w-[26px] px-1.5 py-0.5 rounded-md bg-primary/10 text-primary font-mono text-[11px] font-medium">
                              {act.code}
                            </span>
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={act.title}
                              onChange={(e) => updateActivityTitle(idx, e.target.value)}
                              aria-label={`Title for ${act.code}`}
                              className="w-full rounded-md border border-transparent bg-transparent px-2 py-1 text-xs font-medium text-foreground hover:border-input focus:border-primary focus:bg-background focus:outline-none focus:ring-1 focus:ring-ring transition-colors"
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <select
                              value={act.phase}
                              onChange={(e) => updateActivityPhase(idx, e.target.value)}
                              aria-label={`Phase for ${act.code}`}
                              className="w-full rounded-md border border-input bg-background px-2 py-1 text-[11px] text-foreground focus:outline-none focus:ring-1 focus:ring-ring transition-colors cursor-pointer"
                            >
                              {!(act.phase in PHASE_LABELS) && (
                                <option value={act.phase}>
                                  {formatPhaseLabel(act.phase)}
                                </option>
                              )}
                              {Object.entries(PHASE_LABELS).map(([id, label]) => (
                                <option key={id} value={id}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2">
                            {act.predecessors.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {act.predecessors.map((pred) => (
                                  <span
                                    key={pred}
                                    className="px-1.5 py-0.5 rounded bg-muted font-mono text-[10px] text-muted-foreground"
                                  >
                                    {pred}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="font-mono text-[11px] text-muted-foreground/60">
                                —
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-1.5">
                            <div className="flex items-center justify-end gap-1">
                              <input
                                type="number"
                                min={0}
                                step="0.5"
                                disabled={act.is_milestone}
                                value={convertMinutesToUnit(
                                  act.estimated_duration_minutes,
                                  "days",
                                  workingMinutesPerDay
                                )}
                                onChange={(e) => updateActivityDays(idx, e.target.value)}
                                aria-label={`Estimated days for ${act.code}`}
                                className="w-14 rounded-md border border-input bg-background px-2 py-1 text-right text-xs tabular-nums font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-45"
                              />
                              <span className="text-[11px] text-muted-foreground w-2.5">
                                d
                              </span>
                            </div>
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <button
                              type="button"
                              disabled={editableActivities.length <= 1}
                              onClick={() => removeActivityRow(idx)}
                              title="Remove activity from import"
                              aria-label={`Remove ${act.code}`}
                              className="rounded-md p-1 text-muted-foreground hover:bg-destructive-muted hover:text-destructive disabled:opacity-30 transition-colors cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Bottom Hint + Add Step Action */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground shrink-0">
                  <span>
                    Click any title, phase, or duration to customize before importing.
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={addCustomStep}
                    className="gap-1 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5 text-primary" strokeWidth={1.5} />
                    <span>Add Step</span>
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 text-xs text-muted-foreground">
              Select a template from the left list to inspect its schedule workflow.
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
};
