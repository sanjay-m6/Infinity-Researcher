import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  Copy,
  CopyPlus,
  Download,
  Palette,
  Pin,
  Plus,
  Search,
  StickyNote as StickyNoteIcon,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button } from "../../components/ui/Button";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { IconButton } from "../../components/icons/IconButton";
import { Tooltip } from "../../components/ui/Tooltip";
import { useApp } from "../../context/AppContext";
import { useReducedMotionPreference } from "../../hooks/use-reduced-motion-preference";
import { motionEase } from "../../lib/animations/tokens";
import {
  STICKY_NOTE_TONES,
  createStickyNoteRecord,
  duplicateStickyNoteRecord,
  formatStickyNotesMarkdown,
  getToneStyles,
  loadStickyNotes,
  saveStickyNotes,
  type StickyNote,
  type StickyNoteColor,
} from "./stickyNotesStore";

interface NoteTemplate {
  id: string;
  label: string;
  title: string;
  content: string;
  tag: string;
  color: StickyNoteColor;
}

const NOTE_TEMPLATES: NoteTemplate[] = [
  {
    id: "quote",
    label: "Paper quote",
    title: "Excerpt",
    content: "",
    tag: "Quote",
    color: "sky",
  },
  {
    id: "hypothesis",
    label: "Hypothesis",
    title: "Hypothesis",
    content: "",
    tag: "Hypothesis",
    color: "amber",
  },
  {
    id: "method",
    label: "Method note",
    title: "Method reminder",
    content: "",
    tag: "Method",
    color: "emerald",
  },
  {
    id: "todo",
    label: "Reading TODO",
    title: "Follow up",
    content: "",
    tag: "TODO",
    color: "violet",
  },
];

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "Just now";
  const date = new Date(ts);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

interface AutoResizeTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  minRows?: number;
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
}

const AutoResizeTextarea: React.FC<AutoResizeTextareaProps> = ({
  value,
  minRows = 3,
  className = "",
  textareaRef,
  ...rest
}) => {
  const internalRef = useRef<HTMLTextAreaElement>(null);
  const ref = textareaRef ?? internalRef;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    if (el.scrollHeight > 0) {
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [value, ref]);

  return (
    <textarea
      ref={ref}
      value={value}
      rows={minRows}
      className={`resize-none overflow-hidden ${className}`}
      {...rest}
    />
  );
};

const EmptyNoteFan: React.FC = () => {
  const leftTone = getToneStyles("sky");
  const rightTone = getToneStyles("emerald");
  const centerTone = getToneStyles("amber");

  return (
    <div
      aria-hidden="true"
      className="relative mx-auto h-24 w-40 select-none"
    >
      {/* Back left card */}
      <div
        style={{
          backgroundColor: leftTone.backgroundColor,
          borderColor: leftTone.borderColor,
        }}
        className="absolute left-3 top-3 h-20 w-16 -rotate-12 rounded-lg border overflow-hidden opacity-80"
      >
        <div
          style={{ backgroundColor: leftTone.accentColor }}
          className="h-[2px] w-full opacity-80"
        />
        <div className="space-y-1.5 p-2 pt-3">
          <div className="h-1.5 w-8 rounded-full bg-foreground/15" />
          <div className="h-1 w-10 rounded-full bg-foreground/10" />
          <div className="h-1 w-7 rounded-full bg-foreground/10" />
        </div>
      </div>

      {/* Back right card */}
      <div
        style={{
          backgroundColor: rightTone.backgroundColor,
          borderColor: rightTone.borderColor,
        }}
        className="absolute right-3 top-3 h-20 w-16 rotate-12 rounded-lg border overflow-hidden opacity-80"
      >
        <div
          style={{ backgroundColor: rightTone.accentColor }}
          className="h-[2px] w-full opacity-80"
        />
        <div className="space-y-1.5 p-2 pt-3">
          <div className="h-1.5 w-7 rounded-full bg-foreground/15" />
          <div className="h-1 w-9 rounded-full bg-foreground/10" />
          <div className="h-1 w-6 rounded-full bg-foreground/10" />
        </div>
      </div>

      {/* Front center card */}
      <div
        style={{
          backgroundColor: centerTone.backgroundColor,
          borderColor: centerTone.borderColor,
        }}
        className="absolute left-1/2 top-1 h-[88px] w-[76px] -translate-x-1/2 rounded-xl border overflow-hidden shadow-md dark:shadow-[0_12px_28px_-14px_rgba(0,0,0,0.85)]"
      >
        <div
          style={{ backgroundColor: centerTone.accentColor }}
          className="h-[2px] w-full"
        />
        <div className="flex items-center justify-between px-2.5 pt-2">
          <div className="h-1.5 w-8 rounded-full bg-foreground/25" />
          <Pin
            className="h-3 w-3 text-warning fill-current opacity-85"
            strokeWidth={1.5}
          />
        </div>
        <div className="space-y-1.5 px-2.5 pt-2.5">
          <div className="h-1 w-full rounded-full bg-foreground/15" />
          <div className="h-1 w-10 rounded-full bg-foreground/12" />
          <div className="h-1 w-12 rounded-full bg-foreground/10" />
          <div className="h-1 w-7 rounded-full bg-foreground/10" />
        </div>
      </div>
    </div>
  );
};

