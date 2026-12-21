import React, { useState, useEffect, useMemo, useCallback } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useApp } from "../../context/AppContext";
import { NavCategory, NavSection } from "../../types/domain";
import { IconButton } from "../icons/IconButton";
import { AppIcon } from "../icons/AppIcon";
import { Tooltip } from "../ui/Tooltip";
import { ThinkingOrb } from "thinking-orbs";
import { motionEase } from "../../lib/animations/tokens";
import { useReducedMotionPreference } from "../../hooks/use-reduced-motion-preference";
import {
  Compass,
  Library as LibraryIcon,
  TableProperties,
  ScanEye,
  FileSearch,
  PenTool,
  RefreshCw,
  CheckCircle2,
  BarChart2,
  ShieldCheck,
  FolderOpen,
  CheckSquare,
  Wrench,
  Clock,
  Cpu,
  Settings,
  Shield,
  Layers,
  LayoutDashboard,
  ChevronLeft,
  ChevronRight,
  PanelLeftClose,
  Lock,
  LogOut,
  Heart,
  BookOpenCheck,
  StickyNote,
} from "lucide-react";
import * as publishGuideApi from "../../lib/desktop-api/publishGuide";
import {
  setPublishGuideDeepLink,
  type PublishGuideTab,
} from "../../features/publish-guide/publishGuideStore";
import {
  getStickyNotesCount,
  subscribeStickyNotes,
} from "../../features/sticky-notes/stickyNotesStore";

interface SubNavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number | string;
  badgeColor?: string;
  isNew?: boolean;
}

interface CategoryConfig {
  id: NavCategory;
  label: string;
  shortLabel: string;
  tag?: string;
  icon: React.ComponentType<{ className?: string }>;
  items: SubNavItem[];
}

