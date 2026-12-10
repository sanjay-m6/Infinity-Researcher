import React from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  Database,
  FileSearch,
  MessageSquare,
  ShieldAlert,
  Sparkles,
  Upload,
} from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { isTauriEnvironment } from "../../../lib/tauri-bridge";
import {
  PUBLISH_GUIDE_OFFLINE_MESSAGE,
  type ComplianceReport,
  type GuidanceSession,
  type ManuscriptAnalysis,
  type PublishNotification,
  type VenueRecommendation,
  type VenueRecord,
} from "../../../lib/desktop-api/publishGuide";
import type { PublishGuideTab } from "../publishGuideStore";
import {
  formatShortDateTime,
  getComplianceOverallMeta,
  getNotificationSeverityMeta,
} from "../publishGuideFormatters";
import {
  CardPanel,
  FreeReadVsPublishBadges,
  PublicationRouteBadge,
  VenueStatusBadge,
} from "../components/PublishGuideSharedUi";

interface OverviewDashboardScreenProps {
  analyses: ManuscriptAnalysis[];
  selectedAnalysis: ManuscriptAnalysis | null;
  venues: VenueRecord[];
  recommendations: VenueRecommendation[];
  notifications: PublishNotification[];
  unreadCount: number;
  complianceReports: ComplianceReport[];
  guidanceSessions: GuidanceSession[];
  isLoading: boolean;
  onNavigateTab: (tab: PublishGuideTab, venueId?: string) => void;
  onSelectAnalysis: (analysisId: string) => void;
  onSeedBundledVenues: () => void;
  onTriggerUpload: () => void;
  onFindSuitablePublications: () => void;
}

const FEE_ROUTE_MATRIX = [
  {
    route: "Diamond OA",
    freeToRead: "Yes (Open Access)",
    freeToPublish: "Yes ($0 Mandatory Fee)",
    notes: "Funded by societies, universities, or grants; verify scope & quality.",
  },
  {
    route: "Green OA",
    freeToRead: "Yes (Repository Version)",
    freeToPublish: "Yes (Self-Archived)",
    notes: "Deposit accepted manuscript in institutional/subject repository per policy.",
  },
  {
    route: "Subscription",
    freeToRead: "No (Subscriber Paywall)",
    freeToPublish: "Typically Free (Check Color/Page Fees)",
    notes: "Readers/libraries pay; verify extra page or color figure fees.",
  },
  {
    route: "Hybrid",
    freeToRead: "Optional OA / Paywalled Default",
    freeToPublish: "Free for Subscription · APC for OA",
    notes: "Authors choose traditional closed track ($0) or paid OA APC.",
  },
  {
    route: "Gold OA",
    freeToRead: "Yes (Immediate Open Access)",
    freeToPublish: "No (Author APC Unless Waived)",
    notes: "Check institutional agreements or low-income APC waivers before submitting.",
  },
];

