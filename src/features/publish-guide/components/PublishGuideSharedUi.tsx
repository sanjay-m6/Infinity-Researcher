import React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  HelpCircle,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import {
  isSafeExternalUrl,
  openExternalSafeUrl,
  type VenueRecord,
  type VerificationStatus,
} from "../../../lib/desktop-api/publishGuide";
import {
  formatPublicationRouteLabel,
  getFreeToPublishBadge,
  getFreeToReadBadge,
  getVerificationBadgeInfo,
} from "../publishGuideFormatters";

export interface CardPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

export const CardPanel: React.FC<CardPanelProps> = ({
  className = "",
  children,
  ...props
}) => (
  <div
    className={`rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#1E293B] text-slate-900 dark:text-slate-100 shadow-2xs ${className}`}
    {...props}
  >
    {children}
  </div>
);

export const VenueStatusBadge: React.FC<{ status: VerificationStatus }> = ({
  status,
}) => {
  const meta = getVerificationBadgeInfo(status);
  const Icon =
    status === "verified"
      ? ShieldCheck
      : status === "caution"
        ? AlertTriangle
        : status === "predatory_risk"
          ? ShieldAlert
          : HelpCircle;

  return (
    <Badge variant={meta.variant} size="sm" className="gap-1">
      <Icon className="w-3 h-3 shrink-0" />
      <span>{meta.label}</span>
    </Badge>
  );
};

export const PublicationRouteBadge: React.FC<{ venue: VenueRecord }> = ({
  venue,
}) => {
  const label = formatPublicationRouteLabel(venue.publication_route);
  const toneClass =
    venue.publication_route === "diamond_oa"
      ? "bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-700/60"
      : venue.publication_route === "gold_oa"
        ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700/60"
        : venue.publication_route === "green_oa"
          ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-700/60"
          : venue.publication_route === "subscription"
            ? "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-700/60"
            : "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${toneClass}`}
    >
      {label}
    </span>
  );
};

export const FreeReadVsPublishBadges: React.FC<{ venue: VenueRecord }> = ({
  venue,
}) => {
  const readMeta = getFreeToReadBadge(venue);
  const publishMeta = getFreeToPublishBadge(venue);

  const toneClass = (tone: "free" | "paid" | "unknown") =>
    tone === "free"
      ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-700/60"
      : tone === "paid"
        ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700/60"
        : "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700";

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${toneClass(readMeta.tone)}`}
      >
        {readMeta.tone === "free" && <CheckCircle2 className="w-3 h-3 shrink-0" />}
        <span>{readMeta.label}</span>
      </span>
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${toneClass(publishMeta.tone)}`}
      >
        {publishMeta.tone === "free" && <CheckCircle2 className="w-3 h-3 shrink-0" />}
        <span>{publishMeta.label}</span>
      </span>
    </div>
  );
};

export interface IndexingBadgeMeta {
  label: string;
  variant: "success" | "warning" | "destructive" | "info" | "secondary";
}

/**
 * Maps persisted `scopus_status` strings to honest UI pill states without
 * inventing verification when Scopus status is absent or unavailable.
 */
function getScopusStatusBadgeInfo(
  status: string | null | undefined
): IndexingBadgeMeta & { iconKind: "verified" | "discontinued" | "caution" | "unverified" } {
  const normalized = (status ?? "").trim().toLowerCase();
  if (
    normalized === "verified" ||
    normalized === "indexed" ||
    normalized === "active" ||
    normalized === "in_scopus" ||
    normalized === "scopus_verified"
  ) {
    return { label: "Scopus: Verified", variant: "success", iconKind: "verified" };
  }
  if (
    normalized === "discontinued" ||
    normalized === "inactive" ||
    normalized === "dropped" ||
    normalized === "delisted"
  ) {
    return {
      label: "Scopus: Discontinued",
      variant: "destructive",
      iconKind: "discontinued",
    };
  }
  if (
    normalized === "caution" ||
    normalized === "title_mismatch" ||
    normalized === "pending"
  ) {
    return { label: "Scopus: Caution", variant: "warning", iconKind: "caution" };
  }
  if (
    normalized === "not_in_scopus" ||
    normalized === "not_listed" ||
    normalized === "not listed"
  ) {
    return { label: "Scopus: Not Listed", variant: "secondary", iconKind: "unverified" };
  }
  return { label: "Scopus: Unverified", variant: "secondary", iconKind: "unverified" };
}

