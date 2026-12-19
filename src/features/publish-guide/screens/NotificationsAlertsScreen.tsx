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
          <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
            <Bell className="w-4 h-4 text-info" />
            <span>Notifications & Guideline Alerts</span>
            {unreadCount > 0 && (
              <Badge variant="info">{unreadCount} unread</Badge>
            )}
          </h2>
          <p className="text-xs text-muted-foreground">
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
                  ? "bg-primary text-white border-border"
                  : "border-border text-foreground"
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
          <Bell className="w-10 h-10 mx-auto text-muted-foreground" />
          <h3 className="text-sm font-semibold text-foreground">
            {notifications.length === 0
              ? "No Alerts Recorded Yet"
              : "No Alerts Match Current Filters"}
          </h3>
          <p className="text-xs text-muted-foreground">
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
                    ? "border-info/25"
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
                    <h3 className="text-sm font-semibold text-foreground">
                      {n.title}
                    </h3>
                    <p className="text-xs text-foreground">
                      {n.message}
                    </p>
                  </div>

                  <span className="text-[11px] text-muted-foreground shrink-0">
                    {formatShortDateTime(n.created_at)}
                  </span>
                </div>

                {/* Diff Preview */}
                {n.diff && n.diff.changed_fields.length > 0 && (
                  <div className="rounded-xl border border-border bg-background/70 p-2.5 text-xs space-y-1">
                    <p className="font-semibold text-foreground flex items-center gap-1.5">
                      <GitCompare className="w-3.5 h-3.5 text-info" />
                      <span>Detected Rule Changes</span>
                    </p>
                    <ul className="space-y-0.5 text-[11px]">
                      {n.diff.changed_fields.map((ch, idx) => (
                        <li key={idx}>
                          <span className="font-semibold">{ch.field}: </span>
                          <span className="text-destructive line-through">
                            {ch.previous_value ?? "—"}
                          </span>{" "}
                          →{" "}
                          <span className="text-success font-medium">
                            {ch.new_value ?? "—"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border-subtle">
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
