import React, { useState } from "react";
import {
  Activity,
  AlertCircle,
  BellOff,
  CheckCircle2,
  GitCompare,
  RefreshCw,
  Search,
  Settings,
  Wand2,
} from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Modal } from "../../../components/ui/Modal";
import { Switch } from "../../../components/ui/Switch";
import type {
  GuidelineChunkSearchHit,
  GuidelineVersion,
  PublishGuidePreferences,
  SavePublishGuidePreferencesInput,
  VenueMonitor,
  VenueRecord,
} from "../../../lib/desktop-api/publishGuide";
import {
  formatShortDate,
  formatShortDateTime,
  getChangeSeverityMeta,
} from "../publishGuideFormatters";
import {
  CardPanel,
  ExternalSafeLinkButton,
} from "../components/PublishGuideSharedUi";

interface GuidelineMonitorScreenProps {
  venues: VenueRecord[];
  monitors: VenueMonitor[];
  selectedVenueId: string | null;
  guidelineVersions: GuidelineVersion[];
  selectedVersionId: string | null;
  preferences: PublishGuidePreferences;
  searchHits: GuidelineChunkSearchHit[];
  isPollingVenueId: string | null;
  isSearchingGuidelines: boolean;
  isSavingPreferences: boolean;
  onSelectVenue: (venueId: string) => void;
  onSelectVersion: (versionId: string) => void;
  onPollVenue: (venueId: string, forceFetch?: boolean) => void;
  onUnfollowVenue: (venueId: string) => void;
  onSearchGuidelines: (query: string, venueId?: string | null) => void;
  onSavePreferences: (prefs: SavePublishGuidePreferencesInput) => Promise<void>;
  onErrorToast: (msg: string) => void;
}

