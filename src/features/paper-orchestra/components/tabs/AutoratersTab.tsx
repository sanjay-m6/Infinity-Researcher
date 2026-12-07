import React, { useState } from "react";
import { FlaskConical, FolderSearch, Play } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { isTauriEnvironment } from "../../../../lib/tauri-bridge";
import { Badge } from "../../../../components/ui/Badge";
import { Button } from "../../../../components/ui/Button";
import {
  runAutoraterAgentReview,
  runAutoraterCitationF1,
  runAutoraterLitReview,
  runAutoraterSxs,
} from "../../../../lib/desktop-api/paperOrchestra";

type AutoraterKind = "agent_review" | "citation_f1" | "lit_review" | "sxs";

interface AutoratersTabProps {
  defaultModel: string;
  activeFinalPdfPath: string | null;
}

export const AutoratersTab: React.FC<AutoratersTabProps> = ({
  defaultModel,
  activeFinalPdfPath,
}) => {
  const [kind, setKind] = useState<AutoraterKind>("agent_review");
  const [modelName, setModelName] = useState(defaultModel);
  const [pdf1, setPdf1] = useState(activeFinalPdfPath ?? "");
  const [pdf2, setPdf2] = useState("");
  const [numEnsemble, setNumEnsemble] = useState(3);
  const [avgCitations, setAvgCitations] = useState(58);
  const [sxsMode, setSxsMode] = useState<"sxs_lit_review" | "sxs_paper_quality">(
    "sxs_paper_quality"
  );
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultJson, setResultJson] = useState<Record<string, unknown> | null>(null);

  const pickPdf = async (setter: (path: string) => void) => {
    if (!isTauriEnvironment()) return;
    const picked = await open({
      multiple: false,
      filters: [{ name: "PDF Manuscripts", extensions: ["pdf"] }],
    });
    if (typeof picked === "string" && picked.trim().length > 0) {
      setter(picked);
    }
  };

  const handleRun = async () => {
    setIsRunning(true);
    setError(null);
    setResultJson(null);
    try {
      if (kind === "agent_review") {
        const res = await runAutoraterAgentReview(pdf1, modelName, numEnsemble);
        setResultJson(res as unknown as Record<string, unknown>);
      } else if (kind === "citation_f1") {
        const res = await runAutoraterCitationF1(pdf1, pdf2, modelName);
        setResultJson(res as unknown as Record<string, unknown>);
      } else if (kind === "lit_review") {
        const res = await runAutoraterLitReview(pdf1, modelName, avgCitations);
        setResultJson(res as unknown as Record<string, unknown>);
      } else {
        const res = await runAutoraterSxs(pdf1, pdf2, sxsMode, modelName);
        setResultJson(res as unknown as Record<string, unknown>);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsRunning(false);
    }
  };

  const needsSecondPdf = kind === "citation_f1" || kind === "sxs";

  return (
    <div className="flex flex-col gap-5 p-5">
      <div className="rounded-xl border border-border bg-card p-4 flex flex-col gap-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-primary" />
            <h3 className="text-sm font-semibold">Automated Evaluation &amp; Autoraters Lab</h3>
          </div>
          {activeFinalPdfPath && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => setPdf1(activeFinalPdfPath)}
            >
              Use Current Run `final_paper.pdf`
            </Button>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {(
            [
              ["agent_review", "AgentReview Ensemble"],
              ["citation_f1", "Citation F1 (P0/P1)"],
              ["lit_review", "LitReviewQuality (6-Axis)"],
              ["sxs", "Side-by-Side (Debiased)"],
            ] as const
          ).map(([id, label]) => (
            <Button
              key={id}
              size="sm"
              variant={kind === id ? "primary" : "outline"}
              onClick={() => setKind(id)}
            >
              {label}
            </Button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="flex flex-col gap-1">
            <span className="font-medium text-muted-foreground">
              {needsSecondPdf ? "Candidate / Paper 1 PDF Path" : "Target Manuscript PDF Path"}
            </span>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={pdf1}
                onChange={(e) => setPdf1(e.target.value)}
                placeholder="C:\\path\\to\\final_paper.pdf"
                className="flex-1 rounded-md border border-border bg-background px-2.5 py-1.5 font-mono"
              />
              <Button size="xs" variant="outline" onClick={() => pickPdf(setPdf1)}>
                <FolderSearch className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>

          {needsSecondPdf && (
            <div className="flex flex-col gap-1">
              <span className="font-medium text-muted-foreground">
                {kind === "citation_f1" ? "Ground-Truth Reference PDF Path" : "Comparison Paper 2 PDF Path"}
              </span>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={pdf2}
                  onChange={(e) => setPdf2(e.target.value)}
                  placeholder="C:\\path\\to\\reference.pdf"
                  className="flex-1 rounded-md border border-border bg-background px-2.5 py-1.5 font-mono"
                />
                <Button size="xs" variant="outline" onClick={() => pickPdf(setPdf2)}>
                  <FolderSearch className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          )}

          <label className="flex flex-col gap-1">
            <span className="font-medium text-muted-foreground">Judge LLM Model</span>
            <input
              type="text"
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              className="rounded-md border border-border bg-background px-2.5 py-1.5 font-mono"
            />
          </label>

          {kind === "agent_review" && (
            <label className="flex flex-col gap-1">
              <span className="font-medium text-muted-foreground">Ensemble Reviewer Count</span>
              <input
                type="number"
                min={1}
                max={5}
                value={numEnsemble}
                onChange={(e) => setNumEnsemble(Number(e.target.value) || 3)}
                className="rounded-md border border-border bg-background px-2.5 py-1.5"
              />
            </label>
          )}

          {kind === "lit_review" && (
            <label className="flex flex-col gap-1">
              <span className="font-medium text-muted-foreground">Venue Average Citation Norm</span>
              <input
                type="number"
                min={5}
                max={200}
                value={avgCitations}
                onChange={(e) => setAvgCitations(Number(e.target.value) || 58)}
                className="rounded-md border border-border bg-background px-2.5 py-1.5"
              />
            </label>
          )}

          {kind === "sxs" && (
            <label className="flex flex-col gap-1">
              <span className="font-medium text-muted-foreground">Comparison Mode</span>
              <select
                value={sxsMode}
                onChange={(e) =>
                  setSxsMode(e.target.value as "sxs_lit_review" | "sxs_paper_quality")
                }
                className="rounded-md border border-border bg-background px-2.5 py-1.5"
              >
                <option value="sxs_paper_quality">Holistic Paper Quality (Multimodal PDF)</option>
                <option value="sxs_lit_review">Literature Review Quality (Text)</option>
              </select>
            </label>
          )}
        </div>

        <div className="flex justify-end">
          <Button
            size="sm"
            variant="primary"
            disabled={!pdf1.trim() || (needsSecondPdf && !pdf2.trim())}
            isLoading={isRunning}
            onClick={handleRun}
          >
            <Play className="w-3.5 h-3.5" />
            Run Autorater
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300">
          {error}
        </div>
      )}

      {resultJson && (
        <div className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Autorater Output
            </span>
            <Badge size="sm" variant="success">
              Completed
            </Badge>
          </div>
          <pre className="rounded-lg bg-slate-950 text-slate-200 p-4 text-[11px] font-mono overflow-auto max-h-[60vh]">
            {JSON.stringify(resultJson, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
};
