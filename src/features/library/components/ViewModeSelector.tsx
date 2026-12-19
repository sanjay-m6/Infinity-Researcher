import React from "react";
import { LayoutGrid, List, AlignJustify } from "lucide-react";
import { LibraryViewMode } from "../types";

interface ViewModeSelectorProps {
  currentMode: LibraryViewMode;
  onChange: (mode: LibraryViewMode) => void;
}

export const ViewModeSelector: React.FC<ViewModeSelectorProps> = ({
  currentMode,
  onChange,
}) => {
  return (
    <div
      role="group"
      aria-label="Library view layout"
      className="inline-flex items-center p-1 rounded-lg border border-border bg-surface-muted text-muted-foreground"
    >
      <button
        type="button"
        title="Table View"
        aria-label="Table View"
        aria-pressed={currentMode === "table"}
        onClick={() => onChange("table")}
        className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
          currentMode === "table"
            ? "bg-card text-primary shadow-xs font-semibold"
            : "hover:text-foreground"
        }`}
      >
        <List className="w-4 h-4" strokeWidth={1.5} />
        <span className="hidden sm:inline">Table</span>
      </button>

      <button
        type="button"
        title="Grid View"
        aria-label="Grid View"
        aria-pressed={currentMode === "grid"}
        onClick={() => onChange("grid")}
        className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
          currentMode === "grid"
            ? "bg-card text-primary shadow-xs font-semibold"
            : "hover:text-foreground"
        }`}
      >
        <LayoutGrid className="w-4 h-4" strokeWidth={1.5} />
        <span className="hidden sm:inline">Grid</span>
      </button>

      <button
        type="button"
        title="Compact View"
        aria-label="Compact View"
        aria-pressed={currentMode === "compact"}
        onClick={() => onChange("compact")}
        className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
          currentMode === "compact"
            ? "bg-card text-primary shadow-xs font-semibold"
            : "hover:text-foreground"
        }`}
      >
        <AlignJustify className="w-4 h-4" strokeWidth={1.5} />
        <span className="hidden sm:inline">Compact</span>
      </button>
    </div>
  );
};
