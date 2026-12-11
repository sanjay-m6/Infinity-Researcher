import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  TableProperties,
  Plus,
  Download,
  Columns3,
  FileText,
  Search,
  Trash2,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  BookOpen,
  X,
  ArrowUpDown,
  GitCompare,
  Lightbulb,
  AlertCircle,
  Cpu,
} from "lucide-react";
import {
  MatrixWorkspace,
  MatrixWorkspaceDetail,
  MatrixRow,
  MatrixColumnConfig,
  MatrixExtraction,
  AiProvider,
} from "../../lib/desktop-api/types";
import * as desktopApi from "../../lib/desktop-api";
import { Button } from "../../components/ui/Button";
import { AITypingIndicator } from "../../components/loading";
import { MatrixAiAssistantPanel } from "./MatrixAiAssistantPanel";
import { EvidenceDetailsPanel } from "./EvidenceDetailsPanel";
import { TechnicalComparisonTab } from "./TechnicalComparisonTab";
import { ResearchProposalTab } from "./ResearchProposalTab";
import { ColumnConfigModal } from "./ColumnConfigModal";
import { AddPapersModal } from "./AddPapersModal";
import { MatrixConfirmDialog } from "./MatrixConfirmDialog";

interface ReviewMatrixViewProps {
  onNavigateToDiscoverPdf?: (paperId: string, pageNumber: number) => void;
  onSendProposalToOrchestra?: (title: string, markdown: string) => void;
  onNotify?: (message: string, type?: "success" | "info" | "warning" | "error") => void;
}

type MatrixViewTab = "matrix" | "technical" | "proposals";
type SortField = "added" | "title" | "year" | "completeness";
type PendingDeleteAction =
  | { kind: "remove_paper"; paperId: string; paperTitle: string }
  | { kind: "bulk_remove_papers"; paperIds: string[] }
  | {
      kind: "delete_workspace";
      workspaceId: string;
      workspaceTitle: string;
      paperCount: number;
    }
  | {
      kind: "delete_extraction";
      extraction: MatrixExtraction;
      paperTitle: string;
      columnLabel: string;
    }
  | null;

function buildMatrixBibtex(rows: MatrixRow[]): string {
  return rows
    .map((r) => {
      const surname =
        (r.authors[0] || "author")
          .split(" ")
          .pop()
          ?.replace(/[^a-zA-Z0-9]/g, "")
          .toLowerCase() || "paper";
      const yr = r.year || 2025;
      const key = `${surname}${yr}_${r.paper_id.slice(0, 6)}`;
      return `@article{${key},
  title = {${r.paper_title}},
  author = {${r.authors.join(" and ") || "Unknown"}},
  year = {${yr}}${r.venue ? `,\n  journal = {${r.venue}}` : ""}${r.doi ? `,\n  doi = {${r.doi}}` : ""}
}`;
    })
    .join("\n\n");
}

