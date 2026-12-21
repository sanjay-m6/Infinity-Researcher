import React, { useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  Edit2,
  Folder,
  FolderOpen,
  FolderPlus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "../../context/AppContext";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { SourceBadge } from "../../components/ui/SourceBadge";
import { IconButton } from "../../components/icons/IconButton";
import { Tooltip } from "../../components/ui/Tooltip";
import { useReducedMotionPreference } from "../../hooks/use-reduced-motion-preference";
import { motionEase } from "../../lib/animations/tokens";

interface SwatchOption {
  hex: string;
  label: string;
}

const COLLECTION_SWATCHES: SwatchOption[] = [
  { hex: "#6366f1", label: "Indigo" },
  { hex: "#0284c7", label: "Sky" },
  { hex: "#059669", label: "Emerald" },
  { hex: "#d97706", label: "Amber" },
  { hex: "#dc2626", label: "Crimson" },
  { hex: "#9333ea", label: "Violet" },
  { hex: "#db2777", label: "Rose" },
];

interface CollectionTemplate {
  id: string;
  label: string;
  name: string;
  description: string;
  colorHex: string;
  dotVar: string;
}

const COLLECTION_TEMPLATES: CollectionTemplate[] = [
  {
    id: "lit-review",
    label: "Literature review",
    name: "Literature Review",
    description: "Core survey papers, foundational citations, and open gaps.",
    colorHex: "#0284c7",
    dotVar: "var(--info)",
  },
  {
    id: "methods",
    label: "Core methods",
    name: "Core Methods",
    description: "Key protocols, baselines, datasets, and evaluation metrics.",
    colorHex: "#059669",
    dotVar: "var(--success)",
  },
  {
    id: "grant",
    label: "Grant proposal",
    name: "Grant Proposal",
    description: "Supporting evidence and prior work for funding applications.",
    colorHex: "#d97706",
    dotVar: "var(--warning)",
  },
  {
    id: "reading",
    label: "Reading queue",
    name: "Reading Queue",
    description: "Shortlisted papers queued for deep reading and annotation.",
    colorHex: "#6366f1",
    dotVar: "var(--primary)",
  },
];

type SortOption = "updated" | "name" | "papers";

function formatShortDate(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  return new Date(ts).toLocaleDateString([], {
    month: "short",
    day: "numeric",
  });
}

function paperCountLabel(count: number): string {
  return `${count} ${count === 1 ? "paper" : "papers"}`;
}

const EmptyCollectionsStack: React.FC = () => {
  return (
    <div aria-hidden="true" className="relative mx-auto h-24 w-44 select-none">
      {/* Left tilted folder */}
      <div
        style={{
          backgroundColor: "color-mix(in srgb, var(--info) 9%, var(--card))",
          borderColor: "color-mix(in srgb, var(--info) 28%, var(--border))",
        }}
        className="absolute left-3 top-4 h-[72px] w-[82px] -rotate-12 rounded-xl border overflow-hidden opacity-85"
      >
        <div
          style={{
            backgroundColor: "color-mix(in srgb, var(--info) 18%, var(--card))",
          }}
          className="h-3.5 w-10 rounded-br-lg border-b border-r border-border/50"
        />
        <div className="space-y-1.5 p-2.5">
          <div className="h-1.5 w-10 rounded-full bg-foreground/15" />
          <div className="h-1 w-12 rounded-full bg-foreground/10" />
        </div>
      </div>

      {/* Right tilted folder */}
      <div
        style={{
          backgroundColor: "color-mix(in srgb, var(--success) 9%, var(--card))",
          borderColor: "color-mix(in srgb, var(--success) 28%, var(--border))",
        }}
        className="absolute right-3 top-4 h-[72px] w-[82px] rotate-12 rounded-xl border overflow-hidden opacity-85"
      >
        <div
          style={{
            backgroundColor: "color-mix(in srgb, var(--success) 18%, var(--card))",
          }}
          className="h-3.5 w-10 rounded-br-lg border-b border-r border-border/50"
        />
        <div className="space-y-1.5 p-2.5">
          <div className="h-1.5 w-9 rounded-full bg-foreground/15" />
          <div className="h-1 w-11 rounded-full bg-foreground/10" />
        </div>
      </div>

      {/* Center elevated folder with subtle paper sheets peeking out */}
      <div className="absolute left-1/2 top-1 h-[84px] w-[104px] -translate-x-1/2">
        {/* Paper sheets behind front tab */}
        <div className="absolute left-3 right-3 top-0 h-6 rounded-t-md border border-border/70 bg-surface-elevated" />
        <div className="absolute left-4 right-4 top-1.5 h-6 rounded-t-md border border-border/60 bg-background/80" />

        {/* Front folder body */}
        <div
          style={{
            backgroundColor: "color-mix(in srgb, var(--primary) 10%, var(--card))",
            borderColor: "color-mix(in srgb, var(--primary) 34%, var(--border))",
          }}
          className="absolute inset-x-0 bottom-0 h-[72px] rounded-xl border overflow-hidden shadow-md dark:shadow-[0_14px_30px_-16px_rgba(0,0,0,0.85)]"
        >
          <div
            style={{ backgroundColor: "var(--primary)" }}
            className="h-[2px] w-full opacity-85"
          />
          <div className="flex items-center justify-between px-3 pt-2.5">
            <div className="h-6 w-6 rounded-md border border-primary/25 bg-primary/12 flex items-center justify-center">
              <Folder className="w-3.5 h-3.5 text-primary" strokeWidth={1.5} />
            </div>
            <span className="h-1.5 w-6 rounded-full bg-foreground/15" />
          </div>
          <div className="space-y-1.5 px-3 pt-2.5">
            <div className="h-1.5 w-14 rounded-full bg-foreground/20" />
            <div className="h-1 w-10 rounded-full bg-foreground/12" />
          </div>
        </div>
      </div>
    </div>
  );
};

export const CollectionsView: React.FC = () => {
  const {
    collections,
    papers,
    selectedCollectionId,
    setSelectedCollectionId,
    setSelectedPaperId,
    createCollection,
    renameCollection,
    deleteCollection,
    removePaperFromCollection,
  } = useApp();
  const prefersReducedMotion = useReducedMotionPreference();

  // Filters & sorting
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortOption>("updated");

  // Create Collection Modal
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newColName, setNewColName] = useState("");
  const [newColDesc, setNewColDesc] = useState("");
  const [newColColor, setNewColColor] = useState(COLLECTION_SWATCHES[0].hex);
  const [createError, setCreateError] = useState<string | null>(null);

  // Edit Collection Modal
  const [editingColId, setEditingColId] = useState<string | null>(null);
  const [editColName, setEditColName] = useState("");
  const [editColDesc, setEditColDesc] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  // Delete Confirmation Dialog
  const [colToDeleteId, setColToDeleteId] = useState<string | null>(null);

  // Search within detail view
  const [detailSearch, setDetailSearch] = useState("");

  const activeCollection = collections.find((c) => c.id === selectedCollectionId);
  const colToDelete = collections.find((c) => c.id === colToDeleteId);

  const totalUniquePapers = useMemo(() => {
    const ids = new Set<string>();
    for (const col of collections) {
      for (const pid of col.paperIds) ids.add(pid);
    }
    return ids.size;
  }, [collections]);

  const filteredCollections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = collections.filter((col) => {
      if (!q) return true;
      return (
        col.name.toLowerCase().includes(q) ||
        col.description.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (sortBy === "name") return a.name.localeCompare(b.name);
      if (sortBy === "papers") return b.paperIds.length - a.paperIds.length;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [collections, searchQuery, sortBy]);

  const handleOpenCreateModal = (preset?: Partial<CollectionTemplate>) => {
    setNewColName(preset?.name ?? "");
    setNewColDesc(preset?.description ?? "");
    setNewColColor(preset?.colorHex ?? COLLECTION_SWATCHES[0].hex);
    setCreateError(null);
    setIsCreateModalOpen(true);
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const result = createCollection(newColName, newColDesc, newColColor);
    if (!result.success) {
      setCreateError(result.error || "Failed to create collection");
    } else {
      setIsCreateModalOpen(false);
    }
  };

  const handleOpenEditModal = (col: (typeof collections)[0], e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingColId(col.id);
    setEditColName(col.name);
    setEditColDesc(col.description);
    setEditError(null);
  };

  const handleEditSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingColId) return;
    const result = renameCollection(editingColId, editColName, editColDesc);
    if (!result.success) {
      setEditError(result.error || "Failed to update collection");
    } else {
      setEditingColId(null);
    }
  };

  // Single collection detail view
  if (activeCollection) {
    const colPapers = papers.filter((p) => activeCollection.paperIds.includes(p.id));
    const filteredColPapers = detailSearch.trim()
      ? colPapers.filter(
          (p) =>
            p.title.toLowerCase().includes(detailSearch.toLowerCase()) ||
            p.authors.some((a) => a.toLowerCase().includes(detailSearch.toLowerCase()))
        )
      : colPapers;

    return (
      <div className="space-y-6">
        <PageHeader
          title={activeCollection.name}
          description={activeCollection.description || "Collection papers repository"}
          breadcrumbs={[
            {
              label: "Collections",
              onClick: () => {
                setDetailSearch("");
                setSelectedCollectionId(null);
              },
            },
            { label: activeCollection.name },
          ]}
          actions={
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setDetailSearch("");
                  setSelectedCollectionId(null);
                }}
              >
                <ArrowLeft className="w-4 h-4" strokeWidth={1.5} />
                <span>Back to Collections</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={(e) => handleOpenEditModal(activeCollection, e)}
              >
                <Edit2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Edit</span>
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setColToDeleteId(activeCollection.id)}
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Delete</span>
              </Button>
            </div>
          }
        />

        {/* Collection Metadata & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[200px] max-w-sm flex items-center">
            <Search
              className="w-3.5 h-3.5 text-muted-foreground absolute left-3 pointer-events-none"
              strokeWidth={1.5}
            />
            <input
              type="text"
              value={detailSearch}
              onChange={(e) => setDetailSearch(e.target.value)}
              placeholder="Search papers or authors"
              aria-label="Search inside this collection"
              className="w-full rounded-lg border border-border bg-surface-muted/50 pl-9 pr-8 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 transition-[border-color,box-shadow,background-color]"
            />
            {detailSearch && (
              <button
                type="button"
                onClick={() => setDetailSearch("")}
                aria-label="Clear search"
                className="absolute right-2.5 p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-surface-muted/45 px-2.5 py-1 text-[11px] font-medium text-muted-foreground tabular-nums"
            >
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: activeCollection.colorHex }}
              />
              {detailSearch.trim()
                ? `${filteredColPapers.length} of ${paperCountLabel(colPapers.length)}`
                : paperCountLabel(colPapers.length)}
            </span>
          </div>
        </div>

        {/* Collection papers list */}
        {filteredColPapers.length > 0 ? (
          <div className="relative rounded-xl border border-border bg-card divide-y divide-border-subtle overflow-hidden">
            <div
              aria-hidden="true"
              className="h-[2px] w-full opacity-90"
              style={{ backgroundColor: activeCollection.colorHex }}
            />
            {filteredColPapers.map((paper) => (
              <div
                key={paper.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedPaperId(paper.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedPaperId(paper.id);
                  }
                }}
                className="flex items-center justify-between gap-4 p-4 hover:bg-surface-muted/60 transition-colors cursor-pointer group focus-visible:outline-none focus-visible:bg-surface-muted/70"
              >
                <div className="min-w-0 space-y-1">
                  <h3 className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors truncate">
                    {paper.title}
                  </h3>
                  <p className="text-xs text-muted-foreground truncate tabular-nums">
                    {paper.authors.join(", ")} · {paper.venue} ({paper.year})
                  </p>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <SourceBadge sourceName={paper.sourceName} size="sm" />
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      removePaperFromCollection(paper.id, activeCollection.id);
                    }}
                    title="Remove paper from this collection (paper stays in Library)"
                    className="text-xs text-muted-foreground hover:text-destructive hover:bg-destructive-muted"
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center text-center py-14 px-6 rounded-2xl border border-border/60 bg-card/25 space-y-3">
            <div className="w-10 h-10 rounded-full bg-muted text-muted-foreground flex items-center justify-center">
              <BookOpen className="w-4 h-4" strokeWidth={1.5} />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-foreground tracking-tight">
                {detailSearch.trim()
                  ? "No matching papers"
                  : "No papers in this collection"}
              </h3>
              <p className="text-xs text-muted-foreground max-w-sm leading-relaxed">
                {detailSearch.trim()
                  ? "Try clearing your search term to see all papers in this collection."
                  : "Open paper details in Discover or Library to add papers into this research collection."}
              </p>
            </div>
            {detailSearch.trim() && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDetailSearch("")}
              >
                Clear search
              </Button>
            )}
          </div>
        )}

        {/* Edit Collection Modal inside detail view */}
        <Modal
          isOpen={Boolean(editingColId)}
          onClose={() => setEditingColId(null)}
          title="Edit collection"
          footer={
            <>
              <Button variant="outline" size="sm" onClick={() => setEditingColId(null)}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" onClick={handleEditSubmit}>
                Save changes
              </Button>
            </>
          }
        >
          <form onSubmit={handleEditSubmit} className="space-y-4">
            <Input
              label="Collection name"
              value={editColName}
              onChange={(e) => setEditColName(e.target.value)}
              error={editError || undefined}
              autoFocus
            />

            <div>
              <label className="block text-xs font-medium text-foreground mb-1.5">
                Description
              </label>
              <textarea
                rows={3}
                value={editColDesc}
                onChange={(e) => setEditColDesc(e.target.value)}
                className="w-full resize-none text-xs sm:text-sm p-3 rounded-lg border border-border bg-surface-muted/40 text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 transition-[border-color,box-shadow,background-color]"
              />
            </div>
          </form>
        </Modal>

        {/* Delete Confirmation Dialog */}
        <ConfirmDialog
          isOpen={Boolean(colToDeleteId)}
          onClose={() => setColToDeleteId(null)}
          onConfirm={() => {
            if (colToDeleteId) {
              deleteCollection(colToDeleteId);
              setSelectedCollectionId(null);
            }
          }}
          title="Delete Collection"
          message={`Are you sure you want to delete "${activeCollection.name}"? All paper records inside will remain safely in your main library.`}
          confirmLabel="Delete Collection"
          isDestructive={true}
        />
      </div>
    );
  }

  // Grid view of all collections
  return (
    <div className="space-y-6">
      <PageHeader
        title="Research collections"
        description="Organize papers by topic, grant, experiment, or literature review."
        actions={
          <Button
            variant="primary"
            size="sm"
            onClick={() => handleOpenCreateModal()}
            className="gap-1.5"
          >
            <FolderPlus className="w-4 h-4" strokeWidth={1.5} />
            <span>New collection</span>
          </Button>
        }
      />

      {/* Utility Bar (only when collections exist) */}
      {collections.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[200px] max-w-xs flex items-center">
            <Search
              className="w-3.5 h-3.5 text-muted-foreground absolute left-3 pointer-events-none"
              strokeWidth={1.5}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search collections"
              aria-label="Search collections"
              className="w-full rounded-lg border border-border bg-surface-muted/50 pl-9 pr-8 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 transition-[border-color,box-shadow,background-color]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear collection search"
                className="absolute right-2.5 p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="group"
              aria-label="Sort collections"
              className="inline-flex items-center rounded-full border border-border bg-surface-muted/50 p-0.5"
            >
              {(
                [
                  { id: "updated", label: "Recent" },
                  { id: "name", label: "Name" },
                  { id: "papers", label: "Papers" },
                ] as const
              ).map((opt) => {
                const active = sortBy === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSortBy(opt.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-background text-foreground shadow-xs border border-border/80"
                        : "text-muted-foreground hover:text-foreground border border-transparent"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <span className="pl-1 text-[11px] font-mono text-muted-foreground tabular-nums">
              {collections.length}{" "}
              {collections.length === 1 ? "collection" : "collections"}
              {totalUniquePapers > 0 ? ` · ${paperCountLabel(totalUniquePapers)}` : ""}
            </span>
          </div>
        </div>
      )}

      {/* Collections Grid or Empty State */}
      {collections.length === 0 ? (
        <div className="flex flex-col items-center justify-center text-center py-16 px-6 rounded-2xl border border-border/60 bg-card/25 space-y-5">
          <EmptyCollectionsStack />
          <div className="space-y-1.5">
            <h3 className="text-base font-semibold text-foreground tracking-tight">
              No collections created yet
            </h3>
            <p className="text-xs sm:text-sm text-muted-foreground max-w-md leading-relaxed">
              Group related papers into custom folders for literature reviews, grant proposals, and active experiments.
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => handleOpenCreateModal()}
            className="gap-1.5"
          >
            <FolderPlus className="w-4 h-4" strokeWidth={1.5} />
            <span>Create first collection</span>
          </Button>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {COLLECTION_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => handleOpenCreateModal(tpl)}
                className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-surface-muted/45 px-3 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground hover:border-border hover:bg-surface-muted transition-colors cursor-pointer"
              >
                <span
                  aria-hidden="true"
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: tpl.dotVar }}
                />
                <span>{tpl.label}</span>
              </button>
            ))}
          </div>
        </div>
      ) : filteredCollections.length === 0 ? (
        <div className="flex flex-col items-center justify-center text-center py-14 px-6 rounded-2xl border border-border/60 bg-card/25 space-y-3">
          <div className="w-10 h-10 rounded-full bg-muted text-muted-foreground flex items-center justify-center">
            <Search className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-foreground tracking-tight">
              No matching collections
            </h3>
            <p className="text-xs text-muted-foreground max-w-sm leading-relaxed">
              Try a different keyword or clear the search filter.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setSearchQuery("")}>
            Clear search
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 items-stretch">
          {filteredCollections.map((col, idx) => (
            <motion.div
              key={col.id}
              initial={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: 6, scale: 0.98 }
              }
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{
                duration: prefersReducedMotion ? 0.14 : 0.2,
                delay: prefersReducedMotion ? 0 : Math.min(idx * 0.03, 0.15),
                ease: motionEase.out,
              }}
              role="button"
              tabIndex={0}
              onClick={() => setSelectedCollectionId(col.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setSelectedCollectionId(col.id);
                }
              }}
              style={{
                borderColor: `color-mix(in srgb, ${col.colorHex} 24%, var(--border))`,
              }}
              className="group relative flex flex-col justify-between rounded-xl border bg-card p-5 overflow-hidden shadow-sm dark:shadow-[0_1px_0_0_rgba(255,255,255,0.03)_inset,0_10px_24px_-18px_rgba(0,0,0,0.8)] transition-[border-color,background-color] duration-150 hover:bg-surface-elevated/60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              {/* Top Semantic Hairline */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-[2px] opacity-85"
                style={{ backgroundColor: col.colorHex }}
              />

              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      aria-hidden="true"
                      style={{
                        backgroundColor: `color-mix(in srgb, ${col.colorHex} 14%, var(--card))`,
                        borderColor: `color-mix(in srgb, ${col.colorHex} 32%, var(--border))`,
                        color: col.colorHex,
                      }}
                      className="h-8 w-8 rounded-lg border flex items-center justify-center shrink-0"
                    >
                      <FolderOpen className="w-4 h-4" strokeWidth={1.5} />
                    </div>
                    <h3 className="text-[14px] font-semibold tracking-tight text-foreground group-hover:text-primary transition-colors truncate">
                      {col.name}
                    </h3>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0 opacity-70 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150">
                    <IconButton
                      icon={Edit2}
                      size="xs"
                      variant="ghost"
                      tooltip="Edit"
                      aria-label="Edit collection"
                      onClick={(e) => handleOpenEditModal(col, e)}
                      className="w-7 h-7 text-muted-foreground hover:text-foreground hover:bg-surface-muted"
                    />
                    <IconButton
                      icon={Trash2}
                      size="xs"
                      variant="ghost"
                      tooltip="Delete"
                      aria-label="Delete collection"
                      onClick={(e) => {
                        e.stopPropagation();
                        setColToDeleteId(col.id);
                      }}
                      className="w-7 h-7 text-muted-foreground hover:text-destructive hover:bg-destructive-muted"
                    />
                  </div>
                </div>

                <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed min-h-[2.4em]">
                  {col.description || "No description provided."}
                </p>
              </div>

              <div className="pt-3 mt-4 border-t border-border/50 flex items-center justify-between gap-2 text-xs">
                <div className="inline-flex items-center gap-1.5 font-medium text-foreground tabular-nums">
                  <BookOpen
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: col.colorHex }}
                    strokeWidth={1.5}
                  />
                  <span>{paperCountLabel(col.paperIds.length)}</span>
                </div>

                <div className="inline-flex items-center gap-1 text-[11px] font-mono text-muted-foreground/85 tabular-nums">
                  <span>{formatShortDate(col.updatedAt)}</span>
                  <ArrowUpRight
                    className="w-3.5 h-3.5 text-muted-foreground/60 transition-[transform,color] duration-150 group-hover:text-foreground group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                    strokeWidth={1.5}
                  />
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* Create Collection Modal */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Create research collection"
        description="Define a label and topic for grouping academic papers."
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsCreateModalOpen(false)}
            >
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={handleCreateSubmit}>
              Create collection
            </Button>
          </>
        }
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          {/* Live Collection Card Preview */}
          <div
            style={{
              borderColor: `color-mix(in srgb, ${newColColor} 30%, var(--border))`,
              backgroundColor: `color-mix(in srgb, ${newColColor} 5%, var(--surface-muted))`,
            }}
            className="relative flex items-center gap-3 rounded-xl border px-3.5 py-3 overflow-hidden"
          >
            <span
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-[2px]"
              style={{ backgroundColor: newColColor }}
            />
            <div
              aria-hidden="true"
              style={{
                backgroundColor: `color-mix(in srgb, ${newColColor} 15%, var(--card))`,
                borderColor: `color-mix(in srgb, ${newColColor} 32%, var(--border))`,
                color: newColColor,
              }}
              className="h-8 w-8 rounded-lg border flex items-center justify-center shrink-0"
            >
              <FolderOpen className="w-4 h-4" strokeWidth={1.5} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-foreground truncate">
                {newColName.trim() || "New collection"}
              </p>
              <p className="text-[11px] text-muted-foreground truncate">
                {newColDesc.trim() || "0 papers · Ready to organize literature"}
              </p>
            </div>
          </div>

          <Input
            label="Collection name"
            placeholder="e.g. Deep Learning Transformers"
            value={newColName}
            onChange={(e) => setNewColName(e.target.value)}
            error={createError || undefined}
            autoFocus
          />

          <div>
            <label className="block text-xs font-medium text-foreground mb-1.5">
              Description (optional)
            </label>
            <textarea
              rows={3}
              value={newColDesc}
              onChange={(e) => setNewColDesc(e.target.value)}
              placeholder="Brief summary of research focus or review objectives..."
              className="w-full resize-none text-xs sm:text-sm p-3 rounded-lg border border-border bg-surface-muted/40 text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 transition-[border-color,box-shadow,background-color]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-foreground mb-2">
              Folder accent
            </label>
            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-surface-muted/50 px-2.5 py-1.5">
              {COLLECTION_SWATCHES.map((swatch) => {
                const active = newColColor === swatch.hex;
                return (
                  <Tooltip key={swatch.hex} content={swatch.label} side="top">
                    <button
                      type="button"
                      onClick={() => setNewColColor(swatch.hex)}
                      style={{ backgroundColor: swatch.hex }}
                      aria-label={`Select ${swatch.label} color`}
                      aria-pressed={active}
                      className={`w-5 h-5 rounded-full flex items-center justify-center transition-transform duration-150 cursor-pointer active:scale-[0.9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                        active
                          ? "ring-2 ring-foreground ring-offset-1 ring-offset-card scale-105"
                          : "opacity-80 hover:opacity-100"
                      }`}
                    >
                      {active && (
                        <Check
                          className="w-3 h-3 text-white"
                          strokeWidth={2.75}
                        />
                      )}
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          </div>
        </form>
      </Modal>

      {/* Edit Collection Modal */}
      <Modal
        isOpen={Boolean(editingColId)}
        onClose={() => setEditingColId(null)}
        title="Edit collection"
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setEditingColId(null)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={handleEditSubmit}>
              Save changes
            </Button>
          </>
        }
      >
        <form onSubmit={handleEditSubmit} className="space-y-4">
          <Input
            label="Collection name"
            value={editColName}
            onChange={(e) => setEditColName(e.target.value)}
            error={editError || undefined}
            autoFocus
          />

          <div>
            <label className="block text-xs font-medium text-foreground mb-1.5">
              Description
            </label>
            <textarea
              rows={3}
              value={editColDesc}
              onChange={(e) => setEditColDesc(e.target.value)}
              className="w-full resize-none text-xs sm:text-sm p-3 rounded-lg border border-border bg-surface-muted/40 text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 transition-[border-color,box-shadow,background-color]"
            />
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(colToDeleteId)}
        onClose={() => setColToDeleteId(null)}
        onConfirm={() => {
          if (colToDeleteId) {
            deleteCollection(colToDeleteId);
          }
        }}
        title="Delete Collection"
        message={`Are you sure you want to delete "${colToDelete?.name}"? All paper records inside will remain safely in your main library.`}
        confirmLabel="Delete Collection"
        isDestructive={true}
      />
    </div>
  );
};