export const OverviewDashboardScreen: React.FC<OverviewDashboardScreenProps> = ({
  analyses,
  selectedAnalysis,
  venues,
  recommendations,
  notifications,
  unreadCount,
  complianceReports,
  guidanceSessions,
  isLoading,
  onNavigateTab,
  onSelectAnalysis,
  onSeedBundledVenues,
  onTriggerUpload,
  onFindSuitablePublications,
}) => {
  const followedVenues = venues.filter((v) => v.is_followed);
  const verificationAlerts = venues.filter(
    (v) =>
      v.verification_status === "caution" ||
      v.verification_status === "predatory_risk"
  );
  const latestReport = complianceReports[0] ?? null;

  return (
    <div className="space-y-5">
      {!isTauriEnvironment() && venues.length === 0 && analyses.length === 0 && (
        <div
          role="status"
          className="rounded-xl border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div>
            <p className="font-semibold">Offline / Browser Preview Mode</p>
            <p className="mt-0.5 opacity-90">{PUBLISH_GUIDE_OFFLINE_MESSAGE}</p>
          </div>
        </div>
      )}

      {/* Hero / Quick Actions */}
      <CardPanel className="p-5 bg-gradient-to-br from-blue-50/70 via-white to-cyan-50/50 dark:from-[#0F172A] dark:via-[#1E293B] dark:to-[#101827]">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-blue-600/10 text-blue-700 dark:bg-cyan-500/15 dark:text-cyan-300 border border-blue-500/25">
              <Sparkles className="w-3 h-3" />
              <span>Evidence-Grounded Publication Intelligence</span>
            </div>
            <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              Infinity Publish Guide
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Analyze manuscripts locally, distinguish free-to-read from free-to-publish
              models, verify journals against official registries, monitor live author
              guidelines, and audit submission readiness before submitting.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={onTriggerUpload}
              className="bg-[#2563EB] hover:bg-blue-700 text-white"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload & Analyze Paper</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onNavigateTab("explorer")}
            >
              <Compass className="w-3.5 h-3.5" />
              <span>Explore Venues</span>
            </Button>
            {venues.length === 0 && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                isLoading={isLoading}
                onClick={onSeedBundledVenues}
              >
                <Database className="w-3.5 h-3.5" />
                <span>Seed Bundled Venues</span>
              </Button>
            )}
          </div>
        </div>
      </CardPanel>

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <CardPanel className="p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Analyzed Papers</span>
            <FileSearch className="w-4 h-4 text-blue-600 dark:text-cyan-400" />
          </div>
          <p className="mt-1.5 text-xl font-bold text-slate-900 dark:text-white">
            {analyses.length}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {selectedAnalysis
              ? `Active: ${selectedAnalysis.title || selectedAnalysis.file_name}`
              : "No active manuscript"}
          </p>
        </CardPanel>

        <CardPanel className="p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Tracked Venues</span>
            <BookOpen className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <p className="mt-1.5 text-xl font-bold text-slate-900 dark:text-white">
            {followedVenues.length}
            <span className="text-xs font-normal text-slate-400 ml-1.5">
              / {venues.length} indexed
            </span>
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Live guideline monitors
          </p>
        </CardPanel>

        <CardPanel className="p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Guideline Alerts</span>
            <Bell className="w-4 h-4 text-amber-500" />
          </div>
          <p className="mt-1.5 text-xl font-bold text-slate-900 dark:text-white">
            {unreadCount}
            <span className="text-xs font-normal text-slate-400 ml-1.5">unread</span>
          </p>
          <button
            type="button"
            onClick={() => onNavigateTab("notifications")}
            className="text-[11px] text-blue-600 dark:text-cyan-300 hover:underline mt-0.5 cursor-pointer"
          >
            Open alerts inbox →
          </button>
        </CardPanel>

        <CardPanel className="p-3.5">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Latest Readiness</span>
            <ClipboardCheck className="w-4 h-4 text-emerald-500" />
          </div>
          <p className="mt-1.5 text-xl font-bold text-slate-900 dark:text-white">
            {latestReport ? `${Math.round(latestReport.score)}%` : "—"}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {latestReport
              ? getComplianceOverallMeta(latestReport.overall_status).label
              : "Run readiness audit"}
          </p>
        </CardPanel>
      </div>

      {/* Main Two-Column Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* Recently Analyzed Papers */}
        <CardPanel className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Recently Analyzed Papers
            </h3>
            <button
              type="button"
              onClick={() => onNavigateTab("analysis")}
              className="text-xs text-blue-600 dark:text-cyan-300 hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Inspect</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {analyses.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 p-4 text-xs text-slate-500 dark:text-slate-400">
              Upload a PDF or DOCX manuscript from the left rail to extract structure,
              references, declarations, and find verified venues.
            </div>
          ) : (
            <div className="space-y-2">
              {analyses.slice(0, 4).map((a) => (
                <div
                  key={a.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-700/70 p-3 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-900/50"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {a.title || a.file_name}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {a.research_domain || "Domain pending"} ·{" "}
                      {a.metrics ? `${a.metrics.word_count.toLocaleString()} words` : a.file_type}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {a.requires_ocr && <Badge variant="warning">OCR Needed</Badge>}
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        onSelectAnalysis(a.id);
                        onNavigateTab("analysis");
                      }}
                    >
                      Open
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardPanel>

        {/* Recommended Venues Preview */}
        <CardPanel className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Recommended Journals & Conferences
            </h3>
            <button
              type="button"
              onClick={onFindSuitablePublications}
              className="text-xs text-blue-600 dark:text-cyan-300 hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <span>{recommendations.length > 0 ? "View all" : "Generate matches"}</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {recommendations.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 p-4 text-xs text-slate-500 dark:text-slate-400 space-y-2">
              <p>
                Select an analyzed manuscript and click{" "}
                <strong>Find Suitable Publications</strong> to rank verified journals and
                conferences by topic, scope, credibility, and fee fit.
              </p>
              {selectedAnalysis && (
                <Button
                  type="button"
                  size="xs"
                  variant="primary"
                  onClick={onFindSuitablePublications}
                  className="bg-[#2563EB] text-white"
                >
                  Find Suitable Publications
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              {recommendations.slice(0, 3).map((rec) => (
                <div
                  key={rec.venue.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-700/70 p-3 space-y-1.5 bg-slate-50/70 dark:bg-slate-900/50"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onNavigateTab("details", rec.venue.id)}
                      className="text-xs font-semibold text-slate-900 dark:text-white hover:text-blue-600 dark:hover:text-cyan-300 text-left cursor-pointer"
                    >
                      {rec.venue.name}
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Badge variant="info">
                        {Math.round(rec.match_score)}% fit
                      </Badge>
                      <VenueStatusBadge status={rec.venue.verification_status} />
                    </div>
                  </div>
                  <FreeReadVsPublishBadges venue={rec.venue} />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {rec.estimated_cost_label}
                  </p>
                </div>
              ))}
            </div>
          )}
        </CardPanel>
      </div>

      {/* Free vs Paid Publication Route Comparison Matrix */}
      <CardPanel className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Free vs. Paid Publication Route Comparison Matrix
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Open Access (Free to Read) is separate from Author Cost (Free to Publish).
            </p>
          </div>
          <PublicationRouteBadge
            venue={
              venues[0] ??
              ({
                publication_route: "diamond_oa",
              } as VenueRecord)
            }
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                <th className="py-2 pr-3 font-semibold">Route</th>
                <th className="py-2 pr-3 font-semibold">Free to Read?</th>
                <th className="py-2 pr-3 font-semibold">Free to Publish?</th>
                <th className="py-2 font-semibold">Author Guidance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {FEE_ROUTE_MATRIX.map((row) => (
                <tr key={row.route}>
                  <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {row.route}
                  </td>
                  <td className="py-2 pr-3 text-slate-700 dark:text-slate-300">
                    {row.freeToRead}
                  </td>
                  <td className="py-2 pr-3 text-slate-700 dark:text-slate-300">
                    {row.freeToPublish}
                  </td>
                  <td className="py-2 text-slate-500 dark:text-slate-400">{row.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardPanel>

      {/* Bottom Grid: Followed Venues + Updates/Verification Alerts + Recent Guidance */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <CardPanel className="p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-cyan-500" />
              <span>Followed Venues</span>
            </h3>
            <button
              type="button"
              onClick={() => onNavigateTab("monitor")}
              className="text-[11px] text-blue-600 dark:text-cyan-300 hover:underline cursor-pointer"
            >
              Monitor
            </button>
          </div>
          {followedVenues.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No followed venues yet.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {followedVenues.slice(0, 4).map((v) => (
                <li
                  key={v.id}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => onNavigateTab("details", v.id)}
                    className="truncate font-medium text-slate-800 dark:text-slate-200 hover:text-blue-600 dark:hover:text-cyan-300 cursor-pointer text-left"
                  >
                    {v.name}
                  </button>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                </li>
              ))}
            </ul>
          )}
        </CardPanel>

        <CardPanel className="p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
              <span>Updates & Verification Alerts</span>
            </h3>
            <button
              type="button"
              onClick={() => onNavigateTab("notifications")}
              className="text-[11px] text-blue-600 dark:text-cyan-300 hover:underline cursor-pointer"
            >
              All alerts
            </button>
          </div>
          {notifications.length === 0 && verificationAlerts.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No pending guideline changes or verification cautions.
            </p>
          ) : (
            <div className="space-y-1.5">
              {notifications.slice(0, 3).map((n) => {
                const sev = getNotificationSeverityMeta(n.severity);
                return (
                  <div
                    key={n.id}
                    className="text-xs flex items-start justify-between gap-2"
                  >
                    <span className="truncate text-slate-800 dark:text-slate-200">
                      {n.title}
                    </span>
                    <Badge variant={sev.variant}>{sev.label}</Badge>
                  </div>
                );
              })}
              {verificationAlerts.slice(0, 2).map((v) => (
                <div
                  key={v.id}
                  className="text-xs flex items-center justify-between gap-2"
                >
                  <span className="truncate text-slate-700 dark:text-slate-300">
                    {v.name}
                  </span>
                  <VenueStatusBadge status={v.verification_status} />
                </div>
              ))}
            </div>
          )}
        </CardPanel>

        <CardPanel className="p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-blue-500" />
              <span>Recent Guidance Activity</span>
            </h3>
          </div>
          {guidanceSessions.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ask the Publish Guide AI panel on the right for grounded venue or
              compliance guidance.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {guidanceSessions.slice(0, 3).map((s) => (
                <li key={s.id} className="text-xs">
                  <p className="font-medium text-slate-800 dark:text-slate-200 truncate">
                    {s.title}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    {formatShortDateTime(s.updated_at)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardPanel>
      </div>
    </div>
  );
};
