import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Award,
  BookMarked,
  Calculator,
  CheckCircle2,
  Compass,
  Database,
  FileCheck2,
  GitBranch,
  Globe,
  IndianRupee,
  Landmark,
  Layers,
  ListChecks,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import {
  CardPanel,
  ExternalSafeLinkButton,
} from "../components/PublishGuideSharedUi";
import {
  CONFERENCE_PLATFORMS,
  CS_AI_CORE_JOURNALS,
  FREE_INDIAN_JOURNALS,
  IEEE_OFFICIAL_RESOURCES,
  IEEE_PROCESS_NOTE,
  INDIA_ONOS_CAVEAT,
  INDIA_ONOS_FUNDING_LINKS,
  INDIA_STARTING_STRATEGY,
  INDIAN_NATIONAL_ORGANIZATIONS,
  INDIAN_ORGANIZATIONS_NOTE,
  INTERNATIONAL_PUBLISHERS,
  JOURNAL_FINDER_TOOLS,
  PEER_REVIEW_STATUS_TABLE,
  PREDATORY_RED_FLAGS,
  PREPRINT_REPOSITORIES,
  PUBLICATION_MODELS,
  PUBLISHING_PROCESS_STEPS,
  QUARTILES_AND_METRICS,
  STANDARD_MANUSCRIPT_SECTIONS,
  SUBMISSION_CHECKLIST_ITEMS,
  UGC_CARE_UPDATE_NOTICE,
  VERIFICATION_PORTALS,
  type DirectorySiteEntry,
} from "../publishDirectoryData";

export type DirectorySectionId =
  | "all"
  | "national_india"
  | "international"
  | "cs_ai"
  | "conferences"
  | "repositories"
  | "finders_verification"
  | "funding_ieee"
  | "budget_checklists"
  | "publishing_process";

const DIRECTORY_SECTION_PILLS: Array<{ id: DirectorySectionId; label: string }> = [
  { id: "all", label: "All Websites" },
  { id: "national_india", label: "National (India)" },
  { id: "international", label: "International Publishers" },
  { id: "cs_ai", label: "CS & AI Journals" },
  { id: "conferences", label: "Conferences" },
  { id: "repositories", label: "Repositories" },
  { id: "finders_verification", label: "Finders & Verification" },
  { id: "funding_ieee", label: "Funding (ONOS) & IEEE" },
  { id: "budget_checklists", label: "Budget & Checklists" },
  { id: "publishing_process", label: "Publishing Process" },
];

const SUBMISSION_CHECKLIST_STORAGE_KEY =
  "infinity_publish_guide_submission_checklist_v1";
const PREDATORY_FLAGS_STORAGE_KEY =
  "infinity_publish_guide_predatory_flags_v1";

function loadCheckedMap(storageKey: string): Record<string, boolean> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const normalized: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v === true) normalized[k] = true;
    }
    return normalized;
  } catch {
    return {};
  }
}

function saveCheckedMap(storageKey: string, map: Record<string, boolean>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function formatInr(amount: number): string {
  return `₹${new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount)}`;
}

function matchesSiteSearch(site: DirectorySiteEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    site.name.toLowerCase().includes(q) ||
    site.scope.toLowerCase().includes(q) ||
    site.publicationOptions.toLowerCase().includes(q) ||
    site.url.toLowerCase().includes(q) ||
    site.routeBadges.some((b) => b.toLowerCase().includes(q)) ||
    (site.highlightNote?.toLowerCase().includes(q) ?? false) ||
    (site.apcNote?.toLowerCase().includes(q) ?? false)
  );
}

interface DirectoryGuideScreenProps {
  onExploreQuery: (query: string) => void;
  onSeedDirectoryVenues?: () => void;
  isSeedingDirectory?: boolean;
  onErrorToast: (msg: string) => void;
}

interface DirectorySiteSectionProps {
  id: string;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  sites: DirectorySiteEntry[];
  noticeBanner?: {
    tone: "info" | "warning";
    title?: string;
    text: string;
    url?: string;
  };
  onExploreQuery: (query: string) => void;
  onErrorToast: (msg: string) => void;
}

