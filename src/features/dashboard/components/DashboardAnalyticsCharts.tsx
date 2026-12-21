import React, { useState, useMemo } from "react";
import { motion, AnimatePresence } from "motion/react";
import { BarChart3, TrendingUp, PieChart, Info, Layers } from "lucide-react";
import { AppIcon } from "../../../components/icons/AppIcon";
import { Badge } from "../../../components/ui/Badge";
import { Paper } from "../../../types/domain";
import { motionEase } from "../../../lib/animations/tokens";
import { useReducedMotionPreference } from "../../../hooks/use-reduced-motion-preference";

interface DashboardAnalyticsChartsProps {
  papers: Paper[];
  onSelectPaper?: (paperId: string) => void;
}

type ChartTab = "all" | "topics" | "timeline" | "reading";

export const DashboardAnalyticsCharts: React.FC<DashboardAnalyticsChartsProps> = ({
  papers,
  onSelectPaper,
}) => {
  // Default to "all" so all three analytics sections render side-by-side in one view
  const [activeTab, setActiveTab] = useState<ChartTab>("all");
  const [hoveredItem, setHoveredItem] = useState<string | null>(null);
  const prefersReducedMotion = useReducedMotionPreference();

  // 1. Topic & Domain Distribution Analysis
  const topicData = useMemo(() => {
    if (!papers || papers.length === 0) {
      return [];
    }

    const domainMap: Record<string, { count: number; papers: Paper[] }> = {};

    papers.forEach((p) => {
      let domain = "General Research";
      const titleLower = (p.title + " " + (p.venue || "")).toLowerCase();

      if (
        titleLower.includes("neural") ||
        titleLower.includes("learning") ||
        titleLower.includes("transformer") ||
        titleLower.includes("llm")
      ) {
        domain = "Neural Networks & Machine Learning";
      } else if (
        titleLower.includes("climatic") ||
        titleLower.includes("climate") ||
        titleLower.includes("weather") ||
        titleLower.includes("chad")
      ) {
        domain = "Climatic & Environmental Sciences";
      } else if (
        titleLower.includes("renewable") ||
        titleLower.includes("energy") ||
        titleLower.includes("forecasting")
      ) {
        domain = "Renewable Energy & Systems";
      } else if (p.venue && p.venue.trim().length > 0) {
        domain = `Domain • ${p.venue.trim()}`;
      } else if (p.tags && p.tags.length > 0) {
        domain = `Topic • ${p.tags[0]}`;
      }

      if (!domainMap[domain]) {
        domainMap[domain] = { count: 0, papers: [] };
      }
      domainMap[domain].count += 1;
      domainMap[domain].papers.push(p);
    });

    const total = papers.length;
    const sorted = Object.entries(domainMap)
      .map(([label, data]) => ({
        label,
        count: data.count,
        pct: Math.round((data.count / total) * 100),
        papers: data.papers,
      }))
      .sort((a, b) => b.count - a.count);

    return sorted;
  }, [papers]);

  // 2. Publication Timeline & Citation Velocity Analysis
  const timelineData = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const years = [
      currentYear - 4,
      currentYear - 3,
      currentYear - 2,
      currentYear - 1,
      currentYear,
    ];
    const yearStats: Record<number, { count: number; citations: number }> = {};

    years.forEach((yr) => {
      yearStats[yr] = { count: 0, citations: 0 };
    });

    if (papers && papers.length > 0) {
      papers.forEach((p) => {
        const yr =
          p.year ||
          (p.publicationDate ? new Date(p.publicationDate).getFullYear() : null);
        if (yr && yearStats[yr]) {
          yearStats[yr].count += 1;
          yearStats[yr].citations += p.citationCount || 0;
        } else if (yr && yr >= currentYear - 4) {
          if (!yearStats[yr]) yearStats[yr] = { count: 0, citations: 0 };
          yearStats[yr].count += 1;
          yearStats[yr].citations += p.citationCount || 0;
        }
      });
    }

    const items = Object.entries(yearStats)
      .map(([yearStr, stats]) => ({
        year: Number(yearStr),
        count: stats.count,
        citations: stats.citations,
      }))
      .sort((a, b) => a.year - b.year);

    const maxCount = Math.max(...items.map((i) => i.count), 1);
    const totalCitations = items.reduce((acc, i) => acc + i.citations, 0);

    return { items, maxCount, totalCitations };
  }, [papers]);

  // 3. Reading Progress & Corpus Synthesis
  const readingData = useMemo(() => {
    const total = papers.length;
    if (total === 0) {
      return {
        completed: 0,
        reading: 0,
        unread: 0,
        openAccess: 0,
        completionRate: 0,
      };
    }

    let completed = 0;
    let reading = 0;
    let unread = 0;
    let openAccess = 0;

    papers.forEach((p) => {
      const status = (p.readingStatus || "").toLowerCase();
      if (status === "completed" || status === "read" || status === "synthesized") {
        completed += 1;
      } else if (
        status === "reading" ||
        status === "in_review" ||
        status === "in_progress"
      ) {
        reading += 1;
      } else {
        unread += 1;
      }

      if (p.accessStatus === "open_access") {
        openAccess += 1;
      }
    });

    const completionRate = Math.round((completed / total) * 100);

    return { completed, reading, unread, openAccess, completionRate };
  }, [papers]);

  // Render Component for Topic Bars
  const renderTopicBars = (compact = false) => {
    if (topicData.length === 0) {
      return (
        <div className="py-6 text-center text-xs text-muted-foreground">
          No library papers yet. Discover or import papers to view topic distribution.
        </div>
      );
    }

    return (
      <div className="space-y-3">
        {topicData.slice(0, compact ? 4 : 6).map((topic, idx) => (
        <div
          key={topic.label}
          onMouseEnter={() => setHoveredItem(topic.label)}
          onMouseLeave={() => setHoveredItem(null)}
          className="group relative"
        >
          <div className="flex items-center justify-between text-xs mb-1">
            <span
              className="font-medium text-foreground truncate pr-2 max-w-[70%]"
              title={topic.label}
            >
              {topic.label}
            </span>
            <div className="flex items-center gap-1.5 text-muted-foreground font-mono text-[11px] tabular-nums">
              <span>
                {topic.count} {topic.count === 1 ? "item" : "items"}
              </span>
              <span className="font-semibold">{topic.pct}%</span>
            </div>
          </div>
          {/* Bar Track */}
          <div className="h-2 rounded-full bg-muted overflow-hidden relative">
            <motion.div
              initial={prefersReducedMotion ? false : { scaleX: 0 }}
              animate={{ scaleX: Math.max(topic.pct, 4) / 100 }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : {
                      duration: 0.26,
                      delay: Math.min(idx * 0.035, 0.14),
                      ease: motionEase.out,
                    }
              }
              className={`h-full w-full origin-left transition-colors ${
                idx === 0
                  ? "bg-primary"
                  : idx === 1
                    ? "bg-foreground/50"
                    : idx === 2
                      ? "bg-foreground/30"
                      : "bg-muted-foreground/35"
              }`}
            />
          </div>

          {/* Hover details if matching papers exist */}
          {hoveredItem === topic.label && topic.papers && topic.papers.length > 0 && (
            <div className="absolute left-0 bottom-full mb-2 z-20 w-72 p-3 rounded-lg bg-popover text-popover-foreground text-xs shadow-md border border-border pointer-events-auto origin-bottom-left motion-enter-popover">
              <div className="font-semibold text-foreground text-[11px] mb-1 tabular-nums">
                Matching literature ({topic.papers.length})
              </div>
              <ul className="space-y-1 text-[11px] text-muted-foreground">
                {topic.papers.slice(0, 3).map((p) => (
                  <li
                    key={p.id}
                    onClick={() => onSelectPaper?.(p.id)}
                    className="truncate list-disc list-inside cursor-pointer hover:text-foreground hover:underline transition-colors"
                  >
                    {p.title}
                  </li>
                ))}
                {topic.papers.length > 3 && (
                  <li className="text-[11px] text-muted-foreground tabular-nums">
                    + {topic.papers.length - 3} more in library
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>
      ))}

      {papers.length < 2 && (
        <div className="pt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <AppIcon icon={Info} size="xs" />
          <span>Automatic topic clustering expands as library grows</span>
        </div>
      )}
      </div>
    );
  };

  // Render Component for Timeline
  const renderTimeline = (compact = false) => (
    <div className="space-y-3">
      <div
        className={`flex items-end justify-between gap-2 px-1 border-b border-border-subtle pb-1 ${compact ? "h-24 pt-2" : "h-32 pt-4 px-2"}`}
      >
        {timelineData.items.map((item, idx) => {
          const heightPercent =
            timelineData.maxCount > 0
              ? Math.max(
                  Math.round((item.count / timelineData.maxCount) * 100),
                  item.count > 0 ? 15 : 4
                )
              : 4;

          return (
            <div
              key={item.year}
              onMouseEnter={() => setHoveredItem(`year-${item.year}`)}
              onMouseLeave={() => setHoveredItem(null)}
              className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end group relative cursor-default"
            >
              {hoveredItem === `year-${item.year}` && (
                <div className="absolute bottom-full mb-2 z-20 p-2 rounded-lg bg-popover text-popover-foreground text-[11px] shadow-md border border-border whitespace-nowrap pointer-events-none tabular-nums">
                  <div className="font-semibold text-foreground">{item.year} cohort</div>
                  <div>{item.count} items indexed</div>
                  <div>{item.citations.toLocaleString()} citations</div>
                </div>
              )}

              <span className="text-[11px] font-mono text-muted-foreground tabular-nums">
                {item.count > 0 ? `${item.count}` : "-"}
              </span>

              <div className="w-full max-w-[32px] bg-muted rounded-t-md h-full max-h-[75px] flex items-end overflow-hidden">
                <motion.div
                  initial={prefersReducedMotion ? false : { scaleY: 0 }}
                  animate={{ scaleY: heightPercent / 100 }}
                  transition={
                    prefersReducedMotion
                      ? { duration: 0 }
                      : {
                          duration: 0.26,
                          delay: Math.min(idx * 0.035, 0.14),
                          ease: motionEase.out,
                        }
                  }
                  className={`w-full h-full origin-bottom rounded-t-md ${
                    item.count > 0
                      ? "bg-primary group-hover:bg-primary-hover transition-colors"
                      : "bg-transparent"
                  }`}
                />
              </div>

              <span className="text-[11px] font-mono text-muted-foreground tabular-nums">
                {item.year}
              </span>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between pt-1 text-[11px] text-muted-foreground tabular-nums">
        <span>
          Citations:{" "}
          <strong className="text-foreground font-mono font-medium tabular-nums">
            {timelineData.totalCitations.toLocaleString()}
          </strong>
        </span>
        <span className="font-mono text-[11px]">
          {new Date().getFullYear()}:{" "}
          {timelineData.items[timelineData.items.length - 1]?.count || 0} items
        </span>
      </div>
    </div>
  );

  // Render Component for Reading Progress
  const renderReadingProgress = (compact = false) => (
    <div
      className={`items-center ${compact ? "space-y-3" : "grid grid-cols-1 md:grid-cols-3 gap-4"}`}
    >
      {/* Radial Gauge */}
      <div className="flex items-center justify-center p-1">
        <div
          className={`relative flex items-center justify-center ${compact ? "w-20 h-20" : "w-28 h-28"}`}
        >
          <svg className="w-full h-full transform -rotate-90" viewBox="0 0 100 100">
            <circle
              cx="50"
              cy="50"
              r="40"
              className="stroke-muted"
              strokeWidth="8"
              fill="none"
            />
            <motion.circle
              cx="50"
              cy="50"
              r="40"
              className="stroke-primary"
              strokeWidth="8"
              strokeDasharray="251.2"
              initial={prefersReducedMotion ? false : { strokeDashoffset: 251.2 }}
              animate={{
                strokeDashoffset:
                  251.2 - (251.2 * (readingData.completionRate || 0)) / 100,
              }}
              transition={
                prefersReducedMotion
                  ? { duration: 0 }
                  : { duration: 0.3, ease: motionEase.out }
              }
              strokeLinecap="round"
              fill="none"
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span
              className={`${compact ? "text-base" : "text-xl"} font-semibold font-mono tracking-tight text-foreground tabular-nums`}
            >
              {readingData.completionRate}%
            </span>
            <span className="text-[10px] text-muted-foreground font-medium">Read</span>
          </div>
        </div>
      </div>

      {/* Status Breakdown List */}
      <div className={`space-y-1.5 ${compact ? "" : "md:col-span-2"}`}>
        <div className="p-2 rounded-lg bg-surface-muted border border-border-subtle flex items-center justify-between text-xs">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-primary shrink-0" />
            <span className="text-foreground text-[11px]">
              Completed / Read
            </span>
          </div>
          <span className="font-mono font-medium text-foreground text-[11px] tabular-nums">
            {readingData.completed} doc(s)
          </span>
        </div>

        <div className="p-2 rounded-lg bg-surface-muted border border-border-subtle flex items-center justify-between text-xs">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-foreground/45 shrink-0" />
            <span className="text-foreground text-[11px]">
              In review / Reading
            </span>
          </div>
          <span className="font-mono font-medium text-foreground text-[11px] tabular-nums">
            {readingData.reading} doc(s)
          </span>
        </div>

        <div className="p-2 rounded-lg bg-surface-muted border border-border-subtle flex items-center justify-between text-xs">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-muted-foreground/35 shrink-0" />
            <span className="text-foreground text-[11px]">
              Unread in library
            </span>
          </div>
          <span className="font-mono font-medium text-foreground text-[11px] tabular-nums">
            {readingData.unread} doc(s)
          </span>
        </div>

        <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-0.5 tabular-nums">
          <span>Open access</span>
          <span className="font-mono font-medium text-foreground">
            {readingData.openAccess} / {papers.length} (
            {papers.length > 0
              ? Math.round((readingData.openAccess / papers.length) * 100)
              : 0}
            %)
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <div
      className="p-5 rounded-xl border border-border bg-card"
      data-testid="dashboard-analytics-charts"
    >
      {/* Header and Switcher Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-border-subtle">
        <div className="flex items-center gap-2.5">
          <AppIcon icon={BarChart3} size="sm" className="text-muted-foreground" />
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-foreground flex items-center gap-2">
              Research visual analytics
              <Badge
                variant="outline"
                size="sm"
                className="font-mono text-[11px] tabular-nums"
              >
                {papers.length} indexed
              </Badge>
            </h2>
            <p className="text-xs text-muted-foreground">
              Corpus distribution, publication years, and reading progress
            </p>
          </div>
        </div>

        {/* View Switcher Tabs: All in One | Topics | Timeline | Progress */}
        <div
          role="tablist"
          aria-label="Analytics Views"
          className="flex items-center gap-1 p-1 rounded-lg bg-muted text-xs self-start sm:self-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "all"}
            onClick={() => setActiveTab("all")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
              activeTab === "all"
                ? "bg-card text-foreground border border-border"
                : "text-muted-foreground hover:text-foreground border border-transparent"
            }`}
          >
            <AppIcon icon={Layers} size="xs" />
            <span>All in one</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "topics"}
            onClick={() => setActiveTab("topics")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
              activeTab === "topics"
                ? "bg-card text-foreground border border-border"
                : "text-muted-foreground hover:text-foreground border border-transparent"
            }`}
          >
            <AppIcon icon={BarChart3} size="xs" />
            <span>Topics</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "timeline"}
            onClick={() => setActiveTab("timeline")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
              activeTab === "timeline"
                ? "bg-card text-foreground border border-border"
                : "text-muted-foreground hover:text-foreground border border-transparent"
            }`}
          >
            <AppIcon icon={TrendingUp} size="xs" />
            <span>Timeline</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "reading"}
            onClick={() => setActiveTab("reading")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
              activeTab === "reading"
                ? "bg-card text-foreground border border-border"
                : "text-muted-foreground hover:text-foreground border border-transparent"
            }`}
          >
            <AppIcon icon={PieChart} size="xs" />
            <span>Progress</span>
          </button>
        </div>
      </div>

      {/* Chart Canvas Content */}
      <div className="pt-4">
        <AnimatePresence mode="wait">
          {/* VIEW 0: ALL IN ONE (SIDE-BY-SIDE IN ONE VIEW) */}
          {activeTab === "all" && (
            <motion.div
              key="all-tab"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: prefersReducedMotion ? 0.12 : 0.16, ease: motionEase.out }}
              className="grid grid-cols-1 md:grid-cols-3 gap-6 divide-y md:divide-y-0 md:divide-x divide-border-subtle"
            >
              {/* Section 1: Topics */}
              <div className="space-y-3 md:pr-4">
                <div className="flex items-center justify-between text-xs font-medium text-foreground pb-2 border-b border-border-subtle">
                  <span className="flex items-center gap-1.5">
                    <AppIcon icon={BarChart3} size="xs" className="text-muted-foreground" />
                    <span>Topics & domains</span>
                  </span>
                  <span className="text-[11px] text-muted-foreground font-mono tabular-nums">
                    {topicData.length} clusters
                  </span>
                </div>
                {renderTopicBars(true)}
              </div>

              {/* Section 2: Timeline */}
              <div className="space-y-3 pt-4 md:pt-0 md:px-4">
                <div className="flex items-center justify-between text-xs font-medium text-foreground pb-2 border-b border-border-subtle">
                  <span className="flex items-center gap-1.5">
                    <AppIcon icon={TrendingUp} size="xs" className="text-muted-foreground" />
                    <span>Publication timeline</span>
                  </span>
                  <span className="text-[11px] text-muted-foreground font-mono tabular-nums">
                    {timelineData.totalCitations.toLocaleString()} citations
                  </span>
                </div>
                {renderTimeline(true)}
              </div>

              {/* Section 3: Reading Progress */}
              <div className="space-y-3 pt-4 md:pt-0 md:pl-4">
                <div className="flex items-center justify-between text-xs font-medium text-foreground pb-2 border-b border-border-subtle">
                  <span className="flex items-center gap-1.5">
                    <AppIcon icon={PieChart} size="xs" className="text-muted-foreground" />
                    <span>Reading progress</span>
                  </span>
                  <span className="text-[11px] font-mono text-primary tabular-nums">
                    {readingData.completionRate}% done
                  </span>
                </div>
                {renderReadingProgress(true)}
              </div>
            </motion.div>
          )}

          {/* VIEW 1: TOPICS & DOMAINS (FOCUSED) */}
          {activeTab === "topics" && (
            <motion.div
              key="topics-tab"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: prefersReducedMotion ? 0.12 : 0.16, ease: motionEase.out }}
              className="space-y-3"
            >
              {renderTopicBars(false)}
            </motion.div>
          )}

          {/* VIEW 2: PUBLICATION TIMELINE (FOCUSED) */}
          {activeTab === "timeline" && (
            <motion.div
              key="timeline-tab"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: prefersReducedMotion ? 0.12 : 0.16, ease: motionEase.out }}
              className="space-y-4"
            >
              {renderTimeline(false)}
            </motion.div>
          )}

          {/* VIEW 3: READING PROGRESS & SYNTHESIS (FOCUSED) */}
          {activeTab === "reading" && (
            <motion.div
              key="reading-tab"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: prefersReducedMotion ? 0.12 : 0.16, ease: motionEase.out }}
            >
              {renderReadingProgress(false)}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