export const GuidelineMonitorScreen: React.FC<GuidelineMonitorScreenProps> = ({
  venues,
  monitors,
  selectedVenueId,
  guidelineVersions,
  selectedVersionId,
  preferences,
  searchHits,
  isPollingVenueId,
  isSearchingGuidelines,
  isSavingPreferences,
  onSelectVenue,
  onSelectVersion,
  onPollVenue,
  onUnfollowVenue,
  onSearchGuidelines,
  onSavePreferences,
  onErrorToast,
}) => {
  const [ftsQuery, setFtsQuery] = useState("");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [sherpaKeyInput, setSherpaKeyInput] = useState("");
  const [scopusKeyInput, setScopusKeyInput] = useState("");
  const [pollHoursInput, setPollHoursInput] = useState(
    String(preferences.default_poll_hours || 24)
  );
  const [emailAlertsInput, setEmailAlertsInput] = useState(
    preferences.email_alerts_enabled
  );

  const venueById = new Map(venues.map((v) => [v.id, v]));
  const activeVersion =
    guidelineVersions.find((v) => v.id === selectedVersionId) ??
    guidelineVersions.find((v) => v.is_current) ??
    guidelineVersions[0] ??
    null;

  const activeVenue = selectedVenueId ? venueById.get(selectedVenueId) ?? null : null;

  const handleOpenSettings = () => {
    setSherpaKeyInput("");
    setScopusKeyInput("");
    setPollHoursInput(String(preferences.default_poll_hours || 24));
    setEmailAlertsInput(preferences.email_alerts_enabled);
    setIsSettingsOpen(true);
  };

  const handleSaveModal = async () => {
    const parsedHours = Number(pollHoursInput);
    await onSavePreferences({
      sherpaApiKey: sherpaKeyInput.trim() ? sherpaKeyInput.trim() : null,
      scopusApiKey: scopusKeyInput.trim() ? scopusKeyInput.trim() : null,
      defaultPollHours:
        Number.isFinite(parsedHours) && parsedHours >= 1 ? parsedHours : 24,
      emailAlertsEnabled: emailAlertsInput,
    });
    setIsSettingsOpen(false);
  };

  const circuitBadge = (m: VenueMonitor) => {
    if (m.circuit_state === "open" || m.status === "error") {
      return <Badge variant="destructive">Circuit Open / Error</Badge>;
    }
    if (m.circuit_state === "half_open" || m.status === "paused") {
      return <Badge variant="warning">Half-Open / Paused</Badge>;
    }
    return <Badge variant="success">Healthy (Closed)</Badge>;
  };

  return (
    <div className="space-y-4">
      {/* Header Controls */}
      <CardPanel className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-foreground flex items-center gap-2">
            <Activity className="w-4 h-4 text-info" />
            <span>Live Guideline Monitor & Diff Viewer</span>
          </h2>
          <p className="text-xs text-muted-foreground">
            Tracks followed journals & conferences via ETag / Last-Modified and SHA-256
            structured guideline diffs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeVenue && (
            <Button
              type="button"
              size="sm"
              variant="primary"
              isLoading={isPollingVenueId === activeVenue.id}
              onClick={() => onPollVenue(activeVenue.id, true)}
              className="bg-primary text-white"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Poll Guidelines Now</span>
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleOpenSettings}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Monitor Settings</span>
          </Button>
        </div>
      </CardPanel>

      {/* Followed Venues Monitor Table */}
      <CardPanel className="p-4 space-y-3">
        <h3 className="text-sm font-semibold text-foreground">
          Followed Journals & Conferences ({monitors.length})
        </h3>

        {monitors.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-4 text-xs text-muted-foreground">
            No active monitors yet. Click <strong>Follow & Monitor</strong> on any
            venue in the Explorer to track official guideline updates.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-2 pr-3 font-semibold">Venue</th>
                  <th className="py-2 pr-3 font-semibold">Cadence</th>
                  <th className="py-2 pr-3 font-semibold">Circuit / Health</th>
                  <th className="py-2 pr-3 font-semibold">Last Checked</th>
                  <th className="py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {monitors.map((m) => {
                  const venue = venueById.get(m.venue_id);
                  const isSelected = m.venue_id === selectedVenueId;
                  return (
                    <tr
                      key={m.id}
                      className={
                        isSelected
                          ? "bg-info-muted"
                          : "hover:bg-background"
                      }
                    >
                      <td className="py-2.5 pr-3">
                        <button
                          type="button"
                          onClick={() => onSelectVenue(m.venue_id)}
                          className="font-semibold text-foreground hover:text-info text-left cursor-pointer"
                        >
                          {venue?.name || m.venue_id}
                        </button>
                        {m.last_error && (
                          <p className="text-[11px] text-destructive flex items-center gap-1 mt-0.5">
                            <AlertCircle className="w-3 h-3 shrink-0" />
                            <span className="truncate max-w-xs">{m.last_error}</span>
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        Every {m.poll_interval_hours}h
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {circuitBadge(m)}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap text-muted-foreground">
                        {formatShortDateTime(m.last_checked_at)}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            isLoading={isPollingVenueId === m.venue_id}
                            onClick={() => {
                              onSelectVenue(m.venue_id);
                              onPollVenue(m.venue_id, true);
                            }}
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Poll</span>
                          </Button>
                          <Button
                            type="button"
                            size="xs"
                            variant="ghost"
                            onClick={() => onUnfollowVenue(m.venue_id)}
                          >
                            <BellOff className="w-3 h-3" />
                            <span>Unfollow</span>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardPanel>

      {/* Previous vs Current Structured Diff Viewer */}
      <CardPanel className="p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <GitCompare className="w-4 h-4 text-info" />
              <span>
                Guideline Version Diff Viewer
                {activeVenue ? ` — ${activeVenue.name}` : ""}
              </span>
            </h3>
            {activeVersion && (
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Version v{activeVersion.version_number} · Effective:{" "}
                {formatShortDate(activeVersion.effective_date)} · Last checked:{" "}
                {formatShortDateTime(activeVersion.retrieved_at)}
              </p>
            )}
          </div>

          {guidelineVersions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {guidelineVersions.map((gv) => (
                <button
                  key={gv.id}
                  type="button"
                  onClick={() => onSelectVersion(gv.id)}
                  className={`px-2 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                    activeVersion?.id === gv.id
                      ? "bg-primary text-white border-border"
                      : "border-border text-foreground"
                  }`}
                >
                  v{gv.version_number}
                  {gv.is_current ? " (Current)" : ""}
                </button>
              ))}
            </div>
          )}
        </div>

        {!activeVersion ? (
          <p className="text-xs text-muted-foreground">
            Select a venue and click <strong>Poll Guidelines Now</strong> to inspect
            versioned rule snapshots and structured diffs.
          </p>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant={getChangeSeverityMeta(activeVersion.change_severity).variant}
                >
                  Severity:{" "}
                  {getChangeSeverityMeta(activeVersion.change_severity).label}
                </Badge>
                <Badge variant="secondary">{activeVersion.retrieval_method}</Badge>
              </div>
              <ExternalSafeLinkButton
                url={activeVersion.source_url}
                label="Official Guideline Source"
                onError={onErrorToast}
              />
            </div>

            {activeVersion.change_summary && (
              <p className="text-foreground font-medium">
                {activeVersion.change_summary}
              </p>
            )}

            {activeVersion.ai_explanation && (
              <div className="rounded-xl border border-info/25 bg-info-muted p-3 space-y-1">
                <p className="font-semibold text-info flex items-center gap-1.5">
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>AI Change Summary</span>
                </p>
                <p className="text-foreground leading-relaxed">
                  {activeVersion.ai_explanation}
                </p>
              </div>
            )}

            {activeVersion.diff_from_prev ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                  <span>
                    Compared vs v
                    {activeVersion.diff_from_prev.previous_version_number ?? "?"}
                  </span>
                  <span className="text-success font-mono">
                    +{activeVersion.diff_from_prev.text_lines_added} lines
                  </span>
                  <span className="text-destructive font-mono">
                    -{activeVersion.diff_from_prev.text_lines_removed} lines
                  </span>
                </div>

                {activeVersion.diff_from_prev.changed_fields.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-border text-muted-foreground">
                          <th className="py-1.5 pr-3 font-semibold">Rule Field</th>
                          <th className="py-1.5 pr-3 font-semibold">Previous</th>
                          <th className="py-1.5 pr-3 font-semibold">Current</th>
                          <th className="py-1.5 font-semibold">Severity</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-subtle">
                        {activeVersion.diff_from_prev.changed_fields.map((ch, idx) => (
                          <tr key={`${ch.field}-${idx}`}>
                            <td className="py-2 pr-3 font-semibold text-foreground">
                              {ch.field}
                            </td>
                            <td className="py-2 pr-3 font-mono text-destructive bg-destructive-muted rounded-l">
                              {ch.previous_value ?? "—"}
                            </td>
                            <td className="py-2 pr-3 font-mono text-success bg-success-muted rounded-r">
                              {ch.new_value ?? "—"}
                            </td>
                            <td className="py-2">
                              <Badge
                                variant={getChangeSeverityMeta(ch.severity).variant}
                              >
                                {getChangeSeverityMeta(ch.severity).label}
                              </Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {(activeVersion.diff_from_prev.added_sections.length > 0 ||
                  activeVersion.diff_from_prev.removed_sections.length > 0) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {activeVersion.diff_from_prev.added_sections.length > 0 && (
                      <div className="rounded-xl border border-success/25 bg-success-muted p-2.5 space-y-1">
                        <p className="font-semibold text-success">
                          Added Sections
                        </p>
                        <ul className="list-disc pl-4 space-y-0.5 text-success">
                          {activeVersion.diff_from_prev.added_sections.map((s) => (
                            <li key={s}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {activeVersion.diff_from_prev.removed_sections.length > 0 && (
                      <div className="rounded-xl border border-destructive/25 bg-destructive-muted p-2.5 space-y-1">
                        <p className="font-semibold text-destructive">
                          Removed Sections
                        </p>
                        <ul className="list-disc pl-4 space-y-0.5 text-destructive">
                          {activeVersion.diff_from_prev.removed_sections.map((s) => (
                            <li key={s}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2 text-success">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Initial baseline guideline snapshot recorded.</span>
              </div>
            )}
          </div>
        )}
      </CardPanel>

      {/* FTS5 Guideline Passage Search */}
      <CardPanel className="p-4 space-y-3">
        <h3 className="text-sm font-semibold text-foreground">
          Search Captured Guideline Rules (FTS5)
        </h3>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (ftsQuery.trim()) {
              onSearchGuidelines(ftsQuery.trim(), selectedVenueId);
            }
          }}
          className="flex gap-2"
        >
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={ftsQuery}
              onChange={(e) => setFtsQuery(e.target.value)}
              placeholder="Search indexed rules (e.g. 'page limit', 'double-blind', 'AI disclosure')..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-border bg-background text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-info/40"
            />
          </div>
          <Button
            type="submit"
            size="xs"
            variant="outline"
            isLoading={isSearchingGuidelines}
          >
            Search Rules
          </Button>
        </form>

        {searchHits.length > 0 && (
          <div className="space-y-2">
            {searchHits.map((hit) => (
              <div
                key={hit.chunk.id}
                className="rounded-xl border border-border p-2.5 text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    {hit.venue_name || hit.chunk.venue_id} ·{" "}
                    {hit.chunk.section_title || hit.chunk.rule_category}
                  </span>
                  <ExternalSafeLinkButton
                    url={hit.chunk.source_url}
                    label="Source"
                    onError={onErrorToast}
                  />
                </div>
                <p className="text-foreground">
                  {hit.chunk.content_text}
                </p>
              </div>
            ))}
          </div>
        )}
      </CardPanel>

      {/* Monitor Preferences Modal */}
      <Modal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        title="Guideline Monitor & Registry Settings"
        description="Configure Jisc Open Policy Finder (SHERPA/RoMEO) and Elsevier Scopus Serial Title API credentials, polling interval, and email digests."
        footer={
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setIsSettingsOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              variant="primary"
              isLoading={isSavingPreferences}
              onClick={() => void handleSaveModal()}
              className="bg-primary text-white"
            >
              Save Settings
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="pg-sherpa-key"
                className="text-xs font-semibold text-foreground"
              >
                Jisc SHERPA API Key
              </label>
              <Badge
                variant={preferences.has_sherpa_api_key ? "success" : "secondary"}
              >
                {preferences.has_sherpa_api_key ? "Configured" : "Not Set"}
              </Badge>
            </div>
            <input
              id="pg-sherpa-key"
              type="password"
              value={sherpaKeyInput}
              onChange={(e) => setSherpaKeyInput(e.target.value)}
              placeholder={
                preferences.has_sherpa_api_key
                  ? "Enter new key to replace stored SHERPA API key"
                  : "Optional Jisc Open Policy Finder API key"
              }
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-info/40"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label
                htmlFor="pg-scopus-key"
                className="text-xs font-semibold text-foreground"
              >
                Elsevier Scopus Serial Title API Key
              </label>
              <Badge
                data-testid="scopus-api-key-badge"
                variant={preferences.has_scopus_api_key ? "success" : "secondary"}
              >
                {preferences.has_scopus_api_key ? "Configured" : "Not Set"}
              </Badge>
            </div>
            <input
              id="pg-scopus-key"
              type="password"
              value={scopusKeyInput}
              onChange={(e) => setScopusKeyInput(e.target.value)}
              placeholder={
                preferences.has_scopus_api_key
                  ? "Enter new key to replace stored Scopus API key"
                  : "Optional Elsevier Scopus Serial Title API key"
              }
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-info/40"
            />
            <p className="text-[11px] text-muted-foreground">
              Optional. Enables live Elsevier Scopus Serial Title checks; official
              Scopus Source Title List (.xlsx / .csv) imports work offline without a key.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pg-poll-hours"
              className="text-xs font-semibold text-foreground block"
            >
              Default Poll Interval (Hours)
            </label>
            <input
              id="pg-poll-hours"
              type="number"
              min={1}
              max={720}
              value={pollHoursInput}
              onChange={(e) => setPollHoursInput(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-info/40"
            />
          </div>

          <Switch
            checked={emailAlertsInput}
            onCheckedChange={setEmailAlertsInput}
            label="Email Digest Alerts"
            description="Send guideline change alerts via configured SMTP notifier"
          />
        </div>
      </Modal>
    </div>
  );
};
