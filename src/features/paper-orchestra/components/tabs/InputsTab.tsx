import React from "react";

interface InputsTabProps {
  ideaMarkdown: string;
  experimentalLogMarkdown: string;
}

export const InputsTab: React.FC<InputsTabProps> = ({
  ideaMarkdown,
  experimentalLogMarkdown,
}) => {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 p-5">
      <section className="rounded-xl border border-border bg-card p-4 flex flex-col gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Locked Research Idea (`idea.md`)
        </h3>
        <pre className="whitespace-pre-wrap text-xs font-mono leading-relaxed text-foreground bg-background rounded-lg border border-border p-3 max-h-[65vh] overflow-y-auto">
          {ideaMarkdown || "No idea.md recorded for this run."}
        </pre>
      </section>

      <section className="rounded-xl border border-border bg-card p-4 flex flex-col gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Locked Experimental Log (`experimental_log.md`)
        </h3>
        <pre className="whitespace-pre-wrap text-xs font-mono leading-relaxed text-foreground bg-background rounded-lg border border-border p-3 max-h-[65vh] overflow-y-auto">
          {experimentalLogMarkdown || "No experimental_log.md recorded for this run."}
        </pre>
      </section>
    </div>
  );
};
