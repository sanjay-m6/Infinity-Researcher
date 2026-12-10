import type {
  ChangeSeverity,
  ComplianceCheckStatus,
  ComplianceOverallStatus,
  FeeBreakdown,
  NotificationSeverity,
  PublicationRoute,
  VenueRecord,
  VenueType,
  VerificationStatus,
} from "../../lib/desktop-api/publishGuide";

export function formatVenueTypeLabel(venueType: VenueType): string {
  switch (venueType) {
    case "journal":
      return "Journal";
    case "conference":
      return "Conference";
    case "workshop":
      return "Workshop";
    case "preprint":
      return "Preprint";
    case "book_series":
      return "Book Series";
    default:
      return "Unknown Type";
  }
}

export function formatPublicationRouteLabel(route: PublicationRoute): string {
  switch (route) {
    case "diamond_oa":
      return "Diamond OA (No Mandatory Fee)";
    case "gold_oa":
      return "Gold OA (Author APC)";
    case "hybrid":
      return "Hybrid (Subscription or OA APC)";
    case "subscription":
      return "Subscription (Free to Publish)";
    case "green_oa":
      return "Green OA (Repository Self-Archiving)";
    default:
      return "Unknown Route";
  }
}

export function getVerificationBadgeInfo(status: VerificationStatus): {
  label: string;
  variant: "success" | "warning" | "destructive" | "secondary";
} {
  switch (status) {
    case "verified":
      return { label: "Verified", variant: "success" };
    case "caution":
      return { label: "Caution", variant: "warning" };
    case "predatory_risk":
      return { label: "Predatory Risk", variant: "destructive" };
    default:
      return { label: "Unverified", variant: "secondary" };
  }
}

export function formatFeeAmount(fee: FeeBreakdown | null | undefined): string {
  if (!fee) return "Not verified";
  if (fee.is_free === true || fee.amount === 0) {
    return fee.notes ? `Free ($0) · ${fee.notes}` : "Free ($0)";
  }
  if (typeof fee.amount === "number") {
    const currency = fee.currency || "USD";
    const formatted = `${currency} ${fee.amount.toLocaleString()}`;
    const usdNote =
      fee.currency &&
      fee.currency !== "USD" &&
      typeof fee.amount_usd_approx === "number"
        ? ` (~$${fee.amount_usd_approx.toLocaleString()} USD)`
        : "";
    const unit = fee.billing_unit ? ` / ${fee.billing_unit}` : "";
    return `${formatted}${usdNote}${unit}`;
  }
  if (fee.notes) return fee.notes;
  return "Unknown / Verify on publisher site";
}

export function getFreeToReadBadge(venue: VenueRecord): {
  label: string;
  tone: "free" | "paid" | "unknown";
} {
  if (venue.is_free_to_read === true) {
    return { label: "Free to Read", tone: "free" };
  }
  if (venue.is_free_to_read === false) {
    return { label: "Reader Subscription / Paywalled", tone: "paid" };
  }
  return { label: "Read Access: Unknown", tone: "unknown" };
}

export function getFreeToPublishBadge(venue: VenueRecord): {
  label: string;
  tone: "free" | "paid" | "unknown";
} {
  if (venue.is_free_to_publish === true) {
    return { label: "Free to Publish (No Mandatory Fee)", tone: "free" };
  }
  if (venue.is_free_to_publish === false) {
    return { label: "Author Fee / APC Applies", tone: "paid" };
  }
  return { label: "Publish Fee: Unknown", tone: "unknown" };
}

export function getComplianceStatusMeta(status: ComplianceCheckStatus): {
  label: string;
  variant: "success" | "warning" | "destructive" | "secondary" | "outline";
} {
  switch (status) {
    case "pass":
      return { label: "Pass", variant: "success" };
    case "warn":
      return { label: "Warn", variant: "warning" };
    case "fail":
      return { label: "Fail", variant: "destructive" };
    case "not_applicable":
      return { label: "N/A", variant: "outline" };
    default:
      return { label: "Unverified", variant: "secondary" };
  }
}

export function getComplianceOverallMeta(status: ComplianceOverallStatus): {
  label: string;
  variant: "success" | "warning" | "destructive" | "secondary";
} {
  switch (status) {
    case "pass":
      return { label: "Ready to Submit", variant: "success" };
    case "needs_revision":
      return { label: "Needs Revision", variant: "warning" };
    case "fail":
      return { label: "Blocking Failures", variant: "destructive" };
    default:
      return { label: "Incomplete Checks", variant: "secondary" };
  }
}

export function getChangeSeverityMeta(severity: ChangeSeverity | null | undefined): {
  label: string;
  variant: "success" | "info" | "warning" | "destructive" | "secondary";
} {
  switch (severity) {
    case "breaking":
      return { label: "Breaking", variant: "destructive" };
    case "major":
      return { label: "Major", variant: "warning" };
    case "moderate":
      return { label: "Moderate", variant: "info" };
    case "minor":
      return { label: "Minor", variant: "secondary" };
    default:
      return { label: "No Change", variant: "success" };
  }
}

export function getNotificationSeverityMeta(severity: NotificationSeverity): {
  label: string;
  variant: "info" | "warning" | "destructive";
} {
  switch (severity) {
    case "critical":
      return { label: "Critical", variant: "destructive" };
    case "warning":
      return { label: "Warning", variant: "warning" };
    default:
      return { label: "Info", variant: "info" };
  }
}

export function formatShortDateTime(iso: string | null | undefined): string {
  if (!iso) return "Not verified";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "Unknown date";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function formatComplianceCategoryLabel(category: string): string {
  switch (category) {
    case "manuscript_format":
      return "Manuscript Format";
    case "content":
      return "Content Requirements";
    case "references":
      return "References";
    case "figures_tables":
      return "Figures & Tables";
    case "ethics_declarations":
      return "Ethics & Declarations";
    case "submission_docs":
      return "Submission Documents";
    default:
      return category
        .replace(/_/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase());
  }
}