const DirectorySiteSection: React.FC<DirectorySiteSectionProps> = React.memo(({
  id,
  title,
  subtitle,
  icon: Icon,
  sites,
  noticeBanner,
  onExploreQuery,
  onErrorToast,
}) => {
  if (sites.length === 0) return null;

  return (
    <CardPanel data-testid={id} className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-blue-600/10 dark:bg-cyan-500/15 border border-blue-500/20 flex items-center justify-center shrink-0">
            <Icon className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {title}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {subtitle}
            </p>
          </div>
        </div>
        <Badge variant="info">{sites.length} sites</Badge>
      </div>

      {noticeBanner && (
        <div
          className={`rounded-xl border px-3 py-2 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 ${
            noticeBanner.tone === "warning"
              ? "border-amber-300 dark:border-amber-700/70 bg-amber-50/80 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200"
              : "border-blue-200 dark:border-cyan-800/60 bg-blue-50/70 dark:bg-cyan-950/25 text-blue-900 dark:text-cyan-200"
          }`}
        >
          <div className="space-y-0.5">
            {noticeBanner.title && (
              <p className="font-semibold">{noticeBanner.title}</p>
            )}
            <p className="text-[11px] leading-relaxed">{noticeBanner.text}</p>
          </div>
          {noticeBanner.url && (
            <ExternalSafeLinkButton
              url={noticeBanner.url}
              label="Official Notice"
              onError={onErrorToast}
              className="shrink-0"
            />
          )}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
        {sites.map((site) => (
          <div
            key={site.id}
            data-testid={`directory-site-${site.id}`}
            className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-[#0F172A]/70 p-3 flex flex-col justify-between gap-2.5 hover:border-blue-400 dark:hover:border-cyan-500/60 transition-colors"
          >
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h4 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white leading-snug">
                  {site.name}
                </h4>
                {site.apcNote && (
                  <Badge variant="warning" size="sm">
                    {site.apcNote}
                  </Badge>
                )}
              </div>

              <div className="flex flex-wrap gap-1">
                {site.routeBadges.map((badgeLabel) => (
                  <Badge
                    key={badgeLabel}
                    variant={
                      badgeLabel.includes("Diamond") ||
                      badgeLabel.includes("Free")
                        ? "open-access"
                        : badgeLabel.includes("Gold OA")
                          ? "warning"
                          : badgeLabel.includes("India")
                            ? "info"
                            : "secondary"
                    }
                    size="sm"
                  >
                    {badgeLabel}
                  </Badge>
                ))}
              </div>

              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Scope:{" "}
                </span>
                {site.scope}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                <span className="font-semibold text-slate-600 dark:text-slate-300">
                  Route & Policy:{" "}
                </span>
                {site.publicationOptions}
              </p>
              {site.highlightNote && (
                <p className="text-[11px] rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-cyan-800 dark:text-cyan-200">
                  {site.highlightNote}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-800">
              <span className="text-[10px] font-mono text-slate-400 truncate max-w-[220px]">
                {site.url}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <ExternalSafeLinkButton
                  url={site.url}
                  label="Official Site"
                  onError={onErrorToast}
                />
                <Button
                  type="button"
                  size="xs"
                  variant="primary"
                  onClick={() => onExploreQuery(site.searchQuery || site.name)}
                  className="bg-[#2563EB] hover:bg-blue-700 text-white"
                >
                  <Compass className="w-3 h-3" />
                  <span>Explore Live</span>
                </Button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </CardPanel>
  );
});

const BudgetCalculatorCard: React.FC = () => {
  const [feeUsdInput, setFeeUsdInput] = useState("2160");
  const [exchangeRateInput, setExchangeRateInput] = useState("85");
  const [taxPctInput, setTaxPctInput] = useState("18");
  const [waiverPctInput, setWaiverPctInput] = useState("0");

  const budgetCalc = useMemo(() => {
    const rawFee = Number(feeUsdInput);
    const rawRate = Number(exchangeRateInput);
    const rawTax = Number(taxPctInput);
    const rawWaiver = Number(waiverPctInput);

    const feeUsd = Number.isFinite(rawFee) && rawFee > 0 ? rawFee : 0;
    const rate = Number.isFinite(rawRate) && rawRate > 0 ? rawRate : 0;
    const taxPct = Number.isFinite(rawTax) && rawTax > 0 ? rawTax : 0;
    const waiverPct = Number.isFinite(rawWaiver)
      ? Math.min(Math.max(rawWaiver, 0), 100)
      : 0;

    const discountedUsd = feeUsd * (1 - waiverPct / 100);
    const baseInr = discountedUsd * rate;
    const taxInr = baseInr * (taxPct / 100);
    const totalInr = baseInr + taxInr;

    return {
      feeUsd,
      rate,
      taxPct,
      waiverPct,
      discountedUsd,
      baseInr,
      taxInr,
      totalInr,
    };
  }, [feeUsdInput, exchangeRateInput, taxPctInput, waiverPctInput]);

  return (
    <CardPanel
      data-testid="budget-calculator-card"
      className="p-4 space-y-4 border-blue-200/80 dark:border-cyan-800/60"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-blue-600/10 dark:bg-cyan-500/15 flex items-center justify-center">
            <Calculator className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Publication Budget Calculator (USD → INR)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Estimate INR outlay including exchange rate, tax/GST, and waivers,
              compared against $0 free routes.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => {
              setFeeUsdInput("2160");
              setWaiverPctInput("0");
            }}
          >
            IEEE Access ($2,160)
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => {
              setFeeUsdInput("0");
              setWaiverPctInput("0");
            }}
          >
            Diamond / Hybrid Traditional ($0)
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="space-y-1">
          <label
            htmlFor="pg-calc-fee-usd"
            className="block font-semibold text-slate-700 dark:text-slate-200"
          >
            Fee (USD)
          </label>
          <input
            id="pg-calc-fee-usd"
            type="number"
            min={0}
            step="any"
            value={feeUsdInput}
            onChange={(e) => setFeeUsdInput(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="space-y-1">
          <label
            htmlFor="pg-calc-exchange-rate"
            className="block font-semibold text-slate-700 dark:text-slate-200"
          >
            Exchange Rate (INR/USD, illustrative)
          </label>
          <input
            id="pg-calc-exchange-rate"
            type="number"
            min={0}
            step="any"
            value={exchangeRateInput}
            onChange={(e) => setExchangeRateInput(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="space-y-1">
          <label
            htmlFor="pg-calc-tax-pct"
            className="block font-semibold text-slate-700 dark:text-slate-200"
          >
            Tax (%)
          </label>
          <input
            id="pg-calc-tax-pct"
            type="number"
            min={0}
            step="any"
            value={taxPctInput}
            onChange={(e) => setTaxPctInput(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="space-y-1">
          <label
            htmlFor="pg-calc-waiver-pct"
            className="block font-semibold text-slate-700 dark:text-slate-200"
          >
            Waiver / Discount (%)
          </label>
          <input
            id="pg-calc-waiver-pct"
            type="number"
            min={0}
            max={100}
            step="any"
            value={waiverPctInput}
            onChange={(e) => setWaiverPctInput(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <div className="lg:col-span-2 rounded-xl border border-blue-200 dark:border-cyan-700/60 bg-blue-50/70 dark:bg-[#0F172A] p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="space-y-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-700 dark:text-cyan-300">
              Estimated Total Payable (INR)
            </span>
            <p
              data-testid="budget-calculator-inr-total"
              className="text-2xl font-bold text-slate-900 dark:text-white font-mono"
            >
              {formatInr(budgetCalc.totalInr)}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Net USD after {budgetCalc.waiverPct}% waiver:{" "}
              <span className="font-semibold">
                $
                {budgetCalc.discountedUsd.toLocaleString(undefined, {
                  maximumFractionDigits: 2,
                })}
              </span>{" "}
              · Base: {formatInr(budgetCalc.baseInr)} · Tax ({budgetCalc.taxPct}%):{" "}
              {formatInr(budgetCalc.taxInr)}
            </p>
          </div>
          <Badge variant="outline" size="md">
            Illustrative rate: ₹{budgetCalc.rate}/USD
          </Badge>
        </div>

        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/25 p-3.5 space-y-1 text-xs">
          <p className="font-bold text-emerald-800 dark:text-emerald-300">
            Free Comparison Alternatives (₹0)
          </p>
          <p className="text-[11px] text-emerald-900/90 dark:text-emerald-200 leading-relaxed">
            JMLR, TMLR, CSIR-NIScPR (IJEMS/IJBB/IJEB), IJMR, INSA Proceedings, or
            Hybrid IEEE/Elsevier/Springer traditional subscription tracks cost{" "}
            <strong>₹0 mandatory APC</strong> — saving{" "}
            <strong>{formatInr(budgetCalc.totalInr)}</strong>.
          </p>
        </div>
      </div>
    </CardPanel>
  );
};

const SubmissionChecklistCard: React.FC = () => {
  const [submissionChecked, setSubmissionChecked] = useState<
    Record<string, boolean>
  >(() => loadCheckedMap(SUBMISSION_CHECKLIST_STORAGE_KEY));

  const submissionReadyCount = useMemo(
    () =>
      SUBMISSION_CHECKLIST_ITEMS.filter((item) => submissionChecked[item.id])
        .length,
    [submissionChecked]
  );

  const toggleSubmissionItem = (id: string) => {
    setSubmissionChecked((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      saveCheckedMap(SUBMISSION_CHECKLIST_STORAGE_KEY, next);
      return next;
    });
  };

  const resetSubmissionChecklist = () => {
    setSubmissionChecked({});
    saveCheckedMap(SUBMISSION_CHECKLIST_STORAGE_KEY, {});
  };

  return (
    <CardPanel data-testid="submission-checklist-card" className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ListChecks className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Submission Preparation Checklist (12 Items)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Saved automatically in local browser storage before final portal upload.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge
            data-testid="submission-checklist-progress"
            variant={
              submissionReadyCount === SUBMISSION_CHECKLIST_ITEMS.length
                ? "success"
                : "info"
            }
          >
            {submissionReadyCount}/{SUBMISSION_CHECKLIST_ITEMS.length} ready
          </Badge>
          {submissionReadyCount > 0 && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={resetSubmissionChecklist}
            >
              Reset
            </Button>
          )}
        </div>
      </div>

      <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
        <div
          className="h-full bg-[#2563EB] dark:bg-cyan-400 transition-all"
          style={{
            width: `${Math.round(
              (submissionReadyCount / SUBMISSION_CHECKLIST_ITEMS.length) * 100
            )}%`,
          }}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {SUBMISSION_CHECKLIST_ITEMS.map((item) => {
          const checked = Boolean(submissionChecked[item.id]);
          return (
            <label
              key={item.id}
              className={`flex items-start gap-2.5 rounded-xl border p-2.5 cursor-pointer transition-colors ${
                checked
                  ? "border-emerald-300 dark:border-emerald-700/70 bg-emerald-50/60 dark:bg-emerald-950/25"
                  : "border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-[#0F172A]/60 hover:border-blue-300"
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggleSubmissionItem(item.id)}
                className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
              />
              <div className="space-y-0.5 text-xs min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {item.title}
                  </span>
                  <Badge variant="outline" size="sm">
                    {item.category}
                  </Badge>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {item.detail}
                </p>
              </div>
            </label>
          );
        })}
      </div>
    </CardPanel>
  );
};

const PredatoryFlagsCard: React.FC = () => {
  const [predatoryChecked, setPredatoryChecked] = useState<
    Record<string, boolean>
  >(() => loadCheckedMap(PREDATORY_FLAGS_STORAGE_KEY));

  const predatoryFlagCount = useMemo(
    () => PREDATORY_RED_FLAGS.filter((item) => predatoryChecked[item.id]).length,
    [predatoryChecked]
  );

  const togglePredatoryItem = (id: string) => {
    setPredatoryChecked((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      saveCheckedMap(PREDATORY_FLAGS_STORAGE_KEY, next);
      return next;
    });
  };

  return (
    <CardPanel data-testid="predatory-red-flags-card" className="p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400" />
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Predatory Journal Red-Flag Verification Checklist (10 Warning Signs)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Check any red flag observed on a target website — even one signal
              warrants independent verification.
            </p>
          </div>
        </div>
        <Badge variant={predatoryFlagCount > 0 ? "destructive" : "success"}>
          {predatoryFlagCount}/{PREDATORY_RED_FLAGS.length} flagged
        </Badge>
      </div>

      {predatoryFlagCount > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 dark:border-rose-700/70 bg-rose-50 dark:bg-rose-950/35 px-3 py-2 text-xs text-rose-800 dark:text-rose-200"
        >
          <strong>Caution:</strong> {predatoryFlagCount} predatory warning sign(s)
          flagged. Do not submit or pay fees until verified directly in Scopus
          Sources, Clarivate MJL, DOAJ, and ISSN Portal.
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {PREDATORY_RED_FLAGS.map((flag) => {
          const checked = Boolean(predatoryChecked[flag.id]);
          return (
            <label
              key={flag.id}
              className={`flex items-start gap-2.5 rounded-xl border p-2.5 cursor-pointer transition-colors ${
                checked
                  ? "border-rose-300 dark:border-rose-700/70 bg-rose-50/60 dark:bg-rose-950/25"
                  : "border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-[#0F172A]/60 hover:border-amber-400"
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => togglePredatoryItem(flag.id)}
                className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-rose-600 focus:ring-rose-500"
              />
              <div className="space-y-0.5 text-xs min-w-0">
                <p className="font-semibold text-slate-900 dark:text-white">
                  {flag.title}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {flag.detail}
                </p>
                <p className="text-[11px] text-blue-700 dark:text-cyan-300">
                  Verify: {flag.verifyAction}
                </p>
              </div>
            </label>
          );
        })}
      </div>
    </CardPanel>
  );
};

export const DirectoryGuideScreen: React.FC<DirectoryGuideScreenProps> = ({
  onExploreQuery,
  onSeedDirectoryVenues,
  isSeedingDirectory = false,
  onErrorToast,
}) => {
  const [activeSection, setActiveSection] = useState<DirectorySectionId>("all");
  const [searchQuery, setSearchQuery] = useState("");

  // Filtered site lists
  const filteredFreeIndian = useMemo(
    () => FREE_INDIAN_JOURNALS.filter((s) => matchesSiteSearch(s, searchQuery)),
    [searchQuery]
  );
  const filteredIndianOrgs = useMemo(
    () =>
      INDIAN_NATIONAL_ORGANIZATIONS.filter((s) =>
        matchesSiteSearch(s, searchQuery)
      ),
    [searchQuery]
  );
  const filteredInternational = useMemo(
    () =>
      INTERNATIONAL_PUBLISHERS.filter((s) =>
        matchesSiteSearch(s, searchQuery)
      ),
    [searchQuery]
  );
  const filteredCsAi = useMemo(
    () =>
      CS_AI_CORE_JOURNALS.filter((s) => matchesSiteSearch(s, searchQuery)),
    [searchQuery]
  );
  const filteredConferences = useMemo(
    () =>
      CONFERENCE_PLATFORMS.filter((s) => matchesSiteSearch(s, searchQuery)),
    [searchQuery]
  );
  const filteredRepositories = useMemo(
    () =>
      PREPRINT_REPOSITORIES.filter((s) => matchesSiteSearch(s, searchQuery)),
    [searchQuery]
  );
  const filteredFinders = useMemo(
    () =>
      JOURNAL_FINDER_TOOLS.filter((s) => matchesSiteSearch(s, searchQuery)),
    [searchQuery]
  );
  const filteredVerification = useMemo(
    () =>
      VERIFICATION_PORTALS.filter((s) => matchesSiteSearch(s, searchQuery)),
    [searchQuery]
  );
  const filteredIeee = useMemo(
    () =>
      IEEE_OFFICIAL_RESOURCES.filter((s) => matchesSiteSearch(s, searchQuery)),
    [searchQuery]
  );
  const filteredOnos = useMemo(
    () =>
      INDIA_ONOS_FUNDING_LINKS.filter((s) =>
        matchesSiteSearch(s, searchQuery)
      ),
    [searchQuery]
  );

  const showSection = (target: DirectorySectionId) =>
    activeSection === "all" || activeSection === target;

  const totalMatchedSites =
    filteredFreeIndian.length +
    filteredIndianOrgs.length +
    filteredInternational.length +
    filteredCsAi.length +
    filteredConferences.length +
    filteredRepositories.length +
    filteredFinders.length +
    filteredVerification.length +
    filteredIeee.length +
    filteredOnos.length;

  return (
    <div data-testid="directory-guide-screen" className="space-y-4">
      {/* Hero Banner & Search + Section Filter Pills */}
      <CardPanel className="p-4 space-y-3 bg-gradient-to-br from-slate-900 via-[#0F172A] to-[#1E293B] text-white border-slate-700/80">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              <Sparkles className="w-3 h-3" />
              <span>2026 Publishing Infrastructure & Reference Hub</span>
            </div>
            <h2 className="text-base sm:text-lg font-bold text-white">
              Website Directory & Complete Publishing Guide
            </h2>
            <p className="text-xs text-slate-300 max-w-3xl leading-relaxed">
              Verified official portals for Indian national societies, international
              publishers, CS/AI journals, conferences, preprints, verification
              registries, ONOS/IEEE guidance, USD → INR budgeting, and pre-submission
              checklists.
            </p>
          </div>

          {onSeedDirectoryVenues && (
            <Button
              type="button"
              size="sm"
              variant="primary"
              isLoading={isSeedingDirectory}
              onClick={onSeedDirectoryVenues}
              className="bg-[#2563EB] hover:bg-blue-700 text-white shrink-0"
            >
              <Database className="w-3.5 h-3.5" />
              <span>Load National & CS/AI Directory</span>
            </Button>
          )}
        </div>

        {/* Search Input */}
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search publishing directory websites and resources"
              placeholder="Search websites, publishers, Indian journals, IEEE, DOAJ, Scopus, arXiv..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-700 bg-slate-900/90 text-xs sm:text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-400"
            />
          </div>
          {searchQuery.trim() && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setSearchQuery("")}
              className="border-slate-600 text-slate-200 hover:bg-slate-800"
            >
              Clear ({totalMatchedSites} sites)
            </Button>
          )}
        </div>

        {/* Section Switcher Pills */}
        <div
          role="tablist"
          aria-label="Publishing directory sections"
          className="flex flex-wrap gap-1.5 pt-1"
        >
          {DIRECTORY_SECTION_PILLS.map((pill) => {
            const active = activeSection === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveSection(pill.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-[#2563EB] text-white shadow-2xs"
                    : "bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white border border-slate-700/70"
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </CardPanel>

      {/* Critical UGC-CARE Feb 11, 2025 Notice */}
      {(activeSection === "all" ||
        activeSection === "national_india" ||
        activeSection === "finders_verification" ||
        activeSection === "budget_checklists") && (
        <div
          role="alert"
          data-testid="ugc-care-notice"
          className="rounded-2xl border border-amber-300 dark:border-amber-700/80 bg-amber-50/90 dark:bg-amber-950/40 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs">
              <p className="font-bold text-amber-900 dark:text-amber-200">
                {UGC_CARE_UPDATE_NOTICE.title}
              </p>
              <p className="text-amber-800 dark:text-amber-300 leading-relaxed">
                {UGC_CARE_UPDATE_NOTICE.summary}
              </p>
            </div>
          </div>
          <ExternalSafeLinkButton
            url={UGC_CARE_UPDATE_NOTICE.officialUrl}
            label="UGC Official Portal"
            onError={onErrorToast}
            className="shrink-0"
          />
        </div>
      )}

      {/* Publication Models Matrix (7 rows) */}
      {(activeSection === "all" || activeSection === "publishing_process") && (
        <CardPanel data-testid="publication-models-table" className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Publication Models & Cost Comparison (Free to Read vs Free to Publish)
              </h3>
            </div>
            <Badge variant="info">{PUBLICATION_MODELS.length} models</Badge>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3 font-semibold">Model</th>
                  <th className="py-2 pr-3 font-semibold">Author Pays</th>
                  <th className="py-2 pr-3 font-semibold">Reader Pays</th>
                  <th className="py-2 pr-3 font-semibold">Access</th>
                  <th className="py-2 font-semibold">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {PUBLICATION_MODELS.map((row) => (
                  <tr key={row.id}>
                    <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                      {row.model}
                    </td>
                    <td className="py-2 pr-3 text-slate-700 dark:text-slate-300">
                      {row.authorPays}
                    </td>
                    <td className="py-2 pr-3 text-slate-700 dark:text-slate-300">
                      {row.readerPays}
                    </td>
                    <td className="py-2 pr-3 text-slate-700 dark:text-slate-300">
                      {row.accessType}
                    </td>
                    <td className="py-2 text-slate-500 dark:text-slate-400">
                      {row.notes}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardPanel>
      )}

      {/* National (India): 5 Verified Free Journals + 12 National Organizations */}
      {showSection("national_india") && (
        <>
          <DirectorySiteSection
            id="free-indian-journals-section"
            title="Verified Free Indian Journals (Diamond OA — $0 Author Fee)"
            subtitle="Direct Indian academy and research-council journals free to publish and free to read"
            icon={Landmark}
            sites={filteredFreeIndian}
            onExploreQuery={onExploreQuery}
            onErrorToast={onErrorToast}
          />
          <DirectorySiteSection
            id="indian-organizations-section"
            title="Indian National Academic Organizations & Societies (12 Portals)"
            subtitle="CSIR-NIScPR, Indian Academy of Sciences, INSA, ICMR, ICAR, ISI, IEI, CSI, IMS, ICS, Current Science & EPW"
            icon={Landmark}
            sites={filteredIndianOrgs}
            noticeBanner={{
              tone: "info",
              title: "About Organization Homepages",
              text: INDIAN_ORGANIZATIONS_NOTE,
            }}
            onExploreQuery={onExploreQuery}
            onErrorToast={onErrorToast}
          />
        </>
      )}

      {/* International Publishers (20 sites) */}
      {showSection("international") && (
        <DirectorySiteSection
          id="international-publishers-section"
          title="International Publishers & Platforms (20 Official Sites)"
          subtitle="Major scholarly publishers including ACM's January 1, 2026 transition to 100% Open Access"
          icon={Globe}
          sites={filteredInternational}
          onExploreQuery={onExploreQuery}
          onErrorToast={onErrorToast}
        />
      )}

      {/* CS & AI Core Journals (20 titles) */}
      {showSection("cs_ai") && (
        <DirectorySiteSection
          id="cs-ai-journals-section"
          title="Computer Science, AI & Multidisciplinary Target Journals (20 Titles)"
          subtitle="Diamond OA (JMLR, TMLR), IEEE Transactions ($0 subscription track), IEEE Access ($2,160 OA), Elsevier AI titles, Nature/PLOS/MDPI & Sādhanā"
          icon={BookMarked}
          sites={filteredCsAi}
          onExploreQuery={onExploreQuery}
          onErrorToast={onErrorToast}
        />
      )}

      {/* Conference Platforms (11) */}
      {showSection("conferences") && (
        <DirectorySiteSection
          id="conferences-section"
          title="Conferences & Proceedings Platforms (11 Official Hubs)"
          subtitle="IEEE, ACM, Springer LNCS, NeurIPS, ICML, ICLR, CVPR, AAAI, ACL, WikiCFP & IndiaBioscience"
          icon={Award}
          sites={filteredConferences}
          onExploreQuery={onExploreQuery}
          onErrorToast={onErrorToast}
        />
      )}

      {/* Preprint & Institutional Repositories (8) */}
      {showSection("repositories") && (
        <DirectorySiteSection
          id="repositories-section"
          title="Preprint Servers & Open Repositories (8 Platforms)"
          subtitle="arXiv, bioRxiv, medRxiv, SSRN, Zenodo, OSF, HAL & Shodhganga (INFLIBNET)"
          icon={Database}
          sites={filteredRepositories}
          onExploreQuery={onExploreQuery}
          onErrorToast={onErrorToast}
        />
      )}

      {/* Finders & Verification Portals + Quartiles & Metrics */}
      {showSection("finders_verification") && (
        <>
          <DirectorySiteSection
            id="journal-finders-section"
            title="Official Journal Finder & Matching Tools (7 Tools)"
            subtitle="Match manuscript title & abstract across IEEE, Elsevier, Springer Nature, Wiley, Taylor & Francis, DOAJ & JANE"
            icon={Search}
            sites={filteredFinders}
            onExploreQuery={onExploreQuery}
            onErrorToast={onErrorToast}
          />
          <DirectorySiteSection
            id="verification-portals-section"
            title="Indexing, Metrics & Integrity Verification Portals (14 Official Sites)"
            subtitle="Scopus Sources, Web of Science MJL, SCImago, DOAJ, Crossref, OpenAlex, Google Scholar, PubMed, DBLP, Semantic Scholar, ISSN, COPE, Think. Check. Submit. & UGC"
            icon={ShieldCheck}
            sites={filteredVerification}
            onExploreQuery={onExploreQuery}
            onErrorToast={onErrorToast}
          />
          <CardPanel data-testid="quartiles-metrics-section" className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Quartiles (Q1–Q4) & Bibliometric Metrics Glossary
                </h3>
              </div>
              <Badge variant="info">{QUARTILES_AND_METRICS.length} definitions</Badge>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {QUARTILES_AND_METRICS.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-[#0F172A]/70 p-3 space-y-1 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-900 dark:text-white">
                      {item.term}
                    </span>
                    <Badge variant="outline" size="sm">
                      {item.category}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    {item.summary}
                  </p>
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Check: {item.caution}
                  </p>
                </div>
              ))}
            </div>
          </CardPanel>
        </>
      )}

      {/* Funding (ONOS), India Starting Strategy & IEEE Official Resources */}
      {showSection("funding_ieee") && (
        <>
          <DirectorySiteSection
            id="onos-funding-section"
            title="India ONOS & National Research Funding Links (3 Official Portals)"
            subtitle="One Nation One Subscription, INFLIBNET Centre & ANRF/SERB institutional support"
            icon={IndianRupee}
            sites={filteredOnos}
            noticeBanner={{
              tone: "warning",
              title: "ONOS & APC Eligibility Caveat",
              text: INDIA_ONOS_CAVEAT,
            }}
            onExploreQuery={onExploreQuery}
            onErrorToast={onErrorToast}
          />
          <DirectorySiteSection
            id="ieee-resources-section"
            title="IEEE Official Publishing Resources (10 Links)"
            subtitle="Complete IEEE author lifecycle from Publication Recommender and Templates to APCs and PDF eXpress"
            icon={Globe}
            sites={filteredIeee}
            noticeBanner={{
              tone: "info",
              title: "IEEE Hybrid vs Open Access Note",
              text: IEEE_PROCESS_NOTE,
            }}
            onExploreQuery={onExploreQuery}
            onErrorToast={onErrorToast}
          />
          <CardPanel data-testid="india-strategy-table" className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GitBranch className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Recommended Publishing Strategy for Indian & Budget-Conscious Researchers
                </h3>
              </div>
              <Badge variant="info">{INDIA_STARTING_STRATEGY.length} tracks</Badge>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-3 font-semibold">#</th>
                    <th className="py-2 pr-3 font-semibold">Scenario</th>
                    <th className="py-2 pr-3 font-semibold">Recommended Path</th>
                    <th className="py-2 pr-3 font-semibold">Author Cost</th>
                    <th className="py-2 font-semibold">Key Guidance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {INDIA_STARTING_STRATEGY.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 pr-3 font-bold text-blue-600 dark:text-cyan-400">
                        {row.priority}
                      </td>
                      <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">
                        {row.scenario}
                      </td>
                      <td className="py-2 pr-3 text-slate-700 dark:text-slate-300">
                        {row.recommendedPath}
                      </td>
                      <td className="py-2 pr-3 font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                        {row.expectedAuthorCost}
                      </td>
                      <td className="py-2 text-slate-500 dark:text-slate-400">
                        {row.notes}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardPanel>
        </>
      )}

      {/* Budget Calculator (USD -> INR) & Interactive Checklists */}
      {(activeSection === "all" || activeSection === "budget_checklists") && (
        <div className="space-y-4">
          <BudgetCalculatorCard />
          <SubmissionChecklistCard />
          <PredatoryFlagsCard />
        </div>
      )}

      {/* Step-by-Step Publishing Process (Steps 1-6 + 16 Sections + Peer Review Table) */}
      {(activeSection === "all" || activeSection === "publishing_process") && (
        <div className="space-y-4">
          <CardPanel
            data-testid="publishing-process-steps"
            className="p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileCheck2 className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Step-by-Step Research Publication Workflow (Steps 1–6)
                </h3>
              </div>
              <Badge variant="info">6 phases</Badge>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {PUBLISHING_PROCESS_STEPS.map((step) => (
                <div
                  key={step.stepNumber}
                  className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-[#0F172A]/70 p-3 space-y-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-[#2563EB] text-white text-xs font-bold flex items-center justify-center shrink-0">
                      {step.stepNumber}
                    </span>
                    <h4 className="font-bold text-slate-900 dark:text-white">
                      {step.title}
                    </h4>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    {step.summary}
                  </p>
                  <ul className="space-y-1 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                    {step.deliverables.map((d) => (
                      <li
                        key={d}
                        className="flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-slate-400"
                      >
                        <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0 mt-0.5" />
                        <span>{d}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </CardPanel>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* 16 Standard Manuscript Sections */}
            <CardPanel
              data-testid="standard-sections-card"
              className="p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  16 Standard Research Paper Sections
                </h3>
                <Badge variant="secondary">16 sections</Badge>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                {STANDARD_MANUSCRIPT_SECTIONS.map((sec) => (
                  <div
                    key={sec}
                    className="rounded-lg border border-slate-200 dark:border-slate-700/70 bg-slate-50/70 dark:bg-[#0F172A]/60 px-2.5 py-1.5 text-slate-700 dark:text-slate-200 font-medium"
                  >
                    {sec}
                  </div>
                ))}
              </div>
            </CardPanel>

            {/* Peer Review Status Table */}
            <CardPanel
              data-testid="peer-review-status-table"
              className="p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Peer Review Portal Status Guide
                </h3>
                <Badge variant="secondary">
                  {PEER_REVIEW_STATUS_TABLE.length} statuses
                </Badge>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                      <th className="py-1.5 pr-2 font-semibold">Status</th>
                      <th className="py-1.5 pr-2 font-semibold">Meaning</th>
                      <th className="py-1.5 font-semibold">Author Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {PEER_REVIEW_STATUS_TABLE.map((row) => (
                      <tr key={row.status}>
                        <td className="py-2 pr-2 font-semibold text-slate-900 dark:text-white">
                          {row.status}
                        </td>
                        <td className="py-2 pr-2 text-slate-600 dark:text-slate-300">
                          {row.meaning}
                        </td>
                        <td className="py-2 text-slate-500 dark:text-slate-400">
                          {row.authorAction}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardPanel>
          </div>
        </div>
      )}
    </div>
  );
};
