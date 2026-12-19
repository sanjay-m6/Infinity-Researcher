import React, { useEffect, useMemo, useState } from "react";
import { Check, Info, LayoutTemplate, Plus, RotateCcw, Search, Trash2 } from "lucide-react";
import { Modal } from "../../../../components/ui";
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
      (acc, act) => acc + (act.is_milestone ? 0 : Math.max(0, act.estimated_duration_minutes)),
      0
    );
    return convertMinutesToUnit(totalMins, "days", workingMinutesPerDay);
  }, [editableActivities, workingMinutesPerDay]);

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
      onToast?.(`Imported ${sanitized.length} activities from "${selected.name}".`, "success");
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
          <div className="text-xs text-muted-foreground tabular-nums">
            {selected ? (
              <>
                <span className="font-medium text-foreground">{selected.name}</span>
                {" • "}
                {editableActivities.length} activities • ~{totalEstimatedDays} working days sum
              </>
            ) : (
              "Select a research template to preview"
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-border bg-background px-3.5 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={applying || !selected || editableActivities.length === 0}
              onClick={() => void handleApply()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              {applying
                ? "Importing..."
                : `Import ${editableActivities.length} ${
                    editableActivities.length === 1 ? "Activity" : "Activities"
                  }`}
            </button>
          </div>
        </div>
      }
    >
      <div className="flex flex-1 min-h-0 flex-col md:flex-row">
        {/* Left Template Selector Column */}
        <div className="w-full md:w-72 lg:w-80 shrink-0 border-b md:border-b-0 md:border-r border-border bg-muted/15 flex flex-col min-h-0">
          <div className="p-3 border-b border-border/70">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter 14 templates..."
                aria-label="Filter research templates"
                className="w-full rounded-lg border border-border bg-background pl-8 pr-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-1 max-h-48 md:max-h-[60vh]">
            {loadingTemplates && templates.length === 0 ? (
              <div className="p-4 text-center text-muted-foreground">
                Loading research templates...
              </div>
            ) : filteredTemplates.length === 0 ? (
              <div className="p-4 text-center text-muted-foreground">
                No templates match "{searchQuery}".
              </div>
            ) : (
              filteredTemplates.map((tpl) => {
                const active = selected?.id === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => selectTemplate(tpl)}
                    className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                      active
                        ? "border-primary bg-primary/10 text-foreground shadow-xs"
                        : "border-transparent hover:bg-muted/70 text-muted-foreground"
                    }`}
                  >
                    <div className="font-semibold text-foreground leading-snug">
                      {tpl.name}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span className="truncate">{tpl.category}</span>
                      <span className="shrink-0 tabular-nums font-mono">
                        ~{tpl.estimated_total_days}d • {tpl.activities.length}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Preview & Editable Table Workspace */}
        <div className="flex-1 min-w-0 flex flex-col min-h-0 bg-card">
          {selected ? (
            <>
              <div className="px-5 py-3.5 border-b border-border/70 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <LayoutTemplate className="h-4 w-4 text-primary shrink-0" />
                    <h4 className="text-sm font-semibold text-foreground">{selected.name}</h4>
                    <span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {selected.category}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {selected.description}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={resetCurrentTemplate}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-accent"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset Defaults
                </button>
              </div>

              <div className="px-5 pt-3">
                <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                  <Info className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{selected.disclaimer}</span>
                </div>
              </div>

              <div className="flex-1 min-h-0 px-5 py-3 flex flex-col gap-2.5">
                <div className="flex-1 min-h-0 max-h-[42vh] overflow-y-auto overflow-x-auto rounded-lg border border-border">
                  <table className="w-full min-w-[540px] text-left border-collapse">
                    <thead className="bg-muted/70 text-[11px] font-semibold text-muted-foreground sticky top-0 z-10 border-b border-border">
                      <tr>
                        <th className="px-3 py-2 w-14">Code</th>
                        <th className="px-3 py-2">Activity Title</th>
                        <th className="px-3 py-2 w-36">Phase</th>
                        <th className="px-3 py-2 w-24">Preds</th>
                        <th className="px-3 py-2 w-28">Est. Days</th>
                        <th className="px-2 py-2 w-10 text-center" aria-label="Actions" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {editableActivities.map((act, idx) => (
                        <tr key={act.code} className="hover:bg-muted/25">
                          <td className="px-3 py-1.5 font-mono font-semibold text-primary">
                            {act.code}
                          </td>
                          <td className="px-3 py-1.5">
                            <input
                              type="text"
                              value={act.title}
                              onChange={(e) => updateActivityTitle(idx, e.target.value)}
                              aria-label={`Title for ${act.code}`}
                              className="w-full rounded border border-transparent bg-transparent px-1.5 py-1 font-medium text-foreground hover:border-border focus:border-primary focus:bg-background focus:outline-none"
                            />
                          </td>
                          <td className="px-3 py-1.5">
                            <select
                              value={act.phase}
                              onChange={(e) => updateActivityPhase(idx, e.target.value)}
                              aria-label={`Phase for ${act.code}`}
                              className="w-full rounded border border-border bg-background px-1.5 py-1 text-[11px] text-foreground"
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
                          <td className="px-3 py-1.5 font-mono text-[11px] text-muted-foreground">
                            {act.predecessors.join(", ") || "—"}
                          </td>
                          <td className="px-3 py-1.5">
                            <div className="flex items-center gap-1">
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
                                className="w-16 rounded border border-border bg-background px-2 py-1 text-right tabular-nums text-foreground disabled:opacity-50"
                              />
                              <span className="text-[11px] text-muted-foreground">d</span>
                            </div>
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <button
                              type="button"
                              disabled={editableActivities.length <= 1}
                              onClick={() => removeActivityRow(idx)}
                              title="Remove activity from import"
                              aria-label={`Remove ${act.code}`}
                              className="rounded p-1 text-muted-foreground hover:bg-red-500/10 hover:text-red-500 disabled:opacity-30"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>
                    Click any title, phase, or duration to customize before importing.
                  </span>
                  <button
                    type="button"
                    onClick={addCustomStep}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 font-medium text-foreground hover:bg-accent"
                  >
                    <Plus className="h-3.5 w-3.5 text-primary" />
                    Add Step
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-8 text-muted-foreground">
              Select a template from the left list to inspect its schedule workflow.
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
