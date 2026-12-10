import React, { useMemo, useState } from "react";
import {
  Bell,
  CheckCheck,
  CheckCircle2,
  GitCompare,
} from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import type {
  NotificationSeverity,
  PublishNotification,
} from "../../../lib/desktop-api/publishGuide";
import {
  formatShortDateTime,
  getNotificationSeverityMeta,
} from "../publishGuideFormatters";
import {
  CardPanel,
  ExternalSafeLinkButton,
} from "../components/PublishGuideSharedUi";

interface NotificationsAlertsScreenProps {
  notifications: PublishNotification[];
  unreadCount: number;
  onMarkRead: (id: string, isRead: boolean) => void;
  onMarkAllRead: () => void;
  onInspectVenueDiff: (venueId: string, versionId?: string | null) => void;
  onErrorToast: (msg: string) => void;
}

export const NotificationsAlertsScreen: React.FC<NotificationsAlertsScreenProps> = ({
  notifications,
  unreadCount,
  onMarkRead,
  onMarkAllRead,
  onInspectVenueDiff,
  onErrorToast,
}) => {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [severityFilter, setSeverityFilter] = useState<
    "all" | NotificationSeverity
  >("all");

  const filtered = useMemo(() => {
    return notifications.filter((n) => {
      if (unreadOnly && n.is_read) return false;
      if (severityFilter !== "all" && n.severity !== severityFilter) return false;
      return true;
    });
  }, [notifications, unreadOnly, severityFilter]);

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <CardPanel className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Bell className="w-4 h-4 text-cyan-500" />
            <span>Notifications & Guideline Alerts</span>
            {unreadCount > 0 && (
              <Badge variant="info">{unreadCount} unread</Badge>
            )}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Persisted alerts for monitored author guideline changes, circuit errors, and
            submission readiness updates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="xs"
            variant={unreadOnly ? "primary" : "outline"}
            onClick={() => setUnreadOnly((prev) => !prev)}
          >
            <span>{unreadOnly ? "Showing Unread Only" : "Unread Only"}</span>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={unreadCount === 0}
            onClick={onMarkAllRead}
          >
            <CheckCheck className="w-3.5 h-3.5" />
            <span>Mark All Read</span>
          </Button>
        </div>
      </CardPanel>

      {/* Severity Filter Bar */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(["all", "critical", "warning", "info"] as const).map((sev) => {
          const active = severityFilter === sev;
          return (
            <button
              key={sev}
              type="button"
              onClick={() => setSeverityFilter(sev)}
              className={`px-2.5 py-1 rounded-full text-xs font-medium border capitalize transition-colors cursor-pointer ${
                active
                  ? "bg-[#2563EB] text-white border-[#2563EB]"
                  : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              }`}
            >
              {sev}
            </button>
          );
        })}
      </div>

      {/* Alerts Feed */}
      {filtered.length === 0 ? (
        <CardPanel className="p-8 text-center space-y-2">
          <Bell className="w-10 h-10 mx-auto text-slate-400" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            {notifications.length === 0
              ? "No Alerts Recorded Yet"
              : "No Alerts Match Current Filters"}
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Follow journals or conferences to receive persisted alerts whenever
            author rules change.
          </p>
        </CardPanel>
      ) : (
        <div className="space-y-3">
          {filtered.map((n) => {
            const sevMeta = getNotificationSeverityMeta(n.severity);
            return (
              <CardPanel
                key={n.id}
                data-testid={`notification-item-${n.id}`}
                className={`p-4 space-y-2.5 ${
                  !n.is_read
                    ? "border-blue-300 dark:border-cyan-500/60"
                    : "opacity-85"
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={sevMeta.variant}>{sevMeta.label}</Badge>
                      <Badge variant="outline">{n.notification_type}</Badge>
                      {!n.is_read && <Badge variant="primary">Unread</Badge>}
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {n.title}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {n.message}
                    </p>
                  </div>

                  <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                    {formatShortDateTime(n.created_at)}
                  </span>
                </div>

                {/* Diff Preview */}
                {n.diff && n.diff.changed_fields.length > 0 && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 text-xs space-y-1">
                    <p className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                      <GitCompare className="w-3.5 h-3.5 text-cyan-500" />
                      <span>Detected Rule Changes</span>
                    </p>
                    <ul className="space-y-0.5 text-[11px]">
                      {n.diff.changed_fields.map((ch, idx) => (
                        <li key={idx}>
                          <span className="font-semibold">{ch.field}: </span>
                          <span className="text-rose-600 dark:text-rose-300 line-through">
                            {ch.previous_value ?? "—"}
                          </span>{" "}
                          →{" "}
                          <span className="text-emerald-600 dark:text-emerald-300 font-medium">
                            {ch.new_value ?? "—"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <ExternalSafeLinkButton
                      url={n.official_source_url}
                      label="Official Source"
                      onError={onErrorToast}
                    />
                    {n.venue_id && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() =>
                          onInspectVenueDiff(n.venue_id!, n.guideline_version_id)
                        }
                      >
                        <GitCompare className="w-3 h-3" />
                        <span>Inspect Diff</span>
                      </Button>
                    )}
                  </div>

                  <Button
                    type="button"
                    size="xs"
                    variant={n.is_read ? "ghost" : "primary"}
                    onClick={() => onMarkRead(n.id, !n.is_read)}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{n.is_read ? "Mark Unread" : "Mark Read"}</span>
                  </Button>
                </div>
              </CardPanel>
            );
          })}
        </div>
      )}
    </div>
  );
};
