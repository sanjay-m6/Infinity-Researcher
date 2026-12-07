import React, { useState } from "react";
import { Code2, LayoutList } from "lucide-react";
import { Badge } from "../../../../components/ui/Badge";
import { Button } from "../../../../components/ui/Button";
import type { Outline } from "../../../../types/pipeline";

interface OutlineTabProps {
  outline: Outline | null;
  outlineV1: Outline | null;
}

export const OutlineTab: React.FC<OutlineTabProps> = ({ outline, outlineV1 }) => {
  const [viewMode, setViewMode] = useState<"tree" | "json">("tree");
  const active = outlineV1 ?? outline;

  if (!active) {
    return (
      <div className="p-8 text-center text-xs text-muted-foreground">
        Outline blueprint (`outline.json`) will appear once Step 1 finishes.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 p-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold">Structured Research Blueprint</h3>
          <Badge size="sm" variant={outlineV1 ? "success" : "primary"}>
            {outlineV1 ? "outline_v1.json (grounded)" : "outline.json (initial)"}
          </Badge>
        </div>
        <div className="flex gap-1.5">
          <Button
            size="xs"
            variant={viewMode === "tree" ? "primary" : "outline"}
            onClick={() => setViewMode("tree")}
          >
            <LayoutList className="w-3.5 h-3.5" />
            Explorer
          </Button>
          <Button
            size="xs"
            variant={viewMode === "json" ? "primary" : "outline"}
            onClick={() => setViewMode("json")}
          >
            <Code2 className="w-3.5 h-3.5" />
            Raw JSON
          </Button>
        </div>
      </div>

      {viewMode === "json" ? (
        <pre className="rounded-xl border border-border bg-slate-950 text-slate-200 p-4 text-[11px] font-mono overflow-auto max-h-[68vh]">
          {JSON.stringify(active, null, 2)}
        </pre>
      ) : (
        <div className="flex flex-col gap-4">
          {/* Plotting Plan */}
          <section className="rounded-xl border border-border bg-card p-4 flex flex-col gap-2.5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Plotting &amp; Visualization Plan ({active.plotting_plan.length})
            </h4>
            {active.plotting_plan.length === 0 ? (
              <p className="text-xs text-muted-foreground">No generated visuals planned.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {active.plotting_plan.map((p) => (
                  <div
                    key={p.figure_id}
                    className="rounded-lg border border-border bg-background p-3 text-xs flex flex-col gap-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-primary">
                        {p.figure_id}
                      </span>
                      <div className="flex gap-1">
                        <Badge size="sm" variant="outline">
                          {p.plot_type}
                        </Badge>
                        <Badge size="sm" variant="outline">
                          {p.aspect_ratio}
                        </Badge>
                      </div>
                    </div>
                    <div className="font-medium">{p.title}</div>
                    <p className="text-muted-foreground">{p.objective}</p>
                    <div className="text-[11px] font-mono text-muted-foreground">
                      source: {p.data_source}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Intro & Related Work Strategy */}
          <section className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Introduction &amp; Related Work Investigation Graph
            </h4>
            <div className="rounded-lg border border-border bg-background p-3 text-xs space-y-1.5">
              <div className="font-semibold">Introduction Strategy</div>
              <p>
                <span className="text-muted-foreground">Hook: </span>
                {active.intro_related_work_plan.introduction_strategy.hook_hypothesis}
              </p>
              <p>
                <span className="text-muted-foreground">Gap Hypothesis: </span>
                {active.intro_related_work_plan.introduction_strategy.problem_gap_hypothesis}
              </p>
              <div className="flex flex-wrap gap-1 pt-1">
                {active.intro_related_work_plan.introduction_strategy.search_directions.map(
                  (q) => (
                    <Badge key={q} size="sm" variant="info">
                      {q}
                    </Badge>
                  )
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {active.intro_related_work_plan.related_work_strategy.subsections.map((rw) => (
                <div
                  key={rw.subsection_title}
                  className="rounded-lg border border-border bg-background p-3 text-xs space-y-1"
                >
                  <div className="font-semibold">{rw.subsection_title}</div>
                  <div className="text-[11px] text-primary font-medium">
                    Cluster: {rw.methodology_cluster}
                  </div>
                  <p className="text-muted-foreground">{rw.limitation_hypothesis}</p>
                  <p className="text-muted-foreground">
                    <span className="font-medium text-foreground">Bridge: </span>
                    {rw.bridge_to_our_method}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Section Plan */}
          <section className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Section Plan ({active.section_plan.length})
            </h4>
            <div className="space-y-3">
              {active.section_plan.map((sec) => (
                <div
                  key={sec.section_title}
                  className="rounded-lg border border-border bg-background p-3 text-xs space-y-2"
                >
                  <div className="font-semibold text-sm">{sec.section_title}</div>
                  <div className="space-y-2 pl-2 border-l-2 border-primary/30">
                    {sec.subsections.map((sub) => (
                      <div key={sub.subsection_title} className="space-y-1">
                        <div className="font-medium">{sub.subsection_title}</div>
                        <ul className="list-disc list-inside text-muted-foreground space-y-0.5">
                          {sub.content_bullets.map((b, idx) => (
                            <li key={idx}>{b}</li>
                          ))}
                        </ul>
                        {sub.citation_candidates && sub.citation_candidates.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {sub.citation_candidates.map((c) => (
                              <Badge key={c} size="sm" variant="outline">
                                @{c}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
