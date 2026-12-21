import { describe, it, expect, vi, afterEach } from "vitest";
import { render, act } from "@testing-library/react";
import { TopBarLoader } from "../components/layout/TopBarLoader";

describe("TopBarLoader (Dual-Segment Material Indeterminate)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays unmounted when idle on initial render", () => {
    render(<TopBarLoader active={false} routeKey="dashboard" />);
    expect(document.querySelector("[data-slot='top-bar-loader']")).not.toBeInTheDocument();
  });

  it("mounts with both chasing segments while active is true and unmounts after fade-out", () => {
    vi.useFakeTimers();
    const { rerender } = render(<TopBarLoader active={true} routeKey="dashboard" />);

    const loader = document.querySelector("[data-slot='top-bar-loader']");
    expect(loader).toBeInTheDocument();
    expect(loader).toHaveAttribute("data-active", "true");
    expect(loader?.querySelector(".top-bar-loader-seg-1")).toBeInTheDocument();
    expect(loader?.querySelector(".top-bar-loader-seg-2")).toBeInTheDocument();

    rerender(<TopBarLoader active={false} routeKey="dashboard" />);
    expect(document.querySelector("[data-slot='top-bar-loader']")).toHaveAttribute(
      "data-active",
      "false"
    );

    act(() => {
      vi.advanceTimersByTime(220);
    });
    expect(document.querySelector("[data-slot='top-bar-loader']")).not.toBeInTheDocument();
  });

  it("pulses briefly on route changes and clears after pulse + fade-out", () => {
    vi.useFakeTimers();
    const { rerender } = render(<TopBarLoader active={false} routeKey="dashboard" />);
    expect(document.querySelector("[data-slot='top-bar-loader']")).not.toBeInTheDocument();

    rerender(<TopBarLoader active={false} routeKey="library" />);
    expect(document.querySelector("[data-slot='top-bar-loader']")).toHaveAttribute(
      "data-active",
      "true"
    );

    act(() => {
      vi.advanceTimersByTime(720);
    });
    expect(document.querySelector("[data-slot='top-bar-loader']")).toHaveAttribute(
      "data-active",
      "false"
    );

    act(() => {
      vi.advanceTimersByTime(220);
    });
    expect(document.querySelector("[data-slot='top-bar-loader']")).not.toBeInTheDocument();
  });
});