interface StickyNoteCardProps {
  note: StickyNote;
  index: number;
  prefersReducedMotion: boolean;
  onUpdate: (id: string, patch: Partial<StickyNote>) => void;
  onTogglePin: (id: string) => void;
  onDuplicate: (note: StickyNote) => void;
  onRequestDelete: (note: StickyNote) => void;
  onCopy: (note: StickyNote) => void;
  isCopied: boolean;
}

const StickyNoteCard: React.FC<StickyNoteCardProps> = ({
  note,
  index,
  prefersReducedMotion,
  onUpdate,
  onTogglePin,
  onDuplicate,
  onRequestDelete,
  onCopy,
  isCopied,
}) => {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const paletteRef = useRef<HTMLDivElement>(null);
  const styles = getToneStyles(note.color);

  useEffect(() => {
    if (!paletteOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (paletteRef.current && !paletteRef.current.contains(e.target as Node)) {
        setPaletteOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPaletteOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [paletteOpen]);

  return (
    <motion.article
      initial={
        prefersReducedMotion
          ? { opacity: 0 }
          : { opacity: 0, scale: 0.97, y: 6 }
      }
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={
        prefersReducedMotion
          ? { opacity: 0, transition: { duration: 0.12, ease: motionEase.out } }
          : {
              opacity: 0,
              scale: 0.97,
              transition: { duration: 0.15, ease: motionEase.out },
            }
      }
      transition={{
        duration: prefersReducedMotion ? 0.14 : 0.2,
        delay: prefersReducedMotion ? 0 : Math.min(index * 0.03, 0.15),
        ease: motionEase.out,
      }}
      style={{
        backgroundColor: styles.backgroundColor,
        borderColor: styles.borderColor,
      }}
      className="group relative flex flex-col rounded-xl border overflow-visible shadow-sm dark:shadow-[0_1px_0_0_rgba(255,255,255,0.03)_inset,0_10px_24px_-18px_rgba(0,0,0,0.8)] transition-[border-color,background-color] duration-150 focus-within:ring-2 focus-within:ring-ring/35"
    >
      {/* Clipped Top Semantic Hairline (hugs rounded corners without clipping popovers) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[11px] overflow-hidden"
      >
        <span
          style={{ backgroundColor: styles.accentColor }}
          className="block h-[2px] w-full opacity-90"
        />
      </div>

      <div className="relative flex flex-col flex-1 p-4 gap-1.5">
        {/* Title Row + Pin Button */}
        <div className="flex items-start gap-2">
          <input
            type="text"
            value={note.title}
            onChange={(e) => onUpdate(note.id, { title: e.target.value })}
            placeholder="Untitled note"
            aria-label="Note title"
            className="flex-1 min-w-0 bg-transparent text-[14px] font-semibold tracking-tight text-foreground placeholder:text-muted-foreground/55 focus:outline-none focus-visible:outline-none py-0.5"
          />
          <Tooltip content={note.pinned ? "Unpin note" : "Pin note"} side="top">
            <button
              type="button"
              onClick={() => onTogglePin(note.id)}
              aria-label={note.pinned ? "Unpin note" : "Pin note"}
              aria-pressed={note.pinned}
              className={`p-1.5 rounded-md transition-[transform,background-color,color,opacity] duration-150 active:scale-[0.95] cursor-pointer shrink-0 ${
                note.pinned
                  ? "bg-primary/15 text-primary opacity-100"
                  : "text-muted-foreground opacity-60 hover:opacity-100 hover:text-foreground hover:bg-background/50 focus-visible:opacity-100"
              }`}
            >
              <Pin
                className={`w-3.5 h-3.5 ${note.pinned ? "fill-current" : ""}`}
                strokeWidth={1.5}
              />
            </button>
          </Tooltip>
        </div>

        {/* Inline Auto-Sized Note Body */}
        <AutoResizeTextarea
          value={note.content}
          onChange={(e) => onUpdate(note.id, { content: e.target.value })}
          placeholder="Write a quote, idea, or reminder..."
          aria-label="Note content"
          minRows={2}
          className="w-full min-h-[44px] bg-transparent text-[13px] leading-[1.6] text-foreground/90 placeholder:text-muted-foreground/55 focus:outline-none focus-visible:outline-none py-0.5"
        />

        {/* Compact Tag Pill Input (quiet until filled, hovered, or focused) */}
        <div className="pt-1.5 min-h-[26px] flex items-center">
          <div
            className={`inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 transition-[border-color,background-color,opacity] duration-150 ${
              note.tag.trim()
                ? "border border-border/55 bg-background/40 opacity-100 focus-within:border-ring/50 focus-within:bg-background/60"
                : "border border-dashed border-transparent hover:border-border/60 hover:bg-background/30 focus-within:border-solid focus-within:border-ring/50 focus-within:bg-background/50 opacity-55 group-hover:opacity-90 group-focus-within:opacity-100"
            }`}
          >
            <Tag
              className="w-3 h-3 shrink-0 text-muted-foreground/80"
              strokeWidth={1.5}
            />
            <input
              type="text"
              value={note.tag}
              onChange={(e) => onUpdate(note.id, { tag: e.target.value })}
              placeholder="Add tag"
              aria-label="Note tag"
              maxLength={24}
              size={Math.max((note.tag || "Add tag").length, 7)}
              className="min-w-0 max-w-[160px] bg-transparent text-[11px] font-medium text-foreground/85 placeholder:text-muted-foreground/70 focus:outline-none focus-visible:outline-none"
            />
          </div>
        </div>

        {/* Card Footer Actions */}
        <div className="flex items-center justify-between gap-2 pt-2.5 mt-1.5 border-t border-border/40">
          <span className="text-[11px] text-muted-foreground/80 font-mono tabular-nums truncate">
            {formatRelativeTime(note.updatedAt)}
          </span>

          <div className="flex items-center gap-0.5 shrink-0 opacity-75 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150">
            {/* Color Swatch Picker Popover */}
            <div ref={paletteRef} className="relative">
              <IconButton
                icon={Palette}
                size="xs"
                variant="ghost"
                aria-label="Change note color"
                tooltip="Color"
                onClick={() => setPaletteOpen((v) => !v)}
                className="w-7 h-7 text-muted-foreground hover:text-foreground hover:bg-background/50"
              />
              {paletteOpen && (
                <div
                  role="menu"
                  aria-label="Note colors"
                  className="motion-enter-popover origin-bottom-left absolute bottom-full left-0 mb-1.5 z-30 flex items-center gap-1.5 rounded-full border border-border bg-popover px-2 py-1.5 shadow-md dark:shadow-[0_12px_28px_-10px_rgba(0,0,0,0.85)]"
                >
                  {STICKY_NOTE_TONES.map((tone) => {
                    const selected = note.color === tone.id;
                    return (
                      <button
                        key={tone.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        aria-label={`${tone.label} note color`}
                        title={tone.label}
                        onClick={() => {
                          onUpdate(note.id, { color: tone.id });
                          setPaletteOpen(false);
                        }}
                        style={{ backgroundColor: tone.tokenVar }}
                        className={`w-4 h-4 rounded-full flex items-center justify-center transition-transform duration-150 cursor-pointer active:scale-[0.9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                          selected
                            ? "ring-2 ring-foreground ring-offset-1 ring-offset-popover"
                            : "opacity-80 hover:opacity-100"
                        }`}
                      >
                        {selected && (
                          <Check className="w-2.5 h-2.5 text-background" strokeWidth={2.75} />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <IconButton
              icon={isCopied ? Check : Copy}
              size="xs"
              variant="ghost"
              aria-label={isCopied ? "Note copied" : "Copy note"}
              tooltip={isCopied ? "Copied" : "Copy"}
              onClick={() => onCopy(note)}
              className={`w-7 h-7 hover:bg-background/50 ${
                isCopied ? "text-success" : "text-muted-foreground hover:text-foreground"
              }`}
            />

            <IconButton
              icon={CopyPlus}
              size="xs"
              variant="ghost"
              aria-label="Duplicate note"
              tooltip="Duplicate"
              onClick={() => onDuplicate(note)}
              className="w-7 h-7 text-muted-foreground hover:text-foreground hover:bg-background/50"
            />

            <IconButton
              icon={Trash2}
              size="xs"
              variant="ghost"
              aria-label="Delete note"
              tooltip="Delete"
              onClick={() => onRequestDelete(note)}
              className="w-7 h-7 text-muted-foreground hover:text-destructive hover:bg-destructive-muted"
            />
          </div>
        </div>
      </div>
    </motion.article>
  );
};

export const StickyNotesView: React.FC = () => {
  const { showToast } = useApp();
  const prefersReducedMotion = useReducedMotionPreference();

  const [notes, setNotes] = useState<StickyNote[]>(() => loadStickyNotes());
  const [searchQuery, setSearchQuery] = useState("");
  const [colorFilter, setColorFilter] = useState<StickyNoteColor | "all">("all");
  const [pinnedOnly, setPinnedOnly] = useState(false);

  // Quick-add composer state
  const [isComposerOpen, setIsComposerOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [draftTag, setDraftTag] = useState("");
  const [draftColor, setDraftColor] = useState<StickyNoteColor>("amber");
  const [draftPinned, setDraftPinned] = useState(false);
  const composerBodyRef = useRef<HTMLTextAreaElement>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StickyNote | null>(null);

  const persistNotes = (updater: (prev: StickyNote[]) => StickyNote[]) => {
    setNotes((prev) => {
      const next = updater(prev);
      saveStickyNotes(next);
      return next;
    });
  };

  const openComposer = (preset?: Partial<NoteTemplate>) => {
    if (preset) {
      setDraftTitle(preset.title ?? "");
      setDraftContent(preset.content ?? "");
      setDraftTag(preset.tag ?? "");
      setDraftColor(preset.color ?? "amber");
    }
    setIsComposerOpen(true);
    window.setTimeout(() => composerBodyRef.current?.focus(), 40);
  };

  const resetComposer = () => {
    setDraftTitle("");
    setDraftContent("");
    setDraftTag("");
    setDraftColor("amber");
    setDraftPinned(false);
    setIsComposerOpen(false);
  };

  const handleSaveDraft = () => {
    if (!draftTitle.trim() && !draftContent.trim()) {
      showToast("Write a title or note before saving.", "info");
      return;
    }
    const created = createStickyNoteRecord({
      title: draftTitle.trim(),
      content: draftContent.trim(),
      tag: draftTag.trim(),
      color: draftColor,
      pinned: draftPinned,
    });
    persistNotes((prev) => [created, ...prev]);
    resetComposer();
    showToast("Sticky note saved.", "success");
  };

  const handleUpdateNote = (id: string, patch: Partial<StickyNote>) => {
    const now = new Date().toISOString();
    persistNotes((prev) =>
      prev.map((n) => (n.id === id ? { ...n, ...patch, updatedAt: now } : n))
    );
  };

  const handleTogglePin = (id: string) => {
    const now = new Date().toISOString();
    persistNotes((prev) =>
      prev.map((n) => (n.id === id ? { ...n, pinned: !n.pinned, updatedAt: now } : n))
    );
  };

  const handleDuplicate = (note: StickyNote) => {
    const copy = duplicateStickyNoteRecord(note);
    persistNotes((prev) => [copy, ...prev]);
    showToast("Sticky note duplicated.", "info");
  };

  const handleRequestDelete = (note: StickyNote) => {
    if (!note.title.trim() && !note.content.trim()) {
      persistNotes((prev) => prev.filter((n) => n.id !== note.id));
      return;
    }
    setDeleteTarget(note);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    persistNotes((prev) => prev.filter((n) => n.id !== deleteTarget.id));
    setDeleteTarget(null);
    showToast("Sticky note deleted.", "info");
  };

  const handleCopy = (note: StickyNote) => {
    const text = note.title.trim()
      ? `${note.title.trim()}\n\n${note.content.trim()}`
      : note.content.trim();
    void navigator.clipboard?.writeText(text);
    setCopiedId(note.id);
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === note.id ? null : curr));
    }, 1800);
  };

  const handleExportMarkdown = () => {
    if (notes.length === 0) return;
    const md = formatStickyNotesMarkdown(notes);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "sticky-notes.md";
    link.click();
    URL.revokeObjectURL(url);
    showToast("Exported sticky notes as Markdown.", "success");
  };

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notes
      .filter((note) => {
        if (pinnedOnly && !note.pinned) return false;
        if (colorFilter !== "all" && note.color !== colorFilter) return false;
        if (!q) return true;
        return (
          note.title.toLowerCase().includes(q) ||
          note.content.toLowerCase().includes(q) ||
          note.tag.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [notes, searchQuery, colorFilter, pinnedOnly]);

  const pinnedNotes = useMemo(
    () => filteredNotes.filter((n) => n.pinned),
    [filteredNotes]
  );
  const regularNotes = useMemo(
    () => filteredNotes.filter((n) => !n.pinned),
    [filteredNotes]
  );
  const totalPinned = useMemo(() => notes.filter((n) => n.pinned).length, [notes]);
  const hasFilters = Boolean(searchQuery.trim() || colorFilter !== "all" || pinnedOnly);
  const composerStyles = getToneStyles(draftColor);

  return (
    <div className="space-y-6" data-testid="sticky-notes-view">
      <PageHeader
        title="Sticky Notes"
        description="Pin quick research reminders, quotes, hypotheses, and reading notes locally on this device."
        actions={
          <div className="flex items-center gap-2">
            {notes.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExportMarkdown}
                className="gap-1.5"
              >
                <Download className="w-4 h-4" strokeWidth={1.5} />
                <span>Export MD</span>
              </Button>
            )}
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => openComposer()}
              className="gap-1.5"
            >
              <Plus className="w-4 h-4" strokeWidth={1.5} />
              <span>New note</span>
            </Button>
          </div>
        }
      />

      {/* Lightweight Utility & Filter Bar */}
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
            placeholder="Search notes or tags"
            aria-label="Search sticky notes"
            className="w-full rounded-lg border border-border bg-surface-muted/50 pl-9 pr-8 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none focus:border-ring/60 focus:ring-2 focus:ring-ring/25 transition-[border-color,box-shadow,background-color]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear note search"
              className="absolute right-2.5 p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Recessed Color Filter Swatch Tray */}
          <div
            role="group"
            aria-label="Filter by note color"
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-muted/50 px-1.5 py-1"
          >
            <button
              type="button"
              aria-pressed={colorFilter === "all"}
              onClick={() => setColorFilter("all")}
              className={`px-2 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                colorFilter === "all"
                  ? "bg-background text-foreground shadow-xs border border-border/80"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              All
            </button>
            <span className="h-3 w-px bg-border" aria-hidden="true" />
            <div className="flex items-center gap-1.5 pr-1">
              {STICKY_NOTE_TONES.map((tone) => {
                const active = colorFilter === tone.id;
                return (
                  <Tooltip key={tone.id} content={tone.label} side="top">
                    <button
                      type="button"
                      aria-label={`Filter ${tone.label} notes`}
                      aria-pressed={active}
                      onClick={() => setColorFilter(active ? "all" : tone.id)}
                      style={{ backgroundColor: tone.tokenVar }}
                      className={`w-3.5 h-3.5 rounded-full flex items-center justify-center transition-transform duration-150 cursor-pointer active:scale-[0.9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                        active
                          ? "ring-2 ring-foreground ring-offset-1 ring-offset-background scale-105"
                          : "opacity-75 hover:opacity-100"
                      }`}
                    >
                      {active && (
                        <Check className="w-2 h-2 text-background" strokeWidth={3} />
                      )}
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            aria-pressed={pinnedOnly}
            onClick={() => setPinnedOnly((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
              pinnedOnly
                ? "bg-primary/10 border-primary/40 text-primary"
                : "border-border bg-surface-muted/50 text-muted-foreground hover:text-foreground"
            }`}
          >
            <Pin className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Pinned</span>
          </button>

          <span className="pl-1 text-[11px] font-mono text-muted-foreground tabular-nums">
            {notes.length} {notes.length === 1 ? "note" : "notes"}
            {totalPinned > 0 ? ` · ${totalPinned} pinned` : ""}
          </span>
        </div>
      </div>

      {/* Note Composer (centered when empty, flush-aligned with board when notes exist) */}
      {isComposerOpen && (
        <div className={notes.length === 0 ? "max-w-2xl mx-auto space-y-3 pt-2" : "w-full space-y-3"}>
          <motion.form
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: -6, scale: 0.99 }
            }
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{
              duration: prefersReducedMotion ? 0.14 : 0.2,
              ease: motionEase.out,
            }}
            onSubmit={(e) => {
              e.preventDefault();
              handleSaveDraft();
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                handleSaveDraft();
              } else if (e.key === "Escape") {
                resetComposer();
              }
            }}
            style={{
              backgroundColor: composerStyles.backgroundColor,
              borderColor: composerStyles.borderColor,
            }}
            className="rounded-2xl border overflow-hidden shadow-md dark:shadow-[0_1px_0_0_rgba(255,255,255,0.04)_inset,0_18px_40px_-24px_rgba(0,0,0,0.9)] transition-[border-color,background-color] duration-150 focus-within:ring-2 focus-within:ring-ring/35"
          >
            <div
              aria-hidden="true"
              style={{ backgroundColor: composerStyles.accentColor }}
              className="h-[2px] w-full opacity-90"
            />
            <div className="p-5 space-y-3">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder="Title (optional)"
                  aria-label="New note title"
                  className="flex-1 min-w-0 bg-transparent text-[15px] font-semibold tracking-tight text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus-visible:outline-none"
                />
                <Tooltip content={draftPinned ? "Unpin note" : "Pin note"} side="top">
                  <button
                    type="button"
                    onClick={() => setDraftPinned((v) => !v)}
                    aria-label={draftPinned ? "Unpin new note" : "Pin new note"}
                    aria-pressed={draftPinned}
                    className={`p-1.5 rounded-lg transition-[background-color,color,transform] duration-150 active:scale-[0.95] cursor-pointer ${
                      draftPinned
                        ? "bg-primary/15 text-primary"
                        : "text-muted-foreground hover:text-foreground hover:bg-background/50"
                    }`}
                  >
                    <Pin
                      className={`w-4 h-4 ${draftPinned ? "fill-current" : ""}`}
                      strokeWidth={1.5}
                    />
                  </button>
                </Tooltip>
              </div>

              <AutoResizeTextarea
                textareaRef={composerBodyRef}
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
                placeholder="Write a quick note, excerpt, or research reminder..."
                aria-label="New note content"
                minRows={4}
                className="w-full min-h-[104px] bg-transparent text-[13px] sm:text-[14px] leading-[1.65] text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus-visible:outline-none"
              />

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3.5 border-t border-border/45">
                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Recessed Color Picker Tray */}
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-border/45 bg-background/35 px-2 py-1">
                    {STICKY_NOTE_TONES.map((tone) => {
                      const active = draftColor === tone.id;
                      return (
                        <Tooltip key={tone.id} content={tone.label} side="top">
                          <button
                            type="button"
                            aria-label={`Select ${tone.label} color`}
                            aria-pressed={active}
                            onClick={() => setDraftColor(tone.id)}
                            style={{ backgroundColor: tone.tokenVar }}
                            className={`w-4 h-4 rounded-full flex items-center justify-center transition-transform duration-150 cursor-pointer active:scale-[0.9] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                              active
                                ? "ring-2 ring-foreground ring-offset-1 ring-offset-card scale-105"
                                : "opacity-75 hover:opacity-100"
                            }`}
                          >
                            {active && (
                              <Check
                                className="w-2.5 h-2.5 text-background"
                                strokeWidth={3}
                              />
                            )}
                          </button>
                        </Tooltip>
                      );
                    })}
                  </div>

                  {/* Soft Tag Pill Input */}
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-border/45 bg-background/35 px-2.5 py-1 transition-colors focus-within:border-ring/50 focus-within:bg-background/55">
                    <Tag className="w-3 h-3 text-muted-foreground/80" strokeWidth={1.5} />
                    <input
                      type="text"
                      value={draftTag}
                      onChange={(e) => setDraftTag(e.target.value)}
                      placeholder="Add tag"
                      aria-label="New note tag"
                      maxLength={24}
                      className="w-20 bg-transparent text-[11px] font-medium text-foreground placeholder:text-muted-foreground/65 focus:outline-none focus-visible:outline-none"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-muted-foreground/85 mr-1">
                    <kbd className="rounded border border-border/60 bg-background/45 px-1.5 py-0.5 font-mono text-[10px]">
                      Ctrl
                    </kbd>
                    <span className="opacity-60">+</span>
                    <kbd className="rounded border border-border/60 bg-background/45 px-1.5 py-0.5 font-mono text-[10px]">
                      Enter
                    </kbd>
                  </span>
                  <Button type="button" variant="ghost" size="sm" onClick={resetComposer}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" size="sm">
                    Save note
                  </Button>
                </div>
              </div>
            </div>
          </motion.form>

          {/* Compact Template Starters beneath Composer when empty */}
          {notes.length === 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <span className="text-[11px] text-muted-foreground/80">Templates:</span>
              {NOTE_TEMPLATES.map((tpl) => {
                const tplTone = STICKY_NOTE_TONES.find((t) => t.id === tpl.color);
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => openComposer(tpl)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-surface-muted/40 px-2.5 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground hover:border-border transition-colors cursor-pointer"
                  >
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: tplTone?.tokenVar }}
                      className="w-2 h-2 rounded-full"
                    />
                    <span>{tpl.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Flush-Aligned Quick-Capture Bar when composer is closed and notes exist */}
      {!isComposerOpen && notes.length > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-muted/40 px-4 py-2.5 transition-[border-color,background-color,box-shadow] duration-150 hover:border-ring/40 hover:bg-surface-muted/60 focus-within:border-ring/50 focus-within:ring-2 focus-within:ring-ring/35">
          <button
            type="button"
            onClick={() => openComposer()}
            className="flex flex-1 items-center gap-2.5 text-left text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer focus-visible:outline-none"
          >
            <Plus className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.5} />
            <span>Take a quick note...</span>
          </button>
          <div className="hidden sm:flex items-center gap-2 pl-3 border-l border-border/60 shrink-0">
            <span className="text-[11px] text-muted-foreground/75">Quick add</span>
            <div className="flex items-center gap-1.5">
              {STICKY_NOTE_TONES.slice(1, 5).map((tone) => (
                <Tooltip key={tone.id} content={`New ${tone.label.toLowerCase()} note`} side="top">
                  <button
                    type="button"
                    aria-label={`Quick ${tone.label} note`}
                    onClick={() => openComposer({ color: tone.id })}
                    style={{ backgroundColor: tone.tokenVar }}
                    className="w-3 h-3 rounded-full opacity-75 hover:opacity-100 hover:scale-110 transition-[opacity,transform] duration-150 cursor-pointer"
                  />
                </Tooltip>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Notes Board / Empty State */}
      {filteredNotes.length === 0 ? (
        isComposerOpen && notes.length === 0 ? null : hasFilters ? (
          <div className="flex flex-col items-center justify-center text-center py-16 px-6 rounded-2xl border border-border/70 bg-card/30 space-y-3">
            <div className="w-10 h-10 rounded-full bg-muted text-muted-foreground flex items-center justify-center">
              <Search className="w-4 h-4" strokeWidth={1.5} />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-foreground tracking-tight">
                No matching sticky notes
              </h3>
              <p className="text-xs text-muted-foreground max-w-sm leading-relaxed">
                Try clearing your search term, color swatch, or pinned filter.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setSearchQuery("");
                setColorFilter("all");
                setPinnedOnly(false);
              }}
            >
              Clear filters
            </Button>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center text-center py-16 px-6 rounded-2xl border border-border/60 bg-card/25 space-y-5">
            <EmptyNoteFan />
            <div className="space-y-1.5">
              <h3 className="text-base font-semibold text-foreground tracking-tight">
                No sticky notes yet
              </h3>
              <p className="text-xs sm:text-sm text-muted-foreground max-w-md leading-relaxed">
                Capture quick quotes, hypotheses, methodology reminders, and links without leaving your workspace.
              </p>
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => openComposer()}
              className="gap-1.5"
            >
              <Plus className="w-4 h-4" strokeWidth={1.5} />
              <span>Create first note</span>
            </Button>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {NOTE_TEMPLATES.map((tpl) => {
                const tplTone = STICKY_NOTE_TONES.find((t) => t.id === tpl.color);
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => openComposer(tpl)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-surface-muted/45 px-3 py-1 text-[11px] font-medium text-muted-foreground hover:text-foreground hover:border-border hover:bg-surface-muted transition-colors cursor-pointer"
                  >
                    <span
                      aria-hidden="true"
                      style={{ backgroundColor: tplTone?.tokenVar }}
                      className="w-2 h-2 rounded-full"
                    />
                    <span>{tpl.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )
      ) : (
        <div className="space-y-7">
          {pinnedNotes.length > 0 && (
            <section className="space-y-3" aria-label="Pinned notes">
              <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <Pin className="w-3.5 h-3.5 text-primary" strokeWidth={1.5} />
                <span>Pinned</span>
                <span className="font-mono text-[11px] tabular-nums">
                  ({pinnedNotes.length})
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
                <AnimatePresence>
                  {pinnedNotes.map((note, idx) => (
                    <StickyNoteCard
                      key={note.id}
                      note={note}
                      index={idx}
                      prefersReducedMotion={prefersReducedMotion}
                      onUpdate={handleUpdateNote}
                      onTogglePin={handleTogglePin}
                      onDuplicate={handleDuplicate}
                      onRequestDelete={handleRequestDelete}
                      onCopy={handleCopy}
                      isCopied={copiedId === note.id}
                    />
                  ))}
                </AnimatePresence>
              </div>
            </section>
          )}

          {regularNotes.length > 0 && (
            <section className="space-y-3" aria-label="Other notes">
              {pinnedNotes.length > 0 && (
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <StickyNoteIcon className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>Notes</span>
                  <span className="font-mono text-[11px] tabular-nums">
                    ({regularNotes.length})
                  </span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
                <AnimatePresence>
                  {regularNotes.map((note, idx) => (
                    <StickyNoteCard
                      key={note.id}
                      note={note}
                      index={idx}
                      prefersReducedMotion={prefersReducedMotion}
                      onUpdate={handleUpdateNote}
                      onTogglePin={handleTogglePin}
                      onDuplicate={handleDuplicate}
                      onRequestDelete={handleRequestDelete}
                      onCopy={handleCopy}
                      isCopied={copiedId === note.id}
                    />
                  ))}
                </AnimatePresence>
              </div>
            </section>
          )}
        </div>
      )}

      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Delete sticky note?"
        message={`Delete "${deleteTarget?.title.trim() || "Untitled note"}"? This removes the note from local storage.`}
        confirmLabel="Delete note"
        isDestructive={true}
      />
    </div>
  );
};

export default StickyNotesView;
