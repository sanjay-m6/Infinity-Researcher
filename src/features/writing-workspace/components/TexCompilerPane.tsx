import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  Play,
  Zap,
  FileText,
  AlertTriangle,
  CheckCircle2,
  Download,
  Terminal,
  Loader2,
  Wand2,
  Wrench,
} from "lucide-react";
import { Button } from "../../../components/ui/Button";
import {
  checkTexEnvironment,
  compileTexDocument,
  cancelTexCompile,
  installBuiltinTexEngine,
} from "../../../lib/desktop-api";
import type {
  TexEngineInfo,
  TexCompileResult,
} from "../../../lib/desktop-api/types";
import { getErrorMessage } from "../../../lib/tauri-bridge";

export interface TexCompilerPaneProps {
  initialDraftText?: string;
  onShowToast?: (message: string, type?: "success" | "error" | "info") => void;
}

const TEX_TEMPLATES: Record<string, { label: string; content: string }> = {
  article: {
    label: "Academic Article",
    content: `\\documentclass[11pt,twocolumn]{article}
\\usepackage[utf8]{inputenc}
\\usepackage{amsmath,amssymb}
\\usepackage{graphicx}
\\usepackage{hyperref}

\\title{Local-First Academic Research Synthesis}
\\author{Researcher Name}
\\date{\\today}

\\begin{document}
\\maketitle

\\begin{abstract}
This paper presents a local-first workflow for synthesizing scientific literature with deterministic verification.
\\end{abstract}

\\section{Introduction}
Modern academic workflows require reproducible tooling and fast iteration cycles.

\\section{Methodology}
We evaluate incremental compilation latency $T_{\\text{compile}}$ across cached workspaces:
\\begin{equation}
T_{\\text{compile}} = T_{\\text{parse}} + T_{\\text{typeset}}
\\end{equation}

\\section{Conclusion}
Incremental caching enables sub-second feedback during manuscript authoring.

\\end{document}
`,
  },
  arxiv: {
    label: "arXiv Preprint",
    content: `\\documentclass[11pt]{article}
\\usepackage[margin=1in]{geometry}
\\usepackage{amsmath,amssymb}
\\usepackage{hyperref}

\\title{Preprint Title: Fast TeX Compilation in Desktop Workspaces}
\\author{Author One \\and Author Two}
\\date{\\today}

\\begin{document}
\\maketitle

\\begin{abstract}
A concise summary of the research contribution, methodology, and empirical findings.
\\end{abstract}

\\section{Introduction}
Introduce the research problem and motivation here.

\\section{Results}
Summarize key experimental results and observations.

\\end{document}
`,
  },
};

function wrapDraftAsLatex(draft: string): string {
  const escaped = draft
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1");
  return `\\documentclass[11pt]{article}
\\usepackage[margin=1in]{geometry}
\\usepackage[utf8]{inputenc}

\\title{Working Manuscript Draft}
\\date{\\today}

\\begin{document}
\\maketitle

${escaped}

\\end{document}
`;
}