/**
 * Maps persisted `doaj_status` and optional `doaj_id` to an explicit DOAJ pill.
 */
function getDoajStatusBadgeInfo(
  status: string | null | undefined,
  doajId?: string | null
): IndexingBadgeMeta & { listed: boolean } {
  const normalized = (status ?? "").trim().toLowerCase();
  const isNegative =
    normalized === "not_in_doaj" ||
    normalized === "not_listed" ||
    normalized === "not listed";
  const isPositive =
    normalized === "in_doaj" ||
    normalized === "listed" ||
    normalized === "listed in doaj" ||
    normalized === "verified" ||
    normalized === "active" ||
    (!normalized && !isNegative && Boolean(doajId?.trim()));

  if (isPositive) {
    return { label: "DOAJ: Listed", variant: "info", listed: true };
  }
  return { label: "DOAJ: Not Listed", variant: "secondary", listed: false };
}

export const ScopusStatusBadge: React.FC<{ status: string | null | undefined }> = ({
  status,
}) => {
  const meta = getScopusStatusBadgeInfo(status);
  const Icon =
    meta.iconKind === "verified"
      ? ShieldCheck
      : meta.iconKind === "discontinued"
        ? ShieldAlert
        : meta.iconKind === "caution"
          ? AlertTriangle
          : HelpCircle;

  return (
    <Badge variant={meta.variant} size="sm" className="gap-1">
      <Icon className="w-3 h-3 shrink-0" />
      <span>{meta.label}</span>
    </Badge>
  );
};

export const DoajStatusBadge: React.FC<{
  status: string | null | undefined;
  doajId?: string | null;
}> = ({ status, doajId }) => {
  const meta = getDoajStatusBadgeInfo(status, doajId);
  const Icon = meta.listed ? CheckCircle2 : HelpCircle;

  return (
    <Badge variant={meta.variant} size="sm" className="gap-1">
      <Icon className="w-3 h-3 shrink-0" />
      <span>{meta.label}</span>
    </Badge>
  );
};

export const IndexingStatusBadges: React.FC<{ venue: VenueRecord }> = ({ venue }) => (
  <div className="flex flex-wrap items-center gap-1.5">
    <ScopusStatusBadge status={venue.scopus_status} />
    <DoajStatusBadge status={venue.doaj_status} doajId={venue.doaj_id} />
  </div>
);

export interface ExternalSafeLinkButtonProps {
  url: string | null | undefined;
  label: string;
  onError?: (message: string) => void;
  className?: string;
}

export const ExternalSafeLinkButton: React.FC<ExternalSafeLinkButtonProps> = ({
  url,
  label,
  onError,
  className = "",
}) => {
  const safe = isSafeExternalUrl(url);
  if (!url) return null;

  const handleClick = async () => {
    try {
      await openExternalSafeUrl(url);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Blocked unsafe external URL.";
      onError?.(msg);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={!safe}
      title={
        safe
          ? `Open ${label}: ${url}`
          : `Blocked unsafe URL scheme for ${label}`
      }
      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border transition-colors ${
        safe
          ? "border-slate-200 dark:border-slate-700 text-blue-600 dark:text-cyan-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
          : "border-rose-200 dark:border-rose-800/70 text-rose-500 opacity-70 cursor-not-allowed"
      } ${className}`}
    >
      <ExternalLink className="w-3 h-3 shrink-0" />
      <span>{label}</span>
    </button>
  );
};
