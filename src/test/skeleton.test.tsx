import { describe, it, expect, vi, afterEach } from "vitest";
import { render, act } from "@testing-library/react";
import {
  Skeleton,
  DelayedSkeleton,
  PaperCardSkeleton,
  TextSkeleton,
  AvatarSkeleton,
  CardSkeleton,
  TableSkeleton,
  PdfDocumentSkeleton,
  DashboardSkeleton,
  LibrarySkeleton,
  ProjectsSkeleton,
} from "@/components/ui/Skeleton";

describe("Skeleton Component", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders with default shimmer styling and data-slot attribute", () => {
    const { container } = render(<Skeleton className="h-4 w-32" />);
    const el = container.querySelector('[data-slot="skeleton"]');
    expect(el).not.toBeNull();
    expect(el).toHaveClass("skeleton-shimmer");
    expect(el).toHaveClass("h-4");
    expect(el).toHaveClass("w-32");
  });

  it("defers rendering in DelayedSkeleton until delayMs elapses", () => {
    vi.useFakeTimers();
    const { container } = render(
      <DelayedSkeleton delayMs={150}>
        <Skeleton className="h-4 w-24" />
      </DelayedSkeleton>
    );
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull();
  });

  it("renders paper card skeleton with custom count", () => {
    render(<PaperCardSkeleton count={3} />);
    const allSkeletons = document.querySelectorAll('[data-slot="skeleton-paper-card"]');
    expect(allSkeletons.length).toBe(3);
  });

  it("renders multi-line text skeleton with ragged last line", () => {
    const { container } = render(<TextSkeleton lines={4} lastLineWidth="50%" />);
    const skeletons = container.querySelectorAll('[data-slot="skeleton"]');
    expect(skeletons.length).toBe(4);
    expect((skeletons[3] as HTMLElement).style.width).toBe("50%");
  });

  it("renders avatar skeleton", () => {
    const { container } = render(<AvatarSkeleton />);
    const skeletons = container.querySelectorAll('[data-slot="skeleton"]');
    expect(skeletons.length).toBe(3); // 1 circle avatar + 2 text lines
  });

  it("renders card skeleton with media", () => {
    const { container } = render(<CardSkeleton hasMedia={true} lines={3} />);
    const card = container.querySelector('[data-slot="skeleton-card"]');
    expect(card).not.toBeNull();
    const skeletons = container.querySelectorAll('[data-slot="skeleton"]');
    // 1 media + 2 title + 3 lines + 2 footer pills = 8 skeletons
    expect(skeletons.length).toBe(8);
  });

  it("renders table skeleton with given rows and cols", () => {
    const { container } = render(<TableSkeleton rows={3} cols={4} />);
    const table = container.querySelector('[data-slot="skeleton-table"]');
    expect(table).not.toBeNull();
    // 4 header cols + (3 rows * 4 cols) = 16 skeletons
    const skeletons = container.querySelectorAll('[data-slot="skeleton"]');
    expect(skeletons.length).toBe(16);
  });

  it("renders academic PDF document skeleton with realistic 2-column layout and overlay", () => {
    const { container } = render(
      <PdfDocumentSkeleton
        showOverlay={true}
        overlayContent={<div data-testid="test-overlay">Loading...</div>}
      />
    );
    const docSlot = container.querySelector('[data-slot="skeleton-pdf-document"]');
    expect(docSlot).not.toBeNull();
    const overlay = container.querySelector('[data-testid="test-overlay"]');
    expect(overlay).not.toBeNull();
    const skeletons = container.querySelectorAll('[data-slot="skeleton"]');
    expect(skeletons.length).toBeGreaterThan(15);
  });

  it("renders matched dashboard, library, and projects skeletons", () => {
    const { container, rerender } = render(<DashboardSkeleton />);
    expect(container.querySelector('[data-slot="skeleton-dashboard"]')).not.toBeNull();

    rerender(<LibrarySkeleton mode="grid" />);
    expect(container.querySelector('[data-slot="skeleton-library"]')).toHaveAttribute(
      "data-mode",
      "grid"
    );
    rerender(<LibrarySkeleton mode="compact" />);
    expect(container.querySelector('[data-slot="skeleton-library"]')).toHaveAttribute(
      "data-mode",
      "compact"
    );
    rerender(<LibrarySkeleton mode="table" />);
    expect(container.querySelector('[data-slot="skeleton-library"]')).toHaveAttribute(
      "data-mode",
      "table"
    );

    rerender(<ProjectsSkeleton mode="list" />);
    expect(container.querySelector('[data-slot="skeleton-projects"]')).toHaveAttribute(
      "data-mode",
      "list"
    );
    rerender(<ProjectsSkeleton mode="grid" />);
    expect(container.querySelector('[data-slot="skeleton-projects"]')).toHaveAttribute(
      "data-mode",
      "grid"
    );
  });
});