export const ReviewMatrixView: React.FC<ReviewMatrixViewProps> = ({
  onNavigateToDiscoverPdf,
  onSendProposalToOrchestra,
  onNotify,
}) => {
  const [workspaces, setWorkspaces] = useState<MatrixWorkspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>("");
  const [detail, setDetail] = useState<MatrixWorkspaceDetail | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isAiExtracting, setIsAiExtracting] = useState(false);
  const [extractingPaperId, setExtractingPaperId] = useState<string | null>(null);
  const [matrixError, setMatrixError] = useState<string | null>(null);
  const [statusAlert, setStatusAlert] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingDeleteAction>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Active Primary Workspace Tab
  const [activeViewTab, setActiveViewTab] = useState<MatrixViewTab>("matrix");
  const [proposalFocusAngle, setProposalFocusAngle] = useState("");

  // AI Provider Override
  const [aiProviders, setAiProviders] = useState<AiProvider[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState<string>("");

  // Table Controls
  const [searchFilter, setSearchFilter] = useState("");
  const [density, setDensity] = useState<"compact" | "comfortable">("compact");
  const [hideEmptyCols, setHideEmptyCols] = useState(false);
  const [sortField, setSortField] = useState<SortField>("added");
  const [sortDirection, setSortDirection] = useState<"ascending" | "descending">(
    "ascending"
  );
  const [selectedCompareIds, setSelectedCompareIds] = useState<string[]>([]);

  // Create Matrix Inline Controls
  const [isCreatingMatrix, setIsCreatingMatrix] = useState(false);
  const [newMatrixTitle, setNewMatrixTitle] = useState("");

  // Side-by-side Panel State
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<"ai_assistant" | "evidence_details">(
    "ai_assistant"
  );
  const [panelWidth, setPanelWidth] = useState(440);
  const [isResizing, setIsResizing] = useState(false);

  // Selection state
  const [selectedPaper, setSelectedPaper] = useState<MatrixRow | null>(null);
  const [selectedCell, setSelectedCell] = useState<{
    row: MatrixRow;
    col: MatrixColumnConfig;
    extraction: MatrixExtraction | null;
  } | null>(null);

  // Modals state
  const [isColumnModalOpen, setIsColumnModalOpen] = useState(false);
  const [isAddPapersOpen, setIsAddPapersOpen] = useState(false);

  // Mouse drag handle resizing
  const startResizing = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
  }, []);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing) return;
      const newWidth = window.innerWidth - e.clientX;
      if (newWidth >= 320 && newWidth <= 760) {
        setPanelWidth(newWidth);
      }
    };

    const handleMouseUp = () => {
      setIsResizing(false);
    };

    if (isResizing) {
      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    } else {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    }

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [isResizing]);

  useEffect(() => {
    let active = true;
    desktopApi
      .listAiProviders()
      .then((list) => {
        if (active && Array.isArray(list)) {
          setAiProviders(list.filter((p) => p.is_enabled));
        }
      })
      .catch(() => {
        // Optional in test/web environments
      });
    return () => {
      active = false;
    };
  }, []);

  const loadWorkspaces = useCallback(async () => {
    try {
      const list = await desktopApi.listMatrixWorkspaces();
      setWorkspaces(list);
      if (list.length > 0) {
        setActiveWorkspaceId((prev) => prev || list[0].id);
      }
    } catch (err) {
      console.warn("Failed to load matrix workspaces:", err);
    }
  }, []);

  const loadWorkspaceDetail = useCallback(async (id: string) => {
    setIsLoading(true);
    try {
      const res = await desktopApi.getMatrixWorkspaceDetail(id);
      setDetail(res);
      setSelectedPaper((prev) => {
        if (prev && res.rows.some((r) => r.paper_id === prev.paper_id)) {
          return res.rows.find((r) => r.paper_id === prev.paper_id) || res.rows[0] || null;
        }
        return res.rows[0] || null;
      });
    } catch (err: unknown) {
      setMatrixError(desktopApi.getErrorMessage(err, "Failed to load workspace detail."));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  useEffect(() => {
    if (activeWorkspaceId) {
      void loadWorkspaceDetail(activeWorkspaceId);
    }
  }, [activeWorkspaceId, loadWorkspaceDetail]);

  const notifyUser = useCallback(
    (message: string, type: "success" | "info" | "warning" | "error" = "info") => {
      if (type === "error") {
        setMatrixError(message);
      } else {
        setStatusAlert(message);
      }
      onNotify?.(message, type);
    },
    [onNotify]
  );

  const handleCreateMatrix = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newMatrixTitle.trim();
    if (!title) return;
    try {
      const ws = await desktopApi.createMatrixWorkspace(
        title,
        "Custom comparative literature matrix",
        null
      );
      setWorkspaces((prev) => [ws, ...prev]);
      setActiveWorkspaceId(ws.id);
      setSelectedCompareIds([]);
      setSelectedCell(null);
      setNewMatrixTitle("");
      setIsCreatingMatrix(false);
      notifyUser(`Created matrix workspace "${ws.title}".`, "success");
    } catch (err: unknown) {
      setMatrixError(desktopApi.getErrorMessage(err, "Failed to create matrix."));
    }
  };

  const handleAddPaper = async (paperId: string) => {
    if (!activeWorkspaceId) return;
    await desktopApi.addPaperToMatrix(activeWorkspaceId, paperId);
    await loadWorkspaceDetail(activeWorkspaceId);
    notifyUser("Added paper to comparison matrix.", "success");
  };

  const requestRemovePaper = (row: MatrixRow) => {
    if (!activeWorkspaceId) return;
    setPendingConfirm({
      kind: "remove_paper",
      paperId: row.paper_id,
      paperTitle: row.paper_title,
    });
  };

  const requestBulkRemovePapers = () => {
    if (!activeWorkspaceId || selectedCompareIds.length === 0) return;
    setPendingConfirm({
      kind: "bulk_remove_papers",
      paperIds: [...selectedCompareIds],
    });
  };

  const requestDeleteActiveWorkspace = () => {
    const activeWs =
      detail?.workspace || workspaces.find((w) => w.id === activeWorkspaceId);
    if (!activeWs) return;
    setPendingConfirm({
      kind: "delete_workspace",
      workspaceId: activeWs.id,
      workspaceTitle: activeWs.title,
      paperCount: detail?.total_papers ?? 0,
    });
  };

  const requestDeleteExtraction = (extraction: MatrixExtraction) => {
    const colLabel =
      detail?.columns.find((c) => c.key === extraction.field_key)?.label ||
      extraction.field_key;
    const pTitle =
      detail?.rows.find((r) => r.paper_id === extraction.paper_id)?.paper_title ||
      "Selected paper";
    setPendingConfirm({
      kind: "delete_extraction",
      extraction,
      paperTitle: pTitle,
      columnLabel: colLabel,
    });
  };

  const handleConfirmDelete = async () => {
    if (!pendingConfirm) return;
    const action = pendingConfirm;
    setIsDeleting(true);
    setMatrixError(null);
    try {
      if (action.kind === "remove_paper" && activeWorkspaceId) {
        await desktopApi.removePaperFromMatrix(activeWorkspaceId, action.paperId);
        setSelectedCompareIds((prev) => prev.filter((id) => id !== action.paperId));
        if (selectedPaper?.paper_id === action.paperId) {
          setSelectedPaper(null);
        }
        if (selectedCell?.row.paper_id === action.paperId) {
          setSelectedCell(null);
        }
        await loadWorkspaceDetail(activeWorkspaceId);
        notifyUser(`Removed "${action.paperTitle}" from this matrix.`, "info");
      } else if (action.kind === "bulk_remove_papers" && activeWorkspaceId) {
        for (const pid of action.paperIds) {
          await desktopApi.removePaperFromMatrix(activeWorkspaceId, pid);
        }
        const removedSet = new Set(action.paperIds);
        setSelectedCompareIds([]);
        if (selectedPaper && removedSet.has(selectedPaper.paper_id)) {
          setSelectedPaper(null);
        }
        if (selectedCell && removedSet.has(selectedCell.row.paper_id)) {
          setSelectedCell(null);
        }
        await loadWorkspaceDetail(activeWorkspaceId);
        notifyUser(
          `Removed ${action.paperIds.length} paper${action.paperIds.length === 1 ? "" : "s"} from matrix.`,
          "info"
        );
      } else if (action.kind === "delete_workspace") {
        await desktopApi.deleteMatrixWorkspace(action.workspaceId);
        const remaining = await desktopApi.listMatrixWorkspaces();
        setWorkspaces(remaining);
        setSelectedCompareIds([]);
        setSelectedCell(null);
        setSelectedPaper(null);
        if (remaining.length > 0) {
          setActiveWorkspaceId(remaining[0].id);
        } else {
          setActiveWorkspaceId("");
          setDetail(null);
          setActiveViewTab("matrix");
        }
        notifyUser(`Deleted matrix workspace "${action.workspaceTitle}".`, "info");
      } else if (action.kind === "delete_extraction" && activeWorkspaceId) {
        await desktopApi.deleteMatrixExtraction(action.extraction.id);
        if (selectedCell?.extraction?.id === action.extraction.id) {
          setSelectedCell((prev) => (prev ? { ...prev, extraction: null } : null));
        }
        await loadWorkspaceDetail(activeWorkspaceId);
        notifyUser(
          `Removed "${action.columnLabel}" claim from "${action.paperTitle}".`,
          "info"
        );
      }
      setPendingConfirm(null);
    } catch (err: unknown) {
      const msg = desktopApi.getErrorMessage(err, "Delete action failed.");
      notifyUser(msg, "error");
    } finally {
      setIsDeleting(false);
    }
  };

  const handleReExtract = async (paperId: string) => {
    if (!activeWorkspaceId) return;
    setIsLoading(true);
    setMatrixError(null);
    try {
      await desktopApi.extractMatrixFields(activeWorkspaceId, paperId);
      await loadWorkspaceDetail(activeWorkspaceId);
    } finally {
      setIsLoading(false);
    }
  };

  const handleAiExtractPaper = async (paperId: string, overwriteVerified = false) => {
    if (!activeWorkspaceId) return;
    setExtractingPaperId(paperId);
    setMatrixError(null);
    try {
      await desktopApi.aiExtractMatrixFields(
        activeWorkspaceId,
        paperId,
        overwriteVerified,
        selectedProviderId || null,
        null
      );
      await loadWorkspaceDetail(activeWorkspaceId);
    } catch (err: unknown) {
      setMatrixError(
        desktopApi.getErrorMessage(err, "Failed to run AI field extraction.")
      );
      throw err;
    } finally {
      setExtractingPaperId(null);
    }
  };

  const handleAiExtractBatch = async (targetPaperIds?: string[]) => {
    if (!activeWorkspaceId || !detail) return;
    const ids =
      targetPaperIds && targetPaperIds.length > 0
        ? targetPaperIds
        : selectedCompareIds.length > 0
          ? selectedCompareIds
          : detail.rows.map((r) => r.paper_id);
    if (ids.length === 0) return;

    setIsAiExtracting(true);
    setMatrixError(null);
    try {
      for (const pid of ids) {
        setExtractingPaperId(pid);
        await desktopApi.aiExtractMatrixFields(
          activeWorkspaceId,
          pid,
          false,
          selectedProviderId || null,
          null
        );
      }
      await loadWorkspaceDetail(activeWorkspaceId);
    } catch (err: unknown) {
      setMatrixError(
        desktopApi.getErrorMessage(err, "AI batch extraction stopped due to an error.")
      );
    } finally {
      setExtractingPaperId(null);
      setIsAiExtracting(false);
    }
  };

  const handleSaveExtraction = async (updated: MatrixExtraction) => {
    const saved = await desktopApi.upsertMatrixExtraction({
      ...updated,
      workspace_id: updated.workspace_id || activeWorkspaceId || "default_matrix",
    });
    if (detail) {
      setDetail((prev) => {
        if (!prev) return prev;
        const newRows = prev.rows.map((r) => {
          if (r.paper_id === saved.paper_id) {
            return {
              ...r,
              extractions: {
                ...r.extractions,
                [saved.field_key]: saved,
              },
            };
          }
          return r;
        });
        return { ...prev, rows: newRows };
      });
      setSelectedCell((prev) => (prev ? { ...prev, extraction: saved } : null));
    }
  };

  const handleSaveColumns = async (updatedCols: MatrixColumnConfig[]) => {
    if (!activeWorkspaceId) return;
    const jsonStr = JSON.stringify(updatedCols);
    await desktopApi.updateMatrixColumns(activeWorkspaceId, jsonStr);
    await loadWorkspaceDetail(activeWorkspaceId);
  };

  const downloadTextFile = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = async () => {
    if (!activeWorkspaceId) return;
    try {
      const csvStr = await desktopApi.exportMatrixCsv(activeWorkspaceId);
      downloadTextFile(
        `literature_review_matrix_${activeWorkspaceId}.csv`,
        csvStr,
        "text/csv;charset=utf-8;"
      );
    } catch (err) {
      setMatrixError(desktopApi.getErrorMessage(err, "Export CSV failed."));
    }
  };

  const handleExportBibtex = () => {
    if (!detail || detail.rows.length === 0) return;
    const targetRows =
      selectedCompareIds.length > 0
        ? detail.rows.filter((r) => selectedCompareIds.includes(r.paper_id))
        : detail.rows;
    downloadTextFile(
      `matrix_references_${activeWorkspaceId}.bib`,
      buildMatrixBibtex(targetRows),
      "application/x-bibtex;charset=utf-8;"
    );
  };

  const handleCellClick = (
    row: MatrixRow,
    col: MatrixColumnConfig,
    ext: MatrixExtraction | null
  ) => {
    setSelectedCell({ row, col, extraction: ext });
    setSelectedPaper(row);
    setPanelTab("evidence_details");
    setIsPanelOpen(true);
  };

  const handleToggleAiAssistant = () => {
    if (isPanelOpen && panelTab === "ai_assistant") {
      setIsPanelOpen(false);
    } else {
      setPanelTab("ai_assistant");
      setIsPanelOpen(true);
    }
  };

  const handleAskAiAboutClaim = (_claimText: string, _paperTitle: string) => {
    setPanelTab("ai_assistant");
    setIsPanelOpen(true);
  };

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) =>
        prev === "ascending" ? "descending" : "ascending"
      );
    } else {
      setSortField(field);
      setSortDirection("ascending");
    }
  };

  const toggleCompareSelection = (paperId: string) => {
    setSelectedCompareIds((prev) =>
      prev.includes(paperId)
        ? prev.filter((id) => id !== paperId)
        : [...prev, paperId]
    );
  };

  const existingPaperIds = new Set(detail?.rows.map((r) => r.paper_id) || []);

  const filteredAndSortedRows = useMemo(() => {
    const raw = detail?.rows || [];
    const filtered = raw.filter((row) => {
      if (!searchFilter.trim()) return true;
      const q = searchFilter.toLowerCase();
      const inMeta =
        row.paper_title.toLowerCase().includes(q) ||
        row.authors.some((a) => a.toLowerCase().includes(q)) ||
        (row.venue && row.venue.toLowerCase().includes(q));
      const inExtractions = Object.values(row.extractions).some((ext) =>
        ext.extracted_value.toLowerCase().includes(q)
      );
      return inMeta || inExtractions;
    });

    if (sortField === "added") {
      return sortDirection === "descending" ? [...filtered].reverse() : filtered;
    }

    const factor = sortDirection === "ascending" ? 1 : -1;
    const collator = new Intl.Collator(undefined, {
      numeric: true,
      sensitivity: "base",
    });

    return [...filtered].sort((a, b) => {
      if (sortField === "title") {
        return factor * collator.compare(a.paper_title, b.paper_title);
      }
      if (sortField === "year") {
        return factor * ((a.year || 0) - (b.year || 0));
      }
      const ac = Object.keys(a.extractions).length;
      const bc = Object.keys(b.extractions).length;
      return factor * (ac - bc);
    });
  }, [detail?.rows, searchFilter, sortField, sortDirection]);

  const visibleColumns = useMemo(() => {
    if (!detail) return [];
    const allCols = detail.columns;
    const rows = detail.rows;
    if (!hideEmptyCols || rows.length === 0) return allCols;
    return allCols.filter((col) =>
      rows.some((r) => !!r.extractions[col.key]?.extracted_value?.trim())
    );
  }, [detail, hideEmptyCols]);

  const effectiveCompareIds = useMemo(() => {
    if (selectedCompareIds.length > 0) return selectedCompareIds;
    return filteredAndSortedRows.map((r) => r.paper_id);
  }, [selectedCompareIds, filteredAndSortedRows]);

  const confirmDialogConfig = useMemo(() => {
    if (!pendingConfirm) {
      return {
        isOpen: false,
        title: "",
        description: "",
        impactDetail: undefined as string | undefined,
        confirmLabel: "Delete",
      };
    }
    switch (pendingConfirm.kind) {
      case "remove_paper":
        return {
          isOpen: true,
          title: "Remove Paper from Matrix?",
          description: `Remove "${pendingConfirm.paperTitle}" from this comparison matrix?`,
          impactDetail:
            "All extracted claims for this paper inside the active matrix will be cleared. Your Library paper and PDF remain untouched.",
          confirmLabel: "Remove Paper",
        };
      case "bulk_remove_papers": {
        const count = pendingConfirm.paperIds.length;
        return {
          isOpen: true,
          title: `Remove ${count} Selected Paper${count === 1 ? "" : "s"}?`,
          description: `Remove ${count} selected paper${count === 1 ? "" : "s"} from this comparison matrix?`,
          impactDetail:
            "Extracted claims for the selected papers inside this workspace will be permanently deleted. Your Library files remain intact.",
          confirmLabel: `Remove ${count} Paper${count === 1 ? "" : "s"}`,
        };
      }
      case "delete_workspace":
        return {
          isOpen: true,
          title: "Delete Matrix Workspace?",
          description: `Permanently delete "${pendingConfirm.workspaceTitle}"?`,
          impactDetail: `This removes the workspace configuration, ${pendingConfirm.paperCount} matrix paper links, all extracted claims, technical benchmark reports, and saved proposals. Library papers remain safe.`,
          confirmLabel: "Delete Matrix",
        };
      case "delete_extraction":
        return {
          isOpen: true,
          title: "Delete Extracted Claim?",
          description: `Delete the "${pendingConfirm.columnLabel}" claim from "${pendingConfirm.paperTitle}"?`,
          impactDetail:
            "You can regenerate or manually re-enter this cell claim anytime.",
          confirmLabel: "Delete Claim",
        };
    }
  }, [pendingConfirm]);

  const cellPadding = density === "compact" ? "p-2.5" : "p-3.5";

  return (
    <div className="flex flex-col h-full bg-slate-50 dark:bg-slate-950 overflow-hidden">
      {/* Top Header & Workspace Bar */}
      <header className="px-5 py-3.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-primary shrink-0">
              <TableProperties className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-semibold text-slate-900 dark:text-white tracking-tight">
                  Literature Review Matrix
                </h1>
                <span className="text-xs px-2 py-0.5 rounded-md font-medium bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Local-First Verification</span>
                </span>
                <AITypingIndicator
                  visible={isLoading || isAiExtracting}
                  activityState="retrieving_context"
                  context="matrix_copilot"
                  statusMessage={
                    isAiExtracting ? "Running AI extraction..." : "Updating matrix..."
                  }
                  variant="inline"
                />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Compare papers side-by-side with page-linked evidence
              </p>
            </div>
          </div>

          {/* Primary Action Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            {aiProviders.length > 0 && (
              <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70">
                <Cpu className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <label htmlFor="matrix-ai-provider-select" className="sr-only">
                  Comparison AI Engine
                </label>
                <select
                  id="matrix-ai-provider-select"
                  value={selectedProviderId}
                  onChange={(e) => setSelectedProviderId(e.target.value)}
                  className="bg-transparent text-xs text-slate-700 dark:text-slate-200 focus:outline-none max-w-[165px]"
                >
                  <option value="">Default Routing AI</option>
                  {aiProviders.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.display_name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <Button
              variant="secondary"
              size="sm"
              onClick={() => handleAiExtractBatch()}
              disabled={isAiExtracting || (detail?.rows.length || 0) === 0}
              className="flex items-center gap-1.5 text-xs"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isAiExtracting ? "animate-spin" : ""}`}
              />
              <span>
                {isAiExtracting
                  ? "Extracting..."
                  : selectedCompareIds.length > 0
                    ? `AI Extract (${selectedCompareIds.length})`
                    : "AI Extract All"}
              </span>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => setIsColumnModalOpen(true)}
              className="flex items-center gap-1.5 text-xs"
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>Columns</span>
            </Button>

            <Button
              variant={
                isPanelOpen && panelTab === "ai_assistant" ? "primary" : "secondary"
              }
              size="sm"
              data-testid="toolbar-ai-assistant"
              onClick={handleToggleAiAssistant}
              className={`flex items-center gap-1.5 text-xs transition-colors ${
                isPanelOpen && panelTab === "ai_assistant"
                  ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs"
                  : ""
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>AI Assistant</span>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={handleExportCsv}
              className="flex items-center gap-1.5 text-xs"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export</span>
            </Button>

            {(detail?.rows.length || 0) > 0 && (
              <Button
                variant="secondary"
                size="sm"
                onClick={handleExportBibtex}
                title="Export matrix papers as BibTeX"
                className="text-xs"
              >
                BibTeX
              </Button>
            )}

            <Button
              variant="primary"
              size="sm"
              onClick={() => setIsAddPapersOpen(true)}
              className="flex items-center gap-1.5 shadow-xs text-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add papers</span>
            </Button>
          </div>
        </div>

        {/* Workspace Picker + 3-Mode Tab Navigation & Matrix Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100 dark:border-slate-800/80">
          {/* WAI-ARIA Tabs (Underline Shape Indicator + Color) */}
          <div
            role="tablist"
            aria-label="Paper Comparison Workspace Modes"
            className="flex items-center gap-1 overflow-x-auto scrollbar-none"
          >
            <button
              type="button"
              role="tab"
              id="matrix-tab-matrix"
              aria-selected={activeViewTab === "matrix"}
              onClick={() => setActiveViewTab("matrix")}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeViewTab === "matrix"
                  ? "border-primary text-slate-900 dark:text-white font-semibold"
                  : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              <TableProperties className="w-3.5 h-3.5" />
              <span>Comparison Matrix</span>
            </button>

            <button
              type="button"
              role="tab"
              id="matrix-tab-technical"
              aria-selected={activeViewTab === "technical"}
              onClick={() => setActiveViewTab("technical")}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeViewTab === "technical"
                  ? "border-primary text-slate-900 dark:text-white font-semibold"
                  : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              <GitCompare className="w-3.5 h-3.5" />
              <span>Technical Benchmark</span>
            </button>

            <button
              type="button"
              role="tab"
              id="matrix-tab-proposals"
              aria-selected={activeViewTab === "proposals"}
              onClick={() => setActiveViewTab("proposals")}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                activeViewTab === "proposals"
                  ? "border-primary text-slate-900 dark:text-white font-semibold"
                  : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              <Lightbulb className="w-3.5 h-3.5" />
              <span>Ideas &amp; Proposal Studio</span>
            </button>
          </div>

          {/* Stats, Workspace Selector & Search */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400 tabular-nums">
              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-medium">
                {detail?.total_papers || 0} papers
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-medium">
                {detail?.total_extractions || 0} dimensions
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-medium">
                {visibleColumns.length} columns
              </span>
            </div>

            {workspaces.length > 0 ? (
              <div className="inline-flex items-center gap-1">
                <label htmlFor="matrix-workspace-select" className="sr-only">
                  Active matrix workspace
                </label>
                <select
                  id="matrix-workspace-select"
                  value={activeWorkspaceId}
                  onChange={(e) => {
                    setActiveWorkspaceId(e.target.value);
                    setSelectedCompareIds([]);
                    setSelectedCell(null);
                    setStatusAlert(null);
                  }}
                  className="text-xs px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 max-w-[190px]"
                >
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>
                      {ws.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setIsCreatingMatrix((prev) => !prev)}
                  title="Create a new comparison matrix workspace"
                  aria-label="New matrix workspace"
                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!activeWorkspaceId || isLoading}
                  onClick={requestDeleteActiveWorkspace}
                  title="Delete active comparison matrix"
                  aria-label="Delete active matrix workspace"
                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setIsCreatingMatrix(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Matrix</span>
              </button>
            )}

            {activeViewTab === "matrix" && (
              <>
                <div
                  role="group"
                  aria-label="Table density"
                  className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={density === "compact"}
                    onClick={() => setDensity("compact")}
                    className={`px-2 py-0.5 rounded text-xs cursor-pointer ${
                      density === "compact"
                        ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-medium shadow-2xs"
                        : "text-slate-500"
                    }`}
                  >
                    Compact
                  </button>
                  <button
                    type="button"
                    aria-pressed={density === "comfortable"}
                    onClick={() => setDensity("comfortable")}
                    className={`px-2 py-0.5 rounded text-xs cursor-pointer ${
                      density === "comfortable"
                        ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-medium shadow-2xs"
                        : "text-slate-500"
                    }`}
                  >
                    Comfortable
                  </button>
                </div>

                <button
                  type="button"
                  aria-pressed={hideEmptyCols}
                  onClick={() => setHideEmptyCols((prev) => !prev)}
                  className={`px-2.5 py-1 rounded-md border text-xs font-medium cursor-pointer ${
                    hideEmptyCols
                      ? "border-primary bg-indigo-50/70 dark:bg-indigo-950/40 text-primary"
                      : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  }`}
                >
                  {hideEmptyCols ? "Populated Columns" : "All Columns"}
                </button>
              </>
            )}

            <div className="relative w-60 sm:w-64">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
              <label htmlFor="matrix-search-input" className="sr-only">
                Filter claims, methods, or papers
              </label>
              <input
                id="matrix-search-input"
                type="text"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="Search claims, methods, metrics..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary/25"
              />
              {searchFilter && (
                <button
                  type="button"
                  aria-label="Clear search filter"
                  onClick={() => setSearchFilter("")}
                  className="absolute right-2 top-1.5 text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
                >
                  ×
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Inline New Workspace Bar */}
        {isCreatingMatrix && (
          <form
            onSubmit={handleCreateMatrix}
            className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800"
          >
            <input
              type="text"
              value={newMatrixTitle}
              onChange={(e) => setNewMatrixTitle(e.target.value)}
              placeholder="New matrix name (e.g. Cardiac Contrastive Segmentation Survey)..."
              className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
            />
            <Button type="submit" variant="primary" size="sm" className="text-xs">
              Create Matrix
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setIsCreatingMatrix(false)}
              className="text-xs"
            >
              Cancel
            </Button>
          </form>
        )}

        {statusAlert && (
          <div
            role="status"
            aria-live="polite"
            className="p-2.5 px-3.5 rounded-lg bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>{statusAlert}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusAlert(null)}
              className="text-xs underline hover:no-underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {matrixError && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-red-50/80 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-300 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{matrixError}</span>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("ai-hub:select-tab", { detail: "privacy" })
                  )
                }
                className="text-xs font-medium underline hover:no-underline cursor-pointer"
              >
                Open AI Privacy Settings
              </button>
              <button
                type="button"
                onClick={() => setMatrixError(null)}
                className="text-xs text-slate-500 hover:text-slate-700 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Main Workspace: Primary View + Resizable Right Panel */}
      <div className="flex-1 flex flex-row overflow-hidden relative min-h-0">
        {activeViewTab === "technical" ? (
          <TechnicalComparisonTab
            workspaceId={activeWorkspaceId}
            rows={filteredAndSortedRows}
            columns={detail?.columns || []}
            selectedPaperIds={effectiveCompareIds}
            providerOverride={selectedProviderId || null}
            onOpenProposalForGap={(angle) => {
              setProposalFocusAngle(angle);
              setActiveViewTab("proposals");
            }}
            onNavigateToPdf={onNavigateToDiscoverPdf}
            onAiExtractMissing={handleAiExtractBatch}
          />
        ) : activeViewTab === "proposals" ? (
          <ResearchProposalTab
            workspaceId={activeWorkspaceId}
            rows={filteredAndSortedRows}
            selectedPaperIds={effectiveCompareIds}
            initialFocusAngle={proposalFocusAngle}
            providerOverride={selectedProviderId || null}
            onSendProposalToOrchestra={onSendProposalToOrchestra}
            onNotify={notifyUser}
          />
        ) : (
          /* TAB 1: Fixed-Width Responsive Comparison Matrix */
          <div
            role="tabpanel"
            id="matrix-panel-matrix"
            aria-labelledby="matrix-tab-matrix"
            className="flex-1 min-w-0 overflow-auto p-4 sm:p-5 flex flex-col gap-3"
          >
            {workspaces.length === 0 && !isLoading ? (
              <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-center p-8 border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-xl bg-white/70 dark:bg-slate-900/40">
                <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-primary mb-3">
                  <TableProperties className="w-8 h-8" />
                </div>
                <h2 className="text-base font-semibold text-slate-800 dark:text-slate-200 mb-1">
                  No Comparison Matrices Available
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mb-5 leading-relaxed">
                  Create a new literature review matrix workspace to compare papers,
                  synthesize technical benchmarks, and draft research proposals.
                </p>
                <Button
                  variant="primary"
                  onClick={() => setIsCreatingMatrix(true)}
                  className="flex items-center gap-2 text-xs"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create Matrix Workspace</span>
                </Button>
              </div>
            ) : filteredAndSortedRows.length === 0 ? (
              <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-center p-8 border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-xl bg-white/70 dark:bg-slate-900/40">
                <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-primary mb-3">
                  <TableProperties className="w-8 h-8" />
                </div>
                <h2 className="text-base font-semibold text-slate-800 dark:text-slate-200 mb-1">
                  Your Review Matrix is Empty
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mb-5 leading-relaxed">
                  Add papers from your Research Library. Use AI extraction or heuristics
                  to compare research questions, architectures, datasets, and findings
                  side-by-side.
                </p>
                <Button
                  variant="primary"
                  onClick={() => setIsAddPapersOpen(true)}
                  className="flex items-center gap-2 text-xs"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Your First Paper</span>
                </Button>
              </div>
            ) : (
              <>
                {selectedCompareIds.length > 0 && (
                  <div
                    role="region"
                    aria-label="Bulk selection actions"
                    className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xs flex flex-wrap items-center justify-between gap-2 text-xs shrink-0"
                  >
                    <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium tabular-nums">
                      <span>
                        {selectedCompareIds.length} paper
                        {selectedCompareIds.length === 1 ? "" : "s"} selected
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={isAiExtracting}
                        onClick={() => void handleAiExtractBatch(selectedCompareIds)}
                        className="inline-flex items-center gap-1.5 text-xs"
                      >
                        <Cpu className="w-3.5 h-3.5" />
                        <span>AI Extract Selected</span>
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={requestBulkRemovePapers}
                        className="inline-flex items-center gap-1.5 text-xs"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove Selected ({selectedCompareIds.length})</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setSelectedCompareIds([])}
                        className="text-xs"
                      >
                        Clear
                      </Button>
                    </div>
                  </div>
                )}

                <div
                  role="region"
                  aria-labelledby="matrix-table-caption"
                  tabIndex={0}
                  className="border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs bg-white dark:bg-slate-900 overflow-auto flex-1 min-h-0 focus:outline-none focus:ring-2 focus:ring-primary/30"
                >
                <table className="w-full table-fixed border-collapse text-left text-xs">
                  <caption id="matrix-table-caption" className="sr-only">
                    Literature Review Comparison Matrix showing extracted dimensions per paper
                  </caption>
                  <colgroup>
                    <col style={{ width: "40px" }} />
                    <col style={{ width: "260px" }} />
                    {visibleColumns.map((col) => (
                      <col
                        key={col.key}
                        style={{
                          width: `${Math.min(Math.max(col.width || 215, 175), 245)}px`,
                        }}
                      />
                    ))}
                    <col style={{ width: "100px" }} />
                  </colgroup>

                  {/* Sticky Table Header */}
                  <thead className="sticky top-0 z-30">
                    <tr className="bg-slate-100 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold select-none">
                      <th scope="col" className="sticky left-0 z-40 bg-slate-100 dark:bg-slate-800 p-2.5 text-center">
                        <input
                          type="checkbox"
                          aria-label="Select all visible papers for comparison and proposals"
                          checked={
                            filteredAndSortedRows.length > 0 &&
                            filteredAndSortedRows.every((r) =>
                              selectedCompareIds.includes(r.paper_id)
                            )
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedCompareIds(
                                filteredAndSortedRows.map((r) => r.paper_id)
                              );
                            } else {
                              setSelectedCompareIds([]);
                            }
                          }}
                          className="rounded border-slate-300 cursor-pointer"
                        />
                      </th>

                      {/* Sticky Sortable Paper & Authors Header */}
                      <th
                        scope="col"
                        aria-sort={sortField === "title" ? sortDirection : undefined}
                        className="sticky left-[40px] z-40 bg-slate-100 dark:bg-slate-800 p-0 shadow-[1px_0_0_0_rgba(0,0,0,0.08)] dark:shadow-[1px_0_0_0_rgba(255,255,255,0.08)]"
                      >
                        <div className="flex items-center justify-between gap-1 px-3 py-2.5">
                          <button
                            type="button"
                            aria-description="Sortable"
                            onClick={() => toggleSort("title")}
                            className="inline-flex items-center gap-1.5 font-semibold text-left hover:text-primary cursor-pointer"
                          >
                            <span>Paper &amp; Authors</span>
                            <ArrowUpDown
                              aria-hidden="true"
                              className="w-3 h-3 opacity-60 shrink-0"
                            />
                          </button>
                          <button
                            type="button"
                            aria-description="Sortable"
                            onClick={() => toggleSort("year")}
                            className="text-xs font-mono text-slate-500 hover:text-primary px-1 rounded cursor-pointer"
                            title="Sort by publication year"
                          >
                            {sortField === "year"
                              ? sortDirection === "ascending"
                                ? "Yr ↑"
                                : "Yr ↓"
                              : "Yr"}
                          </button>
                        </div>
                      </th>

                      {/* Dynamic Dimension Headers */}
                      {visibleColumns.map((col) => (
                        <th
                          key={col.key}
                          scope="col"
                          className="p-3 border-l border-slate-200/70 dark:border-slate-700"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate">{col.label}</span>
                            {col.required && (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-primary shrink-0"
                                title="Core Dimension"
                              />
                            )}
                          </div>
                        </th>
                      ))}

                      <th
                        scope="col"
                        aria-sort={
                          sortField === "completeness" ? sortDirection : undefined
                        }
                        className="p-0 text-center border-l border-slate-200/70 dark:border-slate-700"
                      >
                        <button
                          type="button"
                          aria-description="Sortable"
                          onClick={() => toggleSort("completeness")}
                          className="w-full py-2.5 px-2 inline-flex items-center justify-center gap-1 font-semibold hover:text-primary cursor-pointer"
                        >
                          <span>Actions</span>
                          <ArrowUpDown aria-hidden="true" className="w-3 h-3 opacity-50" />
                        </button>
                      </th>
                    </tr>
                  </thead>

                  {/* Table Body */}
                  <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                    {filteredAndSortedRows.map((row) => {
                      const isRowSelected = selectedPaper?.paper_id === row.paper_id;
                      const isChecked = selectedCompareIds.includes(row.paper_id);
                      const isExtractingThis = extractingPaperId === row.paper_id;
                      const filledCount = visibleColumns.filter(
                        (c) => !!row.extractions[c.key]?.extracted_value?.trim()
                      ).length;
                      const pct =
                        visibleColumns.length > 0
                          ? Math.round((filledCount / visibleColumns.length) * 100)
                          : 0;

                      return (
                        <tr
                          key={row.paper_id}
                          className={`transition-colors group ${
                            isRowSelected
                              ? "bg-indigo-50/35 dark:bg-indigo-950/20"
                              : "hover:bg-slate-50/80 dark:hover:bg-slate-800/30"
                          }`}
                        >
                          <td className="sticky left-0 z-10 bg-white dark:bg-slate-900 group-hover:bg-slate-50 dark:group-hover:bg-slate-800/60 p-2.5 align-top text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              aria-label={`Select ${row.paper_title} for technical comparison`}
                              onChange={() => toggleCompareSelection(row.paper_id)}
                              className="mt-1 rounded border-slate-300 cursor-pointer"
                            />
                          </td>

                          {/* Sticky Paper Row Header */}
                          <th
                            scope="row"
                            onClick={() => setSelectedPaper(row)}
                            className={`sticky left-[40px] z-10 ${cellPadding} align-top font-normal text-left shadow-[1px_0_0_0_rgba(0,0,0,0.06)] dark:shadow-[1px_0_0_0_rgba(255,255,255,0.06)] cursor-pointer ${
                              isRowSelected
                                ? "bg-indigo-50/70 dark:bg-slate-800"
                                : "bg-white dark:bg-slate-900 group-hover:bg-slate-50 dark:group-hover:bg-slate-800/60"
                            }`}
                          >
                            <div className="space-y-1.5">
                              <h3 className="text-[13px] font-semibold text-slate-900 dark:text-white line-clamp-2 leading-snug break-words">
                                {row.paper_title}
                              </h3>
                              {row.authors.length > 0 && (
                                <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                                  {row.authors.join(", ")}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5 tabular-nums">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {row.year && (
                                    <span className="px-1.5 py-0.5 rounded text-xs bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono">
                                      {row.year}
                                    </span>
                                  )}
                                  {row.venue && (
                                    <span className="px-1.5 py-0.5 rounded text-xs bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 truncate max-w-[115px]">
                                      {row.venue}
                                    </span>
                                  )}
                                  <span className="text-xs font-mono text-slate-500">
                                    {pct}%
                                  </span>
                                </div>

                                <div
                                  className="inline-flex items-center gap-1"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    disabled={isExtractingThis}
                                    onClick={() => void handleAiExtractPaper(row.paper_id)}
                                    title="Extract dimensions with AI"
                                    aria-label={`Quick AI extract for ${row.paper_title}`}
                                    className="p-1 rounded text-slate-400 hover:text-primary hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    <Cpu
                                      className={`w-3.5 h-3.5 ${isExtractingThis ? "animate-spin" : ""}`}
                                    />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => requestRemovePaper(row)}
                                    title="Remove paper from matrix"
                                    aria-label={`Delete ${row.paper_title} from Matrix`}
                                    className="p-1 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </th>

                          {/* Bounded Wrapping Dimension Cells */}
                          {visibleColumns.map((col) => {
                            const ext = row.extractions[col.key] || null;
                            const hasValue = !!ext && ext.extracted_value.trim().length > 0;
                            const isCellActive =
                              selectedCell?.row.paper_id === row.paper_id &&
                              selectedCell?.col.key === col.key;

                            return (
                              <td
                                key={col.key}
                                onClick={() => handleCellClick(row, col, ext)}
                                className={`${cellPadding} align-top border-l border-slate-100 dark:border-slate-800/70 cursor-pointer transition-colors break-words whitespace-normal ${
                                  isCellActive
                                    ? "bg-indigo-50/70 dark:bg-indigo-950/40 ring-2 ring-primary ring-inset"
                                    : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                                }`}
                              >
                                {hasValue ? (
                                  <div className="space-y-2">
                                    <p
                                      className={`text-xs text-slate-800 dark:text-slate-200 leading-relaxed break-words ${
                                        density === "compact" ? "line-clamp-3" : "line-clamp-5"
                                      }`}
                                    >
                                      {ext.extracted_value}
                                    </p>
                                    <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                                      {ext.page_number && (
                                        <span className="px-1.5 py-0.5 rounded font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                                          p. {ext.page_number}
                                        </span>
                                      )}
                                      {ext.status === "user_verified" ? (
                                        <span className="px-1.5 py-0.5 rounded font-medium bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1">
                                          <CheckCircle2 className="w-3 h-3" />
                                          <span>Verified</span>
                                        </span>
                                      ) : ext.status === "flagged" ? (
                                        <span className="px-1.5 py-0.5 rounded font-medium bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 inline-flex items-center gap-1">
                                          <AlertTriangle className="w-3 h-3" />
                                          <span>Flagged</span>
                                        </span>
                                      ) : (
                                        <span className="px-1.5 py-0.5 rounded font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono">
                                          {Math.round(ext.confidence * 100)}%
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                ) : (
                                  <div className="min-h-[44px] flex items-center text-slate-400 dark:text-slate-600 hover:text-slate-600 text-xs">
                                    Click to add claim...
                                  </div>
                                )}
                              </td>
                            );
                          })}

                          {/* Row Actions */}
                          <td className="p-2.5 text-center align-top border-l border-slate-100 dark:border-slate-800/70">
                            <div className="flex flex-wrap items-center justify-center gap-1">
                              <button
                                type="button"
                                disabled={isExtractingThis}
                                onClick={() => void handleAiExtractPaper(row.paper_id)}
                                title="Extract dimensions with AI"
                                aria-label={`AI extract dimensions for ${row.paper_title}`}
                                className="p-1.5 rounded text-slate-500 hover:text-primary hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <Cpu
                                  className={`w-3.5 h-3.5 ${isExtractingThis ? "animate-spin" : ""}`}
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleReExtract(row.paper_id)}
                                title="Re-run Fast Pattern Extraction"
                                aria-label={`Re-run pattern extraction for ${row.paper_title}`}
                                className="p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                              >
                                <RefreshCw className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => requestRemovePaper(row)}
                                title="Remove from Matrix"
                                aria-label={`Remove ${row.paper_title} from Matrix`}
                                className="p-1.5 rounded text-slate-400 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>
        )}

        {/* Resizable Side Panel (AI Assistant + Evidence Details) */}
        {isPanelOpen && (
          <div
            style={{ width: `${panelWidth}px` }}
            className="shrink-0 flex flex-row border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl z-20 overflow-hidden"
          >
            {/* Drag-to-Resize Handle */}
            <div
              onMouseDown={startResizing}
              className="w-1.5 hover:w-2 bg-slate-100 hover:bg-primary dark:bg-slate-800 dark:hover:bg-primary cursor-col-resize transition-colors shrink-0 flex items-center justify-center group"
              title="Drag to resize panel"
            >
              <div className="w-0.5 h-8 bg-slate-300 dark:bg-slate-600 group-hover:bg-white rounded-full" />
            </div>

            {/* Panel Inner Container */}
            <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    data-testid="tab-ai-assistant"
                    onClick={() => setPanelTab("ai_assistant")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                      panelTab === "ai_assistant"
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs border border-slate-200 dark:border-slate-700"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-500" />
                    <span>AI Assistant</span>
                  </button>

                  <button
                    type="button"
                    data-testid="tab-evidence-details"
                    onClick={() => setPanelTab("evidence_details")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                      panelTab === "evidence_details"
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs border border-slate-200 dark:border-slate-700"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5 text-primary" />
                    <span>Evidence Details</span>
                    {selectedCell && <span className="w-2 h-2 rounded-full bg-primary" />}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setIsPanelOpen(false)}
                  aria-label="Close side panel"
                  className="p-1 rounded-md text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                  title="Close side panel"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-hidden">
                {panelTab === "ai_assistant" ? (
                  <MatrixAiAssistantPanel
                    workspaceId={activeWorkspaceId}
                    rows={detail?.rows || []}
                    columns={detail?.columns || []}
                    selectedPaper={selectedPaper}
                    selectedCell={selectedCell}
                    hasFilterActive={!!searchFilter.trim()}
                    filteredRowCount={filteredAndSortedRows.length}
                    providerOverride={selectedProviderId || null}
                    onSendToProposal={(angle) => {
                      setProposalFocusAngle(angle);
                      setActiveViewTab("proposals");
                    }}
                    onNavigateToPdf={onNavigateToDiscoverPdf}
                    onClose={() => setIsPanelOpen(false)}
                  />
                ) : (
                  <EvidenceDetailsPanel
                    row={selectedCell?.row || selectedPaper || null}
                    column={selectedCell?.col || detail?.columns[0] || null}
                    extraction={selectedCell?.extraction || null}
                    onSaveExtraction={handleSaveExtraction}
                    onDeleteExtraction={requestDeleteExtraction}
                    onAiExtractRow={handleAiExtractPaper}
                    onNavigateToPdf={onNavigateToDiscoverPdf}
                    onAskAiAboutClaim={handleAskAiAboutClaim}
                    onClose={() => setIsPanelOpen(false)}
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Columns Customization Dialog */}
      <ColumnConfigModal
        isOpen={isColumnModalOpen}
        onClose={() => setIsColumnModalOpen(false)}
        columns={detail?.columns || []}
        onSaveColumns={handleSaveColumns}
      />

      {/* Add Papers from Library Dialog */}
      <AddPapersModal
        isOpen={isAddPapersOpen}
        onClose={() => setIsAddPapersOpen(false)}
        existingPaperIds={existingPaperIds}
        onAddPaper={handleAddPaper}
      />

      {/* Destructive Delete Confirmation Alert Dialog */}
      <MatrixConfirmDialog
        isOpen={confirmDialogConfig.isOpen}
        title={confirmDialogConfig.title}
        description={confirmDialogConfig.description}
        impactDetail={confirmDialogConfig.impactDetail}
        confirmLabel={confirmDialogConfig.confirmLabel}
        isConfirming={isDeleting}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
};
