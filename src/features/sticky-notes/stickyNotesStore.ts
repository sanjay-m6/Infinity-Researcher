export type StickyNoteColor =
  | "neutral"
  | "amber"
  | "sky"
  | "emerald"
  | "rose"
  | "violet";

export interface StickyNote {
  id: string;
  title: string;
  content: string;
  color: StickyNoteColor;
  pinned: boolean;
  tag: string;
  createdAt: string;
  updatedAt: string;
}

export interface StickyNoteToneMeta {
  id: StickyNoteColor;
  label: string;
  tokenVar: string;
  tintPercent: number;
  borderPercent: number;
}

export const STICKY_NOTE_TONES: StickyNoteToneMeta[] = [
  {
    id: "neutral",
    label: "Neutral",
    tokenVar: "var(--muted-foreground)",
    tintPercent: 0,
    borderPercent: 0,
  },
  {
    id: "amber",
    label: "Amber",
    tokenVar: "var(--warning)",
    tintPercent: 9,
    borderPercent: 32,
  },
  {
    id: "sky",
    label: "Sky",
    tokenVar: "var(--info)",
    tintPercent: 9,
    borderPercent: 32,
  },
  {
    id: "emerald",
    label: "Emerald",
    tokenVar: "var(--success)",
    tintPercent: 9,
    borderPercent: 32,
  },
  {
    id: "rose",
    label: "Rose",
    tokenVar: "var(--destructive)",
    tintPercent: 8,
    borderPercent: 30,
  },
  {
    id: "violet",
    label: "Accent",
    tokenVar: "var(--primary)",
    tintPercent: 9,
    borderPercent: 32,
  },
];

export const STORAGE_KEY = "infinity_sticky_notes_v1";

type Listener = (notes: StickyNote[]) => void;

const listeners = new Set<Listener>();
let counter = 0;

function nextNoteId(): string {
  counter += 1;
  return `note_${Date.now().toString(36)}_${counter}`;
}

export function getToneStyles(color: StickyNoteColor): {
  backgroundColor: string;
  borderColor: string;
  accentColor: string;
} {
  const tone = STICKY_NOTE_TONES.find((t) => t.id === color) ?? STICKY_NOTE_TONES[0];
  if (tone.id === "neutral") {
    return {
      backgroundColor: "var(--card)",
      borderColor: "var(--border)",
      accentColor: "var(--muted-foreground)",
    };
  }
  return {
    backgroundColor: `color-mix(in srgb, ${tone.tokenVar} ${tone.tintPercent}%, var(--card))`,
    borderColor: `color-mix(in srgb, ${tone.tokenVar} ${tone.borderPercent}%, var(--border))`,
    accentColor: tone.tokenVar,
  };
}

export function loadStickyNotes(): StickyNote[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StickyNote =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as StickyNote).id === "string" &&
        typeof (item as StickyNote).title === "string" &&
        typeof (item as StickyNote).content === "string"
    );
  } catch {
    return [];
  }
}

export function saveStickyNotes(notes: StickyNote[]): void {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }
  for (const listener of listeners) {
    listener(notes);
  }
}

export function subscribeStickyNotes(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getStickyNotesCount(): number {
  return loadStickyNotes().length;
}

export function createStickyNoteRecord(input: {
  title?: string;
  content?: string;
  color?: StickyNoteColor;
  pinned?: boolean;
  tag?: string;
}): StickyNote {
  const now = new Date().toISOString();
  return {
    id: nextNoteId(),
    title: input.title ?? "",
    content: input.content ?? "",
    color: input.color ?? "amber",
    pinned: Boolean(input.pinned),
    tag: (input.tag ?? "").trim(),
    createdAt: now,
    updatedAt: now,
  };
}

export function duplicateStickyNoteRecord(source: StickyNote): StickyNote {
  const now = new Date().toISOString();
  return {
    ...source,
    id: nextNoteId(),
    title: source.title ? `${source.title} (copy)` : "",
    pinned: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function formatStickyNotesMarkdown(notes: StickyNote[]): string {
  const sorted = [...notes].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
  const lines = ["# Sticky Notes", ""];
  for (const note of sorted) {
    const heading = note.title.trim() || "Untitled note";
    const meta = [
      note.pinned ? "Pinned" : null,
      note.tag ? `#${note.tag}` : null,
      note.color !== "neutral" ? note.color : null,
    ]
      .filter(Boolean)
      .join(" · ");
    lines.push(`## ${heading}${meta ? ` (${meta})` : ""}`);
    if (note.content.trim()) {
      lines.push(note.content.trim());
    }
    lines.push("");
  }
  return lines.join("\n").trim() + "\n";
}
