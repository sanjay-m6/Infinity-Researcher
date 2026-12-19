import React, { useState, useMemo } from "react";
import { Modal } from "../../../components/ui/Modal";
import { Button } from "../../../components/ui/Button";
import { Paper } from "../../../types/domain";
import { Tag as TagIcon, Plus, Edit2, Trash2, Check, X } from "lucide-react";
import { getSemanticTagColor } from "../types";

interface TagManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  papers: Paper[];
  onFilterByTag?: (tagName: string) => void;
  onRenameTag: (oldName: string, newName: string) => Promise<void>;
  onDeleteTag: (tagName: string) => Promise<void>;
  onCreateTag?: (tagName: string) => Promise<void>;
}

export const TagManagerModal: React.FC<TagManagerModalProps> = ({
  isOpen,
  onClose,
  papers,
  onFilterByTag,
  onRenameTag,
  onDeleteTag,
  onCreateTag,
}) => {
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [editedName, setEditedName] = useState("");
  const [newTagName, setNewTagName] = useState("");
  const [searchFilter, setSearchFilter] = useState("");

  // Aggregate tags with counts
  const tagCounts = useMemo(() => {
    const map = new Map<string, number>();
    papers.forEach((p) => {
      (p.tags || []).forEach((t) => {
        const clean = t.trim();
        if (clean) {
          map.set(clean, (map.get(clean) || 0) + 1);
        }
      });
    });
    return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
  }, [papers]);

  const filteredTags = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    if (!q) return tagCounts;
    return tagCounts.filter((t) => t.name.toLowerCase().includes(q));
  }, [tagCounts, searchFilter]);

  const handleStartRename = (name: string) => {
    setEditingTag(name);
    setEditedName(name);
  };

  const handleSaveRename = async (oldName: string) => {
    const target = editedName.trim();
    if (!target || target === oldName) {
      setEditingTag(null);
      return;
    }
    await onRenameTag(oldName, target);
    setEditingTag(null);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim() || !onCreateTag) return;
    await onCreateTag(newTagName.trim());
    setNewTagName("");
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Research Tag Management"
      maxWidth="md"
    >
      <div className="space-y-4">
        <p className="text-xs text-muted-foreground">
          Organize and classify research literature using normalized semantic tags
        </p>

        {/* Quick create tag */}
        {onCreateTag && (
          <form onSubmit={handleCreate} className="flex gap-2">
            <input
              type="text"
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder="Create a new tag (e.g. transformers, benchmark)..."
              className="flex-1 text-xs px-3 py-2 rounded-lg border border-input bg-background text-foreground focus:outline-hidden focus:ring-1 focus:ring-ring"
            />
            <Button size="sm" type="submit" disabled={!newTagName.trim()}>
              <Plus className="w-4 h-4 mr-1" strokeWidth={1.5} />
              Add tag
            </Button>
          </form>
        )}

        {/* Search tag filter */}
        <input
          type="text"
          value={searchFilter}
          onChange={(e) => setSearchFilter(e.target.value)}
          placeholder="Filter existing tags..."
          className="w-full text-xs px-3 py-2 rounded-lg border border-border bg-surface-muted text-foreground focus:outline-hidden focus:ring-1 focus:ring-ring"
        />

        {/* Tag list */}
        {filteredTags.length === 0 ? (
          <div className="py-8 text-center text-muted-foreground">
            <TagIcon className="w-8 h-8 mx-auto mb-2 opacity-50" strokeWidth={1.5} />
            <p className="text-xs">No matching tags found</p>
          </div>
        ) : (
          <div className="max-h-80 overflow-y-auto space-y-1.5 pr-1">
            {filteredTags.map((tag) => {
              const color = getSemanticTagColor(tag.name);
              const isEditing = editingTag === tag.name;

              return (
                <div
                  key={tag.name}
                  className="flex items-center justify-between p-2 rounded-lg border border-border bg-card hover:bg-muted/50 transition-colors"
                >
                  {isEditing ? (
                    <div className="flex items-center gap-2 flex-1 mr-2">
                      <input
                        type="text"
                        value={editedName}
                        onChange={(e) => setEditedName(e.target.value)}
                        className="flex-1 text-xs px-2 py-1 rounded border border-primary bg-background text-foreground focus:outline-hidden focus:ring-1 focus:ring-ring"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveRename(tag.name)}
                        className="p-1 text-success hover:opacity-80 cursor-pointer"
                        title="Save"
                      >
                        <Check className="w-4 h-4" strokeWidth={1.5} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingTag(null)}
                        className="p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                        title="Cancel"
                      >
                        <X className="w-4 h-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span
                        className={`text-xs font-medium px-2 py-0.5 rounded-md border flex items-center gap-1.5 ${color.badgeClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${color.dotClass}`} />
                        <span className="truncate">{tag.name}</span>
                      </span>
                      <span className="text-[11px] text-muted-foreground shrink-0 tabular-nums">
                        ({tag.count} {tag.count === 1 ? "paper" : "papers"})
                      </span>
                    </div>
                  )}

                  {!isEditing && (
                    <div className="flex items-center gap-1 shrink-0">
                      {onFilterByTag && (
                        <button
                          type="button"
                          onClick={() => {
                            onFilterByTag(tag.name);
                            onClose();
                          }}
                          className="px-2 py-0.5 text-[11px] font-medium text-primary hover:underline cursor-pointer"
                        >
                          View
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleStartRename(tag.name)}
                        className="p-1 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                        title="Rename tag"
                      >
                        <Edit2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteTag(tag.name)}
                        className="p-1 text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
                        title="Delete tag"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="flex justify-end pt-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );
};