export const TexCompilerPane: React.FC<TexCompilerPaneProps> = ({
  initialDraftText = "",
  onShowToast,
}) => {
  const [texContent, setTexContent] = useState<string>(
    TEX_TEMPLATES.article.content
  );
  const [selectedTemplate, setSelectedTemplate] = useState<string>("article");
  const [fastMode, setFastMode] = useState<boolean>(true);
  const [autoCompile, setAutoCompile] = useState<boolean>(true);
  const [engineInfo, setEngineInfo] = useState<TexEngineInfo | null>(null);
  const [isInstallingEngine, setIsInstallingEngine] = useState<boolean>(false);
  const [isCompiling, setIsCompiling] = useState<boolean>(false);
  const [compileResult, setCompileResult] = useState<TexCompileResult | null>(
    null
  );
  const [compileError, setCompileError] = useState<string | null>(null);
  const [showLog, setShowLog] = useState<boolean>(false);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);

  const refreshEngine = useCallback(async () => {
    try {
      const info = await checkTexEnvironment();
      setEngineInfo(info);
    } catch {
      setEngineInfo(null);
    }
  }, []);

  useEffect(() => {
    void refreshEngine();
  }, [refreshEngine]);

  const handleCompile = useCallback(async () => {
    setIsCompiling(true);
    setCompileError(null);
    try {
      const result = await compileTexDocument({
        doc_id: "writing_workspace_active",
        tex_content: texContent,
        fast_mode: fastMode,
      });
      setCompileResult(result);
      if (!result.success && result.diagnostics.length > 0) {
        setShowLog(true);
      }
    } catch (err) {
      const msg = getErrorMessage(err, "LaTeX compilation failed");
      setCompileError(msg);
    } finally {
      setIsCompiling(false);
    }
  }, [texContent, fastMode]);

  useEffect(() => {
    if (!autoCompile || !engineInfo?.available) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      void handleCompile();
    }, 700);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [texContent, fastMode, autoCompile, engineInfo?.available, handleCompile]);

  const handleInstallTectonic = async () => {
    setIsInstallingEngine(true);
    try {
      await installBuiltinTexEngine();
      await refreshEngine();
      onShowToast?.("Built-in Tectonic TeX compiler installed.", "success");
    } catch (err) {
      const msg = getErrorMessage(err, "Failed to install TeX engine");
      onShowToast?.(`Failed to install TeX engine: ${msg}`, "error");
    } finally {
      setIsInstallingEngine(false);
    }
  };

  const handleImportDraft = () => {
    if (!initialDraftText.trim()) {
      onShowToast?.("No active writing draft to import.", "info");
      return;
    }
    setTexContent(wrapDraftAsLatex(initialDraftText));
    onShowToast?.("Imported current draft into LaTeX template.", "success");
  };

  const handleDownloadPdf = () => {
    if (!compileResult?.pdf_base64) return;
    const link = document.createElement("a");
    link.href = `data:application/pdf;base64,${compileResult.pdf_base64}`;
    link.download = "manuscript.pdf";
    link.click();
  };

  const jumpToLine = (line: number | null) => {
    if (!line || !editorRef.current) return;
    const lines = texContent.split("\n");
    let pos = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length); i++) {
      pos += lines[i].length + 1;
    }
    editorRef.current.focus();
    editorRef.current.setSelectionRange(pos, pos);
  };

  return (
    <div className="flex flex-col h-full min-h-[620px] gap-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-card border border-border">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="LaTeX Template"
            value={selectedTemplate}
            onChange={(e) => {
              const key = e.target.value;
              setSelectedTemplate(key);
              if (TEX_TEMPLATES[key]) setTexContent(TEX_TEMPLATES[key].content);
            }}
            className="text-xs px-2.5 py-1.5 rounded-lg border border-border bg-background text-foreground"
          >
            {Object.entries(TEX_TEMPLATES).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>

          <Button
            variant="outline"
            size="sm"
            onClick={handleImportDraft}
            className="text-xs"
          >
            <Wand2 className="w-3.5 h-3.5 mr-1.5" />
            Import Draft
          </Button>

          <label className="flex items-center gap-1.5 text-xs text-foreground cursor-pointer px-2">
            <input
              type="checkbox"
              checked={fastMode}
              onChange={(e) => setFastMode(e.target.checked)}
              className="rounded border-border"
            />
            <Zap className="w-3.5 h-3.5 text-warning" />
            Fast Draft
          </label>

          <label className="flex items-center gap-1.5 text-xs text-foreground cursor-pointer px-2">
            <input
              type="checkbox"
              checked={autoCompile}
              onChange={(e) => setAutoCompile(e.target.checked)}
              className="rounded border-border"
            />
            Auto-Compile
          </label>
        </div>

        <div className="flex items-center gap-2">
          {engineInfo && (
            <span className="text-[11px] font-mono px-2 py-1 rounded-md bg-surface-muted text-foreground">
              {engineInfo.available
                ? `Engine: ${engineInfo.active_engine}`
                : "No TeX Engine"}
            </span>
          )}

          {engineInfo && !engineInfo.available && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleInstallTectonic()}
              disabled={isInstallingEngine}
              className="text-xs"
            >
              {isInstallingEngine ? (
                <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
              ) : (
                <Wrench className="w-3.5 h-3.5 mr-1.5" />
              )}
              Install Built-in TeX
            </Button>
          )}

          {isCompiling ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void cancelTexCompile()}
              className="text-xs text-destructive"
            >
              <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
              Cancel
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleCompile()}
              className="text-xs"
            >
              <Play className="w-3.5 h-3.5 mr-1.5" />
              Compile
            </Button>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={handleDownloadPdf}
            disabled={!compileResult?.pdf_base64}
            className="text-xs"
          >
            <Download className="w-3.5 h-3.5 mr-1.5" />
            Export PDF
          </Button>
        </div>
      </div>

      {/* Split Editor & PDF Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 flex-1 min-h-[460px]">
        {/* Left: LaTeX Editor */}
        <div className="flex flex-col rounded-xl border border-border bg-card overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-background/70 text-xs font-medium text-foreground">
            <span className="flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-primary" />
              paper.tex
            </span>
            <button
              type="button"
              onClick={() => setShowLog((s) => !s)}
              className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5" />
              {showLog ? "Hide Log" : "Show Log"}
            </button>
          </div>
          <textarea
            ref={editorRef}
            value={texContent}
            onChange={(e) => setTexContent(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void handleCompile();
              }
            }}
            spellCheck={false}
            aria-label="LaTeX Source Editor"
            className="flex-1 w-full p-3 font-mono text-xs leading-relaxed bg-transparent text-foreground resize-none focus:outline-none"
          />
        </div>

        {/* Right: Live PDF Preview */}
        <div className="flex flex-col rounded-xl border border-border bg-card overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-background/70 text-xs">
            <span className="font-medium text-foreground">
              Live PDF Preview
            </span>
            {compileResult && (
              <span className="flex items-center gap-1.5 text-[11px] font-mono">
                {compileResult.success ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-success" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-destructive" />
                )}
                {compileResult.duration_ms}ms · {compileResult.engine_used}
              </span>
            )}
          </div>

          {compileError ? (
            <div className="p-4 text-xs text-destructive font-mono">
              {compileError}
            </div>
          ) : compileResult?.pdf_base64 ? (
            <iframe
              title="Compiled LaTeX PDF Preview"
              src={`data:application/pdf;base64,${compileResult.pdf_base64}`}
              className="w-full flex-1 border-0 bg-surface-muted"
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-xs text-muted-foreground">
              <FileText className="w-8 h-8 mb-2 opacity-40" />
              <p>Click Compile (or press Ctrl+Enter) to render PDF.</p>
            </div>
          )}
        </div>
      </div>

      {/* Diagnostics & Raw Log Drawer */}
      {showLog && compileResult && (
        <div className="rounded-xl border border-border bg-background p-3 space-y-2 max-h-48 overflow-y-auto">
          {compileResult.diagnostics.length > 0 && (
            <div className="space-y-1">
              {compileResult.diagnostics.map((d, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => jumpToLine(d.line)}
                  className={`w-full text-left text-xs px-2.5 py-1.5 rounded-lg flex items-center gap-2 cursor-pointer ${
                    d.severity === "error"
                      ? "bg-destructive-muted text-destructive"
                      : "bg-warning-muted text-warning"
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span className="font-mono font-semibold">
                    {d.line ? `L${d.line}` : "Log"}:
                  </span>
                  <span className="truncate">{d.message}</span>
                </button>
              ))}
            </div>
          )}
          <pre className="text-[11px] font-mono text-foreground whitespace-pre-wrap">
            {compileResult.raw_log || "No compiler log output."}
          </pre>
        </div>
      )}
    </div>
  );
};
