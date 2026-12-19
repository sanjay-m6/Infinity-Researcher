import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import applicationIcon from "../../assets/application.png";
import {
  Globe,
  Compass,
  BookOpen,
  TableProperties,
  ShieldCheck,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  X,
  Database,
  Cpu,
  Bot,
  Plus,
  Sun,
  Moon,
  Laptop,
} from "lucide-react";
import { Button } from "../../components/ui/Button";
import { useApp } from "../../context/AppContext";
import { getAppSetting, setAppSetting } from "../../lib/desktop-api";
import { NavSection } from "../../types/domain";

export interface OnboardingWizardProps {
  isOpen: boolean;
  onClose: () => void;
  onComplete: () => void;
}

const PRESET_TOPICS = [
  "Computer Science",
  "Artificial Intelligence & ML",
  "Medicine & Healthcare",
  "Engineering & Robotics",
  "Mathematics",
  "Quantum Computing",
  "Natural Sciences",
  "Social Sciences",
  "Humanities",
];

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  isOpen,
  onClose,
  onComplete,
}) => {
  const { setActiveSection, showToast, theme, setTheme } = useApp();

  const [currentStep, setCurrentStep] = useState<number>(1);
  const [selectedTopics, setSelectedTopics] = useState<string[]>([
    "Computer Science",
    "Artificial Intelligence & ML",
  ]);
  const [ideaCount, setIdeaCount] = useState(10);
  const [hardware, setHardware] = useState("Unknown");
  const [customTopicInput, setCustomTopicInput] = useState<string>("");
  const [primaryWorkflow, setPrimaryWorkflow] = useState<NavSection>("discover");
  const [aiPreference, setAiPreference] = useState<"local" | "hosted" | "later" | "skip">(
    "later"
  );

  // Load saved progress if interrupted
  useEffect(() => {
    if (!isOpen) return;

    void (async () => {
      try {
        const savedStep = await getAppSetting("onboarding_current_step");
        if (savedStep) {
          const parsed = parseInt(savedStep, 10);
          if (parsed >= 1 && parsed <= 6) setCurrentStep(parsed);
        }

        const savedTopics = await getAppSetting("research_interests");
        if (savedTopics) {
          try {
            setSelectedTopics(JSON.parse(savedTopics));
          } catch {
            // Ignore corrupted JSON
          }
        }

        const count = Number(await getAppSetting("project_idea_count"));
        if (Number.isInteger(count) && count >= 10 && count <= 20) setIdeaCount(count);
        const device = await getAppSetting("project_hardware");
        if (device) setHardware(device);
        const savedWorkflow = await getAppSetting("primary_workflow");
        if (savedWorkflow) setPrimaryWorkflow(savedWorkflow as NavSection);

        const savedAiPref = await getAppSetting("ai_preference");
        if (
          savedAiPref === "local" ||
          savedAiPref === "hosted" ||
          savedAiPref === "later" ||
          savedAiPref === "skip"
        ) {
          setAiPreference(savedAiPref);
        }
      } catch {
        // Fallback to localStorage
        const lsStep = localStorage.getItem("rps_onboarding_step");
        if (lsStep) setCurrentStep(parseInt(lsStep, 10) || 1);
      }
    })();
  }, [isOpen]);

  const persistStep = async (step: number) => {
    setCurrentStep(step);
    try {
      await setAppSetting("onboarding_current_step", String(step));
    } catch {
      localStorage.setItem("rps_onboarding_step", String(step));
    }
  };

  const handleToggleTopic = (topic: string) => {
    setSelectedTopics((prev) =>
      prev.includes(topic) ? prev.filter((t) => t !== topic) : [...prev, topic]
    );
  };

  const handleAddCustomTopic = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = customTopicInput.trim();
    if (trimmed && !selectedTopics.includes(trimmed)) {
      setSelectedTopics((prev) => [...prev, trimmed]);
      setCustomTopicInput("");
    }
  };

  const handleFinishOnboarding = async () => {
    try {
      await setAppSetting("project_idea_count", String(ideaCount));
      await setAppSetting("project_hardware", hardware);
      await setAppSetting("onboarding_completed", "true");
      await setAppSetting("onboarding_version", "1.0.0");
      await setAppSetting("research_interests", JSON.stringify(selectedTopics));
      await setAppSetting("primary_workflow", primaryWorkflow);
      await setAppSetting("ai_preference", aiPreference);
    } catch {
      localStorage.setItem("rps_onboarding_completed", "true");
      localStorage.setItem("rps_onboarding_version", "1.0.0");
      localStorage.setItem("rps_project_idea_count", String(ideaCount));
      localStorage.setItem("rps_project_hardware", hardware);
      localStorage.setItem("rps_interests", JSON.stringify(selectedTopics));
    }

    // Always land on Project Manager (M01) while keeping primaryWorkflow saved for quick-action highlight
    setActiveSection("projects");
    showToast("Welcome to Infinity Researcher", "success");
    onComplete();
  };

  const handleSkip = async () => {
    try {
      await setAppSetting("onboarding_completed", "true");
      await setAppSetting("onboarding_version", "1.0.0");
    } catch {
      localStorage.setItem("rps_onboarding_completed", "true");
    }
    showToast("Setup skipped. You can reopen it anytime from Settings.", "info");
    onClose();
  };

  if (!isOpen) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/55 animate-in fade-in duration-200 select-none"
    >
      <div className="w-full max-w-2xl bg-card border border-border rounded-xl shadow-lg dark:shadow-none overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header Bar */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-surface-muted">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 shrink-0 flex items-center justify-center">
              <img
                src={applicationIcon}
                alt="Infinity Researcher"
                className="w-full h-full object-contain"
              />
            </div>
            <div>
              <span className="text-xs font-semibold text-foreground tracking-tight">
                Infinity Researcher
              </span>
              <span className="text-[11px] text-primary font-medium ml-2 tabular-nums">
                Setup wizard (step {currentStep} of 6)
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* White / Black / Auto Theme Quick Switcher */}
            <div className="flex items-center rounded-lg border border-border bg-muted p-0.5">
              <button
                type="button"
                onClick={() => setTheme("light")}
                aria-label="White theme"
                title="White (Light) Theme"
                className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                  theme === "light"
                    ? "bg-card text-foreground border border-border"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                <Sun className="w-3 h-3" />
                <span>White</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme("dark")}
                aria-label="Black theme"
                title="Black (Dark) Theme"
                className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                  theme === "dark"
                    ? "bg-card text-foreground border border-border"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                <Moon className="w-3 h-3" />
                <span>Black</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme("system")}
                aria-label="System theme"
                title="Sync with System Theme"
                className={`p-1 rounded-md text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                  theme === "system"
                    ? "bg-card text-foreground border border-border"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                <Laptop className="w-3 h-3" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleSkip}
              className="text-xs text-muted-foreground hover:text-foreground font-medium cursor-pointer"
            >
              Skip setup
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close setup wizard"
              className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Step Indicator Progress Bar + Plain-Language Group Headings */}
        <div className="w-full bg-muted h-1">
          <div
            className="bg-primary h-1 transition-[width] duration-300"
            style={{ width: `${(currentStep / 6) * 100}%` }}
          />
        </div>
        <div className="flex items-center justify-between px-6 py-2 text-[11px] font-medium border-b border-border-subtle bg-surface-muted tabular-nums">
          <span
            className={
              currentStep === 1
                ? "text-primary"
                : "text-muted-foreground"
            }
          >
            Profile (step 1)
          </span>
          <span
            className={
              currentStep === 2 || currentStep === 3
                ? "text-primary"
                : "text-muted-foreground"
            }
          >
            Research preferences (steps 2–3)
          </span>
          <span
            className={
              currentStep >= 4
                ? "text-primary"
                : "text-muted-foreground"
            }
          >
            Application setup (steps 4–6)
          </span>
        </div>

        {/* Dynamic Content Area */}
        <div className="p-6 overflow-y-auto flex-1">
          {/* STEP 1: WELCOME */}
          {currentStep === 1 && (
            <div className="space-y-6 animate-in fade-in duration-150">
              <div className="text-center space-y-2 max-w-lg mx-auto pt-2">
                <div className="w-16 h-16 mx-auto flex items-center justify-center">
                  <img
                    src={applicationIcon}
                    alt="Infinity Researcher"
                    className="w-full h-full object-contain"
                  />
                </div>
                <h1
                  id="onboarding-title"
                  className="text-xl sm:text-2xl font-semibold tracking-tight text-foreground"
                >
                  Welcome to Infinity Researcher
                </h1>
                <p className="text-sm font-medium text-primary">
                  Discover. Understand. Research.
                </p>
                <p className="text-xs text-muted-foreground">
                  Created by Sanjay · Infinity Web Technology
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                <div className="p-4 rounded-xl border border-border bg-surface-muted space-y-2">
                  <div className="w-8 h-8 rounded-lg bg-card border border-border text-muted-foreground flex items-center justify-center">
                    <Compass className="w-4 h-4" />
                  </div>
                  <h2 className="text-xs font-semibold text-foreground">
                    Discover Papers
                  </h2>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Search across OpenAlex, Crossref, Semantic Scholar, arXiv, Europe PMC,
                    and IEEE
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-border bg-surface-muted space-y-2">
                  <div className="w-8 h-8 rounded-lg bg-card border border-border text-muted-foreground flex items-center justify-center">
                    <TableProperties className="w-4 h-4" />
                  </div>
                  <h2 className="text-xs font-semibold text-foreground">
                    Review Matrix
                  </h2>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Extract 9 structured dimensions with verifiable claim-to-page evidence
                    links
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-border bg-surface-muted space-y-2">
                  <div className="w-8 h-8 rounded-lg bg-card border border-border text-muted-foreground flex items-center justify-center">
                    <Bot className="w-4 h-4" />
                  </div>
                  <h2 className="text-xs font-semibold text-foreground">
                    AI Assistant
                  </h2>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Context-grounded PDF chat, synthesis, and research query tools
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: RESEARCH INTERESTS */}
          {currentStep === 2 && (
            <div className="space-y-4 animate-in fade-in duration-150">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">
                  Select Your Research Interests
                </h2>
                <p className="text-xs text-muted-foreground">
                  Choose topics you study. This helps tailor default discovery queries and
                  literature filters. Stored locally in your private SQLite database.
                </p>
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                {Array.from(new Set([...PRESET_TOPICS, ...selectedTopics])).map(
                  (topic) => {
                    const isSelected = selectedTopics.includes(topic);
                    return (
                      <button
                        key={topic}
                        type="button"
                        onClick={() => handleToggleTopic(topic)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer flex items-center gap-1.5 ${
                          isSelected
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-card text-foreground border-border hover:bg-muted"
                        }`}
                      >
                        {isSelected && <CheckCircle2 className="w-3.5 h-3.5" />}
                        <span>{topic}</span>
                      </button>
                    );
                  }
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-border bg-surface-muted p-4 text-xs">
                <strong className="font-semibold text-foreground">
                  Personalized project ideas · Native Rust
                </strong>
                <p className="text-muted-foreground">
                  Your interests help rank topics locally. Only keywords you choose are
                  sent to Discover. No AI model is needed.
                </p>
                <div className="flex flex-wrap gap-3">
                  <label className="text-foreground">
                    Project count
                    <select
                      className="ml-2 rounded-md border border-input bg-background px-2 py-1 text-foreground tabular-nums"
                      value={ideaCount}
                      onChange={(e) => setIdeaCount(Number(e.target.value))}
                    >
                      {Array.from({ length: 11 }, (_, i) => (
                        <option key={i}>{10 + i}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-foreground">
                    Hardware
                    <select
                      className="ml-2 rounded-md border border-input bg-background px-2 py-1 text-foreground"
                      value={hardware}
                      onChange={(e) => setHardware(e.target.value)}
                    >
                      {[
                        "Unknown",
                        "CPU laptop only",
                        "Consumer GPU",
                        "Lab / Cloud GPU",
                        "Not applicable",
                      ].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
              {/* Add Custom Topic Input */}
              <form
                onSubmit={handleAddCustomTopic}
                className="flex items-center gap-2 pt-3"
              >
                <input
                  type="text"
                  value={customTopicInput}
                  onChange={(e) => setCustomTopicInput(e.target.value)}
                  placeholder="Add custom topic (e.g. CRISPR, Photovoltaics)..."
                  className="flex-1 px-3 py-2 rounded-lg bg-background border border-input text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  type="button"
                  onClick={() => handleAddCustomTopic()}
                >
                  <Plus className="w-3.5 h-3.5 mr-1" />
                  <span>Add</span>
                </Button>
              </form>
            </div>
          )}

          {/* STEP 3: WORKFLOW */}
          {currentStep === 3 && (
            <div className="space-y-4 animate-in fade-in duration-150">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">
                  What is your primary goal today?
                </h2>
                <p className="text-xs text-muted-foreground">
                  Choose where you'd like to start. You can switch sections anytime from
                  the sidebar.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                {[
                  {
                    id: "discover" as NavSection,
                    title: "Discover new papers",
                    desc: "Search 6 academic repositories and fetch open-access PDFs",
                    icon: Compass,
                  },
                  {
                    id: "review_matrix" as NavSection,
                    title: "Build literature review",
                    desc: "Compare papers side-by-side with claim-to-page citations",
                    icon: TableProperties,
                  },
                  {
                    id: "library" as NavSection,
                    title: "Organize paper library",
                    desc: "Manage collections, read PDFs offline, and track reading progress",
                    icon: BookOpen,
                  },
                ].map((wf) => {
                  const isSelected = primaryWorkflow === wf.id;
                  const WfIcon = wf.icon;
                  return (
                    <div
                      key={wf.id}
                      onClick={() => setPrimaryWorkflow(wf.id)}
                      className={`p-4 rounded-xl border cursor-pointer transition-colors ${
                        isSelected
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "border-border bg-card hover:bg-surface-muted"
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <div className="flex items-center gap-2">
                          <div
                            className={`w-7 h-7 rounded-lg flex items-center justify-center border transition-colors ${
                              isSelected
                                ? "bg-primary/10 border-primary/20 text-primary"
                                : "bg-surface-muted border-border text-muted-foreground"
                            }`}
                          >
                            <WfIcon className="w-4 h-4" />
                          </div>
                          <span className="text-xs font-semibold text-foreground">
                            {wf.title}
                          </span>
                        </div>
                        {isSelected ? (
                          <div className="w-4 h-4 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
                            <CheckCircle2 className="w-3 h-3" />
                          </div>
                        ) : (
                          <div className="w-4 h-4 rounded-full border border-input" />
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-normal pl-9">
                        {wf.desc}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 4: AI SETUP */}
          {currentStep === 4 && (
            <div className="space-y-4 animate-in fade-in duration-150">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">
                  AI & copilot configuration (optional)
                </h2>
                <p className="text-xs text-muted-foreground">
                  Infinity Researcher never requires a cloud AI key to operate. Scraping,
                  reading, and matrix structuring work locally.
                </p>
              </div>

              <div className="space-y-2 pt-2">
                {[
                  {
                    id: "later",
                    title: "Configure AI later (recommended)",
                    desc: "Start using the application immediately; connect an AI provider later in Settings",
                    icon: Bot,
                  },
                  {
                    id: "local",
                    title: "Local offline models only",
                    desc: "Use local quantized embeddings and text analysis offline",
                    icon: Cpu,
                  },
                  {
                    id: "hosted",
                    title: "Connect cloud provider (OpenAI, Anthropic, Gemini)",
                    desc: "Enter your own API key in Settings for section synthesis",
                    icon: Globe,
                  },
                  {
                    id: "skip",
                    title: "Disable AI features",
                    desc: "Use Infinity Researcher as an academic search, PDF reader, and library tool",
                    icon: X,
                  },
                ].map((opt) => {
                  const isSelected = aiPreference === opt.id;
                  const OptIcon = opt.icon;
                  return (
                    <div
                      key={opt.id}
                      onClick={() =>
                        setAiPreference(opt.id as "local" | "hosted" | "later" | "skip")
                      }
                      className={`p-3 rounded-xl border cursor-pointer flex items-center justify-between transition-colors ${
                        isSelected
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "border-border bg-card hover:bg-surface-muted"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                            isSelected
                              ? "bg-primary/10 border-primary/20 text-primary"
                              : "bg-surface-muted border-border text-muted-foreground"
                          }`}
                        >
                          <OptIcon className="w-4 h-4" />
                        </div>
                        <div>
                          <p className="text-xs font-semibold text-foreground">
                            {opt.title}
                          </p>
                          <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                            {opt.desc}
                          </p>
                        </div>
                      </div>
                      {isSelected ? (
                        <div className="w-5 h-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </div>
                      ) : (
                        <div className="w-5 h-5 rounded-full border border-input shrink-0" />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 5: STORAGE, SOVEREIGNTY & THEME */}
          {currentStep === 5 && (
            <div className="space-y-4 animate-in fade-in duration-150">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-foreground">
                  Storage, privacy & theme
                </h2>
                <p className="text-xs text-muted-foreground">
                  Infinity Researcher stores your library locally and lets you choose your
                  preferred appearance.
                </p>
              </div>

              {/* Theme Selection Section */}
              <div className="space-y-2 pt-1">
                <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                  <Sun className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>Workspace theme appearance</span>
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={() => setTheme("light")}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      theme === "light"
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "border-border bg-card hover:bg-surface-muted"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="w-7 h-7 rounded-lg bg-surface-muted border border-border text-muted-foreground flex items-center justify-center">
                        <Sun className="w-4 h-4" />
                      </div>
                      {theme === "light" && (
                        <CheckCircle2 className="w-4 h-4 text-primary" />
                      )}
                    </div>
                    <p className="text-xs font-semibold text-foreground">
                      White theme
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      Clean daylight canvas
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTheme("dark")}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      theme === "dark"
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "border-border bg-card hover:bg-surface-muted"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="w-7 h-7 rounded-lg bg-surface-muted border border-border text-muted-foreground flex items-center justify-center">
                        <Moon className="w-4 h-4" />
                      </div>
                      {theme === "dark" && (
                        <CheckCircle2 className="w-4 h-4 text-primary" />
                      )}
                    </div>
                    <p className="text-xs font-semibold text-foreground">
                      Black theme
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      Dark mode surface
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setTheme("system")}
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      theme === "system"
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "border-border bg-card hover:bg-surface-muted"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div className="w-7 h-7 rounded-lg bg-surface-muted border border-border text-muted-foreground flex items-center justify-center">
                        <Laptop className="w-4 h-4" />
                      </div>
                      {theme === "system" && (
                        <CheckCircle2 className="w-4 h-4 text-primary" />
                      )}
                    </div>
                    <p className="text-xs font-semibold text-foreground">
                      System auto
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      Syncs with OS
                    </p>
                  </button>
                </div>
              </div>

              {/* Data Storage Points */}
              <div className="space-y-2 pt-1">
                <div className="p-3 rounded-xl border border-border bg-surface-muted space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                    <Database className="w-4 h-4 text-muted-foreground" />
                    <span>Local SQLite database (WAL mode)</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground pl-6 leading-relaxed">
                    Paper metadata, citations, review matrix tables, and reading notes
                    reside on your machine. Backups can be exported anytime via Settings.
                  </p>
                </div>

                <div className="p-3 rounded-xl border border-border bg-surface-muted space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                    <ShieldCheck className="w-4 h-4 text-muted-foreground" />
                    <span>Zero remote telemetry</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground pl-6 leading-relaxed">
                    We never track searches, paper titles, reading habits, or document
                    contents. No telemetry pings are sent to any server.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* STEP 6: FINISH */}
          {currentStep === 6 && (
            <div className="space-y-5 animate-in fade-in duration-150 text-center py-2">
              <div className="w-12 h-12 rounded-full bg-success-muted border border-success/25 text-success flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>

              <div className="space-y-1">
                <h2 className="text-lg font-semibold text-foreground">
                  Setup Complete!
                </h2>
                <p className="text-xs text-muted-foreground max-w-md mx-auto tabular-nums">
                  Your workspace is ready. You have configured {selectedTopics.length}{" "}
                  research topics and selected{" "}
                  <strong className="font-medium text-foreground">{primaryWorkflow}</strong>{" "}
                  as your initial landing area.
                </p>
              </div>

              <div className="p-4 rounded-xl border border-border bg-surface-muted text-left text-xs space-y-2 max-w-md mx-auto">
                <div className="flex justify-between text-muted-foreground">
                  <span>Selected topics</span>
                  <span className="font-medium text-foreground">
                    {selectedTopics.slice(0, 3).join(", ")}
                    {selectedTopics.length > 3 ? "..." : ""}
                  </span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span>Starting destination</span>
                  <span className="font-medium text-foreground capitalize">
                    {primaryWorkflow.replace("_", " ")}
                  </span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span>AI preference</span>
                  <span className="font-medium text-foreground capitalize">
                    {aiPreference}
                  </span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span>Workspace theme</span>
                  <span className="font-medium text-foreground capitalize">
                    {theme === "dark"
                      ? "Black theme"
                      : theme === "light"
                        ? "White theme"
                        : "System auto"}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Navigation */}
        <div className="flex items-center justify-between px-6 py-4 border-t border-border bg-surface-muted">
          <div>
            {currentStep > 1 && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => persistStep(currentStep - 1)}
              >
                <ArrowLeft className="w-3.5 h-3.5 mr-1.5" />
                <span>Back</span>
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {currentStep < 6 ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => persistStep(currentStep + 1)}
              >
                <span>Continue</span>
                <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
              </Button>
            ) : (
              <Button variant="primary" size="sm" onClick={handleFinishOnboarding}>
                <span>Open Infinity Researcher</span>
                <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
