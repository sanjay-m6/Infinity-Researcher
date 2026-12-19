import React, { useState } from "react";
import { useApp } from "../../context/AppContext";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { Card } from "../../components/ui/Card";
import { Modal } from "../../components/ui/Modal";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { SourceBadge } from "../../components/ui/SourceBadge";
import {
  FolderPlus,
  FolderOpen,
  BookOpen,
  ArrowLeft,
  Trash2,
  Edit2,
  Search,
} from "lucide-react";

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

  // Create Collection Modal
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newColName, setNewColName] = useState("");
  const [newColDesc, setNewColDesc] = useState("");
  const [newColColor, setNewColColor] = useState("#6366f1");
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

  const handleOpenCreateModal = () => {
    setNewColName("");
    setNewColDesc("");
    setNewColColor("#6366f1");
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

  // If viewing a single collection detail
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
      <div className="space-y-6 animate-in fade-in duration-200">
        <PageHeader
          title={activeCollection.name}
          description={activeCollection.description || "Collection papers repository"}
          breadcrumbs={[
            { label: "Collections", onClick: () => setSelectedCollectionId(null) },
            { label: activeCollection.name },
          ]}
          actions={
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSelectedCollectionId(null)}
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Collections</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={(e) => handleOpenEditModal(activeCollection, e)}
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>Edit</span>
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setColToDeleteId(activeCollection.id)}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </Button>
            </div>
          }
        />

        {/* Collection detail search */}
        <div className="flex items-center justify-between gap-4">
          <div className="relative max-w-sm flex-1">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-2.5 pointer-events-none" strokeWidth={1.5} />
            <input
              type="text"
              value={detailSearch}
              onChange={(e) => setDetailSearch(e.target.value)}
              placeholder="Search inside this collection..."
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-lg border border-input bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">
            {filteredColPapers.length} of {colPapers.length} papers
          </span>
        </div>

        {/* Collection papers list */}
        {filteredColPapers.length > 0 ? (
          <div className="rounded-xl border border-border bg-card divide-y divide-border-subtle overflow-hidden">
            {filteredColPapers.map((paper) => (
              <div
                key={paper.id}
                onClick={() => setSelectedPaperId(paper.id)}
                className="flex items-center justify-between p-4 hover:bg-surface-muted transition-colors cursor-pointer group"
              >
                <div className="min-w-0 pr-4 space-y-1">
                  <h3 className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors truncate">
                    {paper.title}
                  </h3>
                  <p className="text-xs text-muted-foreground truncate tabular-nums">
                    {paper.authors.join(", ")} • {paper.venue} ({paper.year})
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <SourceBadge sourceName={paper.sourceName} size="sm" />
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      removePaperFromCollection(paper.id, activeCollection.id);
                    }}
                    title="Remove paper from this collection (paper stays in Library)"
                    className="text-xs text-muted-foreground hover:text-destructive"
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<BookOpen className="w-6 h-6" strokeWidth={1.5} />}
            title="No papers in this collection"
            description="Open paper details in Discover or Library to add papers into this research collection."
          />
        )}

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
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Page Header */}
      <PageHeader
        title="Research collections"
        description="Organize papers by topic, grant, experiment, or literature review."
        actions={
          <Button variant="primary" size="sm" onClick={handleOpenCreateModal}>
            <FolderPlus className="w-4 h-4" strokeWidth={1.5} />
            <span>New collection</span>
          </Button>
        }
      />

      {/* Collections Grid */}
      {collections.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {collections.map((col) => (
            <Card
              key={col.id}
              role="button"
              tabIndex={0}
              onClick={() => setSelectedCollectionId(col.id)}
              onKeyDown={(e) => e.key === "Enter" && setSelectedCollectionId(col.id)}
              className="p-5 hover:border-primary/50 transition-colors cursor-pointer flex flex-col justify-between group"
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full shrink-0"
                      style={{ backgroundColor: col.colorHex }}
                    />
                    <h3 className="text-base font-semibold text-foreground group-hover:text-primary transition-colors truncate">
                      {col.name}
                    </h3>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => handleOpenEditModal(col, e)}
                      title="Edit collection"
                      aria-label="Edit collection"
                      className="p-1 text-muted-foreground hover:text-foreground rounded transition-colors cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setColToDeleteId(col.id);
                      }}
                      title="Delete collection"
                      aria-label="Delete collection"
                      className="p-1 text-muted-foreground hover:text-destructive rounded transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>

                <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                  {col.description || "No description provided."}
                </p>
              </div>

              <div className="pt-4 border-t border-border-subtle mt-4 flex items-center justify-between text-xs text-muted-foreground tabular-nums">
                <div className="flex items-center gap-1 font-medium text-foreground">
                  <BookOpen className="w-3.5 h-3.5 text-primary" strokeWidth={1.5} />
                  <span>{col.paperIds.length} papers</span>
                </div>
                <span className="text-[11px] font-mono">
                  Updated: {new Date(col.updatedAt).toLocaleDateString()}
                </span>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<FolderOpen className="w-6 h-6" strokeWidth={1.5} />}
          title="No collections created yet"
          description="Create custom collections to categorize research literature by topic or project."
          actionLabel="Create first collection"
          onAction={handleOpenCreateModal}
        />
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
          <Input
            label="Collection name"
            placeholder="e.g. Deep Learning Transformers"
            value={newColName}
            onChange={(e) => setNewColName(e.target.value)}
            error={createError || undefined}
            autoFocus
          />

          <div>
            <label className="block text-xs font-medium text-foreground mb-1">
              Description (optional)
            </label>
            <textarea
              rows={3}
              value={newColDesc}
              onChange={(e) => setNewColDesc(e.target.value)}
              placeholder="Brief summary of research focus or review objectives..."
              className="w-full text-xs sm:text-sm p-3 rounded-lg border border-input bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-foreground mb-2">
              Badge color accent
            </label>
            <div className="flex items-center gap-2">
              {[
                "#6366f1",
                "#059669",
                "#d97706",
                "#dc2626",
                "#0284c7",
                "#9333ea",
                "#db2777",
              ].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewColColor(c)}
                  className={`w-6 h-6 rounded-full transition-colors cursor-pointer ${
                    newColColor === c
                      ? "ring-2 ring-offset-2 ring-offset-card ring-ring"
                      : ""
                  }`}
                  style={{ backgroundColor: c }}
                  aria-label={`Select color ${c}`}
                />
              ))}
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
            <label className="block text-xs font-medium text-foreground mb-1">
              Description
            </label>
            <textarea
              rows={3}
              value={editColDesc}
              onChange={(e) => setEditColDesc(e.target.value)}
              className="w-full text-xs sm:text-sm p-3 rounded-lg border border-input bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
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