export const Sidebar: React.FC = () => {
  const {
    user,
    lockApplication,
    logoutUser,
    activeSection,
    setActiveSection,
    jobs,
    collections,
    papers,
    setIsAboutModalOpen,
    setIsDonationModalOpen,
    setIsSidebarCollapsed,
  } = useApp();

  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [publishUnreadCount, setPublishUnreadCount] = useState<number>(0);
  const [stickyNotesCount, setStickyNotesCount] = useState<number>(() =>
    getStickyNotesCount()
  );
  const prefersReducedMotion = useReducedMotionPreference();

  useEffect(() => {
    setStickyNotesCount(getStickyNotesCount());
    return subscribeStickyNotes((list) => setStickyNotesCount(list.length));
  }, []);

  useEffect(() => {
    if (!isProfileMenuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsProfileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isProfileMenuOpen]);

  useEffect(() => {
    let isMounted = true;
    const refreshUnread = () => {
      publishGuideApi
        .publishGuideUnreadCount()
        .then((count) => {
          if (isMounted && typeof count === "number") {
            setPublishUnreadCount((prev) => (prev === count ? prev : count));
          }
        })
        .catch(() => {
          // Ignore errors during sidebar mount in offline/mock environments
        });
    };

    refreshUnread();

    let unsubEvents: (() => void) | undefined;
    void publishGuideApi
      .subscribePublishGuideEvents({
        onNotification: () => refreshUnread(),
        onGuidelineChanged: () => refreshUnread(),
      })
      .then((fn) => {
        if (isMounted) {
          unsubEvents = fn;
        } else {
          fn();
        }
      });

    const unsubLocal = publishGuideApi.subscribePublishGuideUnreadUpdated((count) => {
      if (!isMounted) return;
      if (typeof count === "number") {
        setPublishUnreadCount((prev) => (prev === count ? prev : count));
      } else {
        refreshUnread();
      }
    });

    return () => {
      isMounted = false;
      unsubEvents?.();
      unsubLocal();
    };
  }, []);

  const activeJobsCount = jobs.filter(
    (j) => j.status === "running" || j.status === "queued"
  ).length;

  // Configuration of the 4 Main Two-Column Navigation Groups
  const categories: CategoryConfig[] = useMemo(
    () => [
      {
        id: "research",
        label: "Research",
        shortLabel: "Research",
        icon: Compass,
        items: [
          {
            id: "dashboard",
            label: "Main Dashboard",
            icon: LayoutDashboard,
          },
          {
            id: "discover",
            label: "Discover Papers",
            icon: Compass,
          },
          {
            id: "literature_workspace",
            label: "Literature Workspace",
            icon: Layers,
          },
          {
            id: "library",
            label: "My Library",
            icon: LibraryIcon,
            badge: (() => {
              const savedCount = papers.filter((p) => p.isSaved).length;
              return savedCount > 0 ? savedCount : undefined;
            })(),
          },
          {
            id: "paper_comparison",
            label: "Paper Comparison",
            icon: TableProperties,
          },
          {
            id: "paper_orchestra",
            label: "Paper Synthesis",
            icon: PenTool,
          },
          {
            id: "publish_guide",
            label: "Publish Guide",
            icon: BookOpenCheck,
            badge: publishUnreadCount > 0 ? publishUnreadCount : undefined,
          },
        ],
      },
      {
        id: "ai_tools",
        label: "AI tools",
        shortLabel: "AI Tools",
        icon: Wrench,
        items: [
          {
            id: "ai_tools",
            label: "AI Tools Hub",
            icon: Layers,
          },
          {
            id: "ai_writing_detector",
            label: "AI Writing Detector",
            icon: ScanEye,
          },
          {
            id: "plagiarism_checker",
            label: "Plagiarism Checker",
            icon: FileSearch,
          },
          {
            id: "ai_humanizer",
            label: "AI Humanizer",
            icon: RefreshCw,
          },
          {
            id: "academic_writing_assistant",
            label: "Academic Writing Assistant",
            icon: PenTool,
          },
          {
            id: "paraphrasing_tool",
            label: "Paraphrasing Tool",
            icon: RefreshCw,
          },
          {
            id: "citation_checker",
            label: "Citation Checker",
            icon: CheckCircle2,
          },
          {
            id: "readability_analyzer",
            label: "Readability Analyzer",
            icon: BarChart2,
          },
          {
            id: "research_integrity",
            label: "Research Integrity",
            icon: ShieldCheck,
          },
        ],
      },
      {
        id: "workspace",
        label: "Workspace",
        shortLabel: "Workspace",
        icon: FolderOpen,
        items: [
          {
            id: "projects",
            label: "Research Projects",
            icon: FolderOpen,
          },
          {
            id: "tasks",
            label: "Tasks & To-Do",
            icon: CheckSquare,
          },
          {
            id: "collections",
            label: "Collections",
            icon: Layers,
            badge: collections.length > 0 ? collections.length : undefined,
          },
          {
            id: "sticky_notes",
            label: "Sticky Notes",
            icon: StickyNote,
            badge: stickyNotesCount > 0 ? stickyNotesCount : undefined,
          },
          {
            id: "history",
            label: "History & Activity",
            icon: Clock,
            badge: activeJobsCount > 0 ? activeJobsCount : undefined,
            badgeColor: "text-warning bg-warning-muted border-warning/25",
          },
        ],
      },
      {
        id: "system",
        label: "System",
        shortLabel: "System",
        icon: Settings,
        items: [
          {
            id: "ai_models",
            label: "AI Models & GPU",
            icon: Cpu,
          },
          {
            id: "ai_diagnostics",
            label: "AI Diagnostics",
            icon: Wrench,
          },
          {
            id: "sources",
            label: "Academic Sources",
            icon: Layers,
          },
          {
            id: "settings",
            label: "Settings",
            icon: Settings,
          },
          {
            id: "privacy_security",
            label: "Privacy & Security",
            icon: Shield,
          },
        ],
      },
    ],
    [papers, collections.length, stickyNotesCount, activeJobsCount, publishUnreadCount]
  );

  // Derive initial active category from activeSection
  const findCategoryForSection = useCallback(
    (section: NavSection): NavCategory => {
      if (section === "dashboard") return "research";
      for (const cat of categories) {
        if (cat.items.some((item) => item.id === section)) {
          return cat.id;
        }
      }
      // Default fallback
      if (section === "review_matrix") return "research";
      if (section === "downloads" || section === "collections" || section === "activity")
        return "workspace";
      if (section === "ai_hub") return "system";
      return "research";
    },
    [categories]
  );

  const [activeCategory, setActiveCategory] = useState<NavCategory>(() =>
    findCategoryForSection(activeSection)
  );

  // Sync category when activeSection changes externally
  useEffect(() => {
    const parentCategory = findCategoryForSection(activeSection);
    setActiveCategory(parentCategory);
  }, [activeSection, findCategoryForSection]);

  // Secondary Column collapsed state (persistence + narrow-width auto-collapse <1024px)
  const [isSecondaryCollapsed, setIsSecondaryCollapsed] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem("infinity_sidebar_v3_secondary_collapsed");
      if (stored === "true") return true;
      if (stored === "false") return false;
      if (typeof window !== "undefined" && window.innerWidth < 1024) return true;
      return false;
    } catch {
      return false;
    }
  });

  const toggleSecondaryColumn = useCallback(() => {
    setIsSecondaryCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("infinity_sidebar_v3_secondary_collapsed", String(next));
      } catch {
        // no-op
      }
      setIsSidebarCollapsed?.(next);
      return next;
    });
  }, [setIsSidebarCollapsed]);

  // When clicking a primary rail icon:
  const handlePrimaryCategoryClick = (catId: NavCategory) => {
    if (activeCategory === catId && !isSecondaryCollapsed) {
      // Toggle secondary column on repeated click
      toggleSecondaryColumn();
      return;
    }

    setActiveCategory(catId);
    if (isSecondaryCollapsed) {
      setIsSecondaryCollapsed(false);
      setIsSidebarCollapsed?.(false);
      try {
        localStorage.setItem("infinity_sidebar_v3_secondary_collapsed", "false");
      } catch {
        // no-op
      }
    }

    // Auto-select the first item in the category if current section is outside it
    const cat = categories.find((c) => c.id === catId);
    if (cat && !cat.items.some((i) => i.id === activeSection)) {
      setActiveSection(cat.items[0].id);
    }
  };

  const currentCategory = useMemo(() => {
    return categories.find((c) => c.id === activeCategory) || categories[0];
  }, [categories, activeCategory]);

  const activeCategoryIndex = useMemo(() => {
    const idx = categories.findIndex((c) => c.id === activeCategory);
    return idx >= 0 ? idx : 0;
  }, [categories, activeCategory]);

  // Keyboard navigation within sub-navigation list
  const handleNavKeyDown = (e: React.KeyboardEvent, index: number) => {
    const items = currentCategory.items;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const nextIndex = (index + 1) % items.length;
      const nextBtn = document.getElementById(`subnav-item-${items[nextIndex].id}`);
      nextBtn?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prevIndex = (index - 1 + items.length) % items.length;
      const prevBtn = document.getElementById(`subnav-item-${items[prevIndex].id}`);
      prevBtn?.focus();
    }
  };

  return (
    <aside
      className="h-full flex select-none z-30 shrink-0 border-r border-border"
      aria-label="Main Sidebar"
    >
      {/* =================================================================== */}
      {/* COLUMN 1: PRIMARY ICON RAIL (56px)                                */}
      {/* =================================================================== */}
      <div className="w-14 bg-surface-muted text-muted-foreground flex flex-col items-center py-3 justify-between border-r border-border shrink-0 z-20 transition-colors duration-150">
        {/* Top: Brand Logo / Animated ThinkingOrb */}
        <div className="flex flex-col items-center gap-4">
          <Tooltip content="Infinity Researcher — About" side="right">
            <button
              type="button"
              onClick={() => setIsAboutModalOpen(true)}
              aria-label="About Infinity Researcher"
              className="w-9 h-9 rounded-full bg-card border border-border flex items-center justify-center transition-colors hover:bg-muted cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 overflow-hidden"
              title="Infinity Researcher — About"
            >
              <ThinkingOrb
                state={activeJobsCount > 0 ? "working" : "searching"}
                size={20}
              />
            </button>
          </Tooltip>

          {/* Primary Navigation Icons with Tooltips & Sliding Active Accent Bar */}
          <div className="relative flex flex-col items-center gap-1 pt-2">
            {/* GPU-composited active route indicator bar (36px button + 4px gap = 40px step) */}
            <span
              aria-hidden="true"
              style={{
                transform: `translateY(${activeCategoryIndex * 40}px)`,
              }}
              className={`pointer-events-none absolute left-0 top-4 z-10 h-5 w-0.5 bg-primary rounded-r ${
                prefersReducedMotion
                  ? ""
                  : "transition-transform duration-200 ease-[var(--ease-out)]"
              }`}
            />
            {categories.map((cat) => {
              const Icon = cat.icon;
              const isCatActive = activeCategory === cat.id;

              return (
                <Tooltip key={cat.id} content={cat.shortLabel} side="right">
                  <button
                    type="button"
                    onClick={() => handlePrimaryCategoryClick(cat.id)}
                    aria-label={`${cat.shortLabel} navigation group`}
                    aria-current={isCatActive ? "page" : undefined}
                    title={`${cat.shortLabel} (Click to open)`}
                    className={`relative w-9 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                      isCatActive
                        ? "bg-card text-foreground border border-border"
                        : "text-muted-foreground hover:text-foreground hover:bg-muted border border-transparent"
                    }`}
                  >
                    <AppIcon icon={Icon} size="md" />
                  </button>
                </Tooltip>
              );
            })}
          </div>
        </div>

        {/* Bottom: Quick Actions */}
        <div className="flex flex-col items-center gap-2">
          {/* Quick Collapse Secondary Column Toggle */}
          <IconButton
            icon={isSecondaryCollapsed ? ChevronRight : ChevronLeft}
            aria-label={
              isSecondaryCollapsed ? "Expand sidebar panel" : "Collapse sidebar panel"
            }
            tooltip={
              isSecondaryCollapsed ? "Expand sidebar panel" : "Collapse sidebar panel"
            }
            tooltipSide="right"
            size="sm"
            variant="ghost"
            onClick={toggleSecondaryColumn}
            isExpanded={!isSecondaryCollapsed}
            chevronAngle={180}
            className="w-8 h-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
          />

          {/* User Profile / Creator Badge with Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsProfileMenuOpen(!isProfileMenuOpen)}
              title={user ? `${user.username} (${user.email})` : "Local Profile"}
              aria-label={user ? `User Profile for ${user.username}` : "Local Profile"}
              aria-expanded={isProfileMenuOpen}
              className="w-7 h-7 rounded-full bg-primary/10 hover:bg-primary/15 border border-primary/25 flex items-center justify-center text-[10px] font-medium text-primary transition-colors cursor-pointer uppercase focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              {user?.username ? user.username.slice(0, 2) : "IR"}
            </button>

            <AnimatePresence>
              {isProfileMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setIsProfileMenuOpen(false)}
                  />
                  <motion.div
                    initial={
                      prefersReducedMotion
                        ? { opacity: 0 }
                        : { opacity: 0, scale: 0.95 }
                    }
                    animate={{ opacity: 1, scale: 1 }}
                    exit={
                      prefersReducedMotion
                        ? { opacity: 0 }
                        : { opacity: 0, scale: 0.96 }
                    }
                    transition={{
                      duration: prefersReducedMotion ? 0.12 : 0.15,
                      ease: motionEase.out,
                    }}
                    className="absolute bottom-0 left-9 z-50 w-48 origin-bottom-left bg-popover border border-border rounded-xl shadow-md dark:shadow-none p-1.5 text-xs text-popover-foreground"
                  >
                    <div className="px-2.5 py-2 border-b border-border-subtle mb-1">
                      <p className="font-medium text-foreground truncate">
                        {user?.username || "Researcher"}
                      </p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {user?.email || "Offline account"}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setIsProfileMenuOpen(false);
                        void lockApplication();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-foreground hover:bg-muted transition-colors text-left cursor-pointer"
                    >
                      <AppIcon icon={Lock} size="xs" className="text-muted-foreground" />
                      <span>Lock application</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsProfileMenuOpen(false);
                        setIsAboutModalOpen(true);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-foreground hover:bg-muted transition-colors text-left cursor-pointer"
                    >
                      <AppIcon
                        icon={ShieldCheck}
                        size="xs"
                        className="text-muted-foreground"
                      />
                      <span>About system</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsProfileMenuOpen(false);
                        setIsDonationModalOpen(true);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-foreground hover:bg-muted transition-colors text-left cursor-pointer"
                    >
                      <AppIcon icon={Heart} size="xs" className="text-muted-foreground" />
                      <span>Support development</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsProfileMenuOpen(false);
                        void logoutUser();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-destructive hover:bg-destructive-muted transition-colors text-left cursor-pointer"
                    >
                      <AppIcon icon={LogOut} size="xs" />
                      <span>Log out</span>
                    </button>
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* =================================================================== */}
      {/* COLUMN 2: CATEGORY SUB-NAVIGATION PANEL (216px)                    */}
      {/* =================================================================== */}
      {!isSecondaryCollapsed && (
        <div className="motion-enter-fade w-54 sm:w-56 bg-card text-foreground flex flex-col justify-between h-full border-r border-border shrink-0 transition-colors duration-150">
          {/* Header with Category Name */}
          <div className="h-12 px-4 flex items-center justify-between border-b border-border shrink-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {currentCategory.label}
              </span>
            </div>

            <button
              type="button"
              onClick={toggleSecondaryColumn}
              title="Collapse category panel"
              aria-label="Collapse category panel"
              className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <PanelLeftClose className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>

          {/* Sub-navigation Items List inside semantic <nav> */}
          <nav
            aria-label="Main Navigation"
            className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5"
          >
            {currentCategory.items.map((item, idx) => {
              const Icon = item.icon;
              // Check if active (with legacy alias mapping)
              const isActive =
                activeSection === item.id ||
                (item.id === "paper_comparison" && activeSection === "review_matrix") ||
                (item.id === "history" &&
                  (activeSection === "activity" || activeSection === "downloads")) ||
                (item.id === "ai_models" && activeSection === "ai_hub");

              return (
                <div key={item.id} className="space-y-0.5">
                  <button
                    id={`subnav-item-${item.id}`}
                    type="button"
                    onClick={() => setActiveSection(item.id)}
                    onKeyDown={(e) => handleNavKeyDown(e, idx)}
                    aria-current={isActive ? "page" : undefined}
                    className={`w-full h-8 flex items-center gap-2.5 px-3 rounded-md text-xs transition-colors text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${
                      isActive
                        ? "bg-surface-muted text-foreground font-medium border border-border"
                        : "text-muted-foreground hover:text-foreground hover:bg-muted/70 border border-transparent"
                    }`}
                  >
                    <AppIcon
                      icon={Icon}
                      size="sm"
                      className={isActive ? "text-primary" : "text-muted-foreground"}
                    />

                    <span className="flex-1 truncate">{item.label}</span>

                    {item.badge !== undefined && (
                      <span
                        aria-label={
                          item.id === "publish_guide"
                            ? `${item.badge} unread guideline alerts`
                            : `${item.badge} items`
                        }
                        className={`text-[11px] font-mono tabular-nums px-1.5 rounded leading-tight ${
                          item.badgeColor
                            ? `border ${item.badgeColor}`
                            : "text-muted-foreground"
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>

                  {item.id === "publish_guide" && activeSection === "publish_guide" && (
                    <div className="pl-7 pr-1 py-0.5 space-y-0.5">
                      {(
                        [
                          { tab: "overview", label: "Dashboard" },
                          { tab: "analysis", label: "Paper Analysis" },
                          { tab: "explorer", label: "Venue Explorer" },
                          { tab: "directory", label: "Directory & Sites" },
                          { tab: "monitor", label: "Live Monitor" },
                          { tab: "readiness", label: "Readiness Check" },
                          { tab: "notifications", label: "Guideline Alerts" },
                        ] as Array<{ tab: PublishGuideTab; label: string }>
                      ).map((sub) => (
                        <button
                          key={sub.tab}
                          type="button"
                          onClick={() => setPublishGuideDeepLink(sub.tab)}
                          className="w-full h-7 flex items-center justify-between px-2 rounded-md text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted/70 transition-colors text-left cursor-pointer"
                        >
                          <span className="truncate">{sub.label}</span>
                          {sub.tab === "notifications" && publishUnreadCount > 0 && (
                            <span className="text-[11px] font-mono tabular-nums text-primary">
                              {publishUnreadCount}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>
      )}
    </aside>
  );
};
