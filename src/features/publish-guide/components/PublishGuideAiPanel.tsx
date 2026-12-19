import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  ExternalLink,
  PanelRightClose,
  Plus,
  Send,
  ShieldCheck,
  Wand2,
  Trash2,
} from "lucide-react";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { MarkdownMessage } from "../../../components/ui/MarkdownMessage";
import { Select } from "../../../components/ui/Select";
import {
  isSafeExternalUrl,
  openExternalSafeUrl,
  type GuidanceMessage,
  type GuidanceSession,
  type GuidelineVersion,
  type ManuscriptAnalysis,
  type VenueRecord,
} from "../../../lib/desktop-api/publishGuide";
import { formatShortDate, formatShortDateTime } from "../publishGuideFormatters";

const PUBLISH_GUIDE_SUGGESTED_PROMPTS = [
  "Where should I publish this paper?",
  "Is there a free publication option?",
  "Is this journal verified?",
  "What changed in the guidelines?",
  "How do I resolve readiness failures?",
] as const;

interface PublishGuideAiPanelProps {
  width: number;
  activeAnalysis: ManuscriptAnalysis | null;
  activeVenue: VenueRecord | null;
  activeGuideline: GuidelineVersion | null;
  sessions: GuidanceSession[];
  activeSessionId: string | null;
  messages: GuidanceMessage[];
  draftPrompt: string | null;
  isAsking: boolean;
  onClearDraftPrompt: () => void;
  onSelectSession: (sessionId: string) => void;
  onNewSession: () => void;
  onDeleteSession: (sessionId: string) => void;
  onAskPrompt: (prompt: string) => Promise<void>;
  onCollapse: () => void;
  onErrorToast: (msg: string) => void;
}

export const PublishGuideAiPanel: React.FC<PublishGuideAiPanelProps> = ({
  width,
  activeAnalysis,
  activeVenue,
  activeGuideline,
  sessions,
  activeSessionId,
  messages,
  draftPrompt,
  isAsking,
  onClearDraftPrompt,
  onSelectSession,
  onNewSession,
  onDeleteSession,
  onAskPrompt,
  onCollapse,
  onErrorToast,
}) => {
  const [input, setInput] = useState("");
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (draftPrompt) {
      setInput(draftPrompt);
      onClearDraftPrompt();
    }
  }, [draftPrompt, onClearDraftPrompt]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView?.({ behavior: "smooth" });
  }, [messages.length, isAsking]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isAsking) return;
    setInput("");
    await onAskPrompt(trimmed);
  };

  const handleCitationClick = async (url: string) => {
    try {
      await openExternalSafeUrl(url);
    } catch (err) {
      onErrorToast(
        err instanceof Error ? err.message : "Blocked unsafe citation URL."
      );
    }
  };

  return (
    <aside
      aria-label="Publish Guide AI Assistant"
      style={{ width: `${width}px` }}
      className="shrink-0 h-full border-l border-border bg-background/90 dark:bg-surface-muted flex flex-col min-h-0 overflow-hidden"
    >
      {/* Header */}
      <div className="h-11 px-3 border-b border-border flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Bot className="w-4 h-4 text-info shrink-0" />
          <span className="text-xs font-semibold text-foreground truncate">
            Publish Guide AI
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onNewSession}
            title="New guidance session"
            aria-label="New guidance session"
            className="p-1 rounded-lg text-muted-foreground hover:text-info hover:bg-muted/60 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onCollapse}
            title="Collapse AI assistant panel"
            aria-label="Collapse AI assistant panel"
            className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors cursor-pointer"
          >
            <PanelRightClose className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Bound Context Pills & Session History */}
      <div className="p-3 border-b border-border space-y-2 bg-white/70 dark:bg-[#101827] shrink-0">
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border bg-surface-muted dark:bg-card text-foreground max-w-full">
            <strong className="text-info">Analysis:</strong>
            <span className="truncate max-w-[160px]">
              {activeAnalysis ? activeAnalysis.title || activeAnalysis.file_name : "None"}
            </span>
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border bg-surface-muted dark:bg-card text-foreground max-w-full">
            <strong className="text-info">Venue:</strong>
            <span className="truncate max-w-[160px]">
              {activeVenue ? activeVenue.name : "None"}
            </span>
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-border bg-surface-muted dark:bg-card text-foreground">
            <strong className="text-info">Guideline Version:</strong>
            <span>
              {activeGuideline
                ? `v${activeGuideline.version_number} (${formatShortDate(activeGuideline.retrieved_at)})`
                : "None"}
            </span>
          </span>
        </div>

        {sessions.length > 0 && (
          <div className="flex items-center gap-1.5">
            <div className="flex-1 min-w-0">
              <Select
                aria-label="Guidance session history"
                value={activeSessionId ?? ""}
                onChange={(e) => {
                  if (e.target.value) onSelectSession(e.target.value);
                }}
                className="text-xs py-1"
              >
                <option value="">New / Unsaved Context Session</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title} ({formatShortDate(s.updated_at)})
                  </option>
                ))}
              </Select>
            </div>
            {activeSessionId && (
              <button
                type="button"
                onClick={() => onDeleteSession(activeSessionId)}
                aria-label="Delete active guidance session"
                title="Delete session"
                className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {messages.length === 0 ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-border bg-white dark:bg-card p-3 text-xs space-y-1.5">
              <p className="font-semibold text-foreground flex items-center gap-1.5">
                <Wand2 className="w-3.5 h-3.5 text-info" />
                <span>Grounded Publication Assistant</span>
              </p>
              <p className="text-foreground leading-relaxed">
                Responses separate <strong>Verified Facts</strong> (with clickable
                official citations), <strong>Recommendations</strong>, and{" "}
                <strong>Unverified / Missing Information</strong> without fabricating
                journal fees, indexing, or submission rules.
              </p>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-muted-foreground">
                Suggested Prompts
              </p>
              {PUBLISH_GUIDE_SUGGESTED_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={isAsking}
                  onClick={() => void onAskPrompt(prompt)}
                  className="w-full text-left px-3 py-2 rounded-xl border border-border bg-white dark:bg-card hover:border-info/40 text-xs text-foreground transition-colors cursor-pointer"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {messages.map((msg) => {
              const isUser = msg.role === "user";
              return (
                <div
                  key={msg.id}
                  data-testid={`guidance-msg-${msg.id}`}
                  className={`rounded-2xl p-3 text-xs space-y-2 ${
                    isUser
                      ? "bg-primary text-white ml-6"
                      : "bg-white dark:bg-card border border-border text-foreground mr-2"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="font-semibold opacity-80">
                      {isUser ? "You" : "Publish Guide AI"}
                    </span>
                    {!isUser && (
                      <div className="flex items-center gap-1">
                        {msg.is_verified ? (
                          <Badge variant="success" size="sm">
                            <ShieldCheck className="w-2.5 h-2.5" />
                            <span>Verified Grounding</span>
                          </Badge>
                        ) : (
                          <Badge variant="warning" size="sm">
                            <AlertTriangle className="w-2.5 h-2.5" />
                            <span>Unverified / Partial</span>
                          </Badge>
                        )}
                      </div>
                    )}
                  </div>

                  {isUser ? (
                    <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                  ) : (
                    <MarkdownMessage content={msg.content} className="text-xs" />
                  )}

                  {/* Clickable Verified Citations [Source | Date] */}
                  {!isUser && msg.citations.length > 0 && (
                    <div className="pt-2 border-t border-border-subtle space-y-1.5">
                      <p className="text-[10px] font-semibold text-muted-foreground">
                        Verified Guideline Sources
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {msg.citations.map((cit, idx) => {
                          const safe = isSafeExternalUrl(cit.source_url);
                          const label = `[${cit.section_title || "Official Guideline"} | ${formatShortDate(cit.retrieved_at)}]`;
                          return (
                            <button
                              key={`${cit.chunk_id}-${idx}`}
                              type="button"
                              disabled={!safe}
                              title={cit.snippet}
                              onClick={() => void handleCitationClick(cit.source_url)}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium border transition-colors ${
                                safe
                                  ? "border-info/25 bg-info-muted text-info hover:bg-info-muted cursor-pointer"
                                  : "border-destructive/25 text-destructive cursor-not-allowed"
                              }`}
                            >
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                              <span className="truncate max-w-[230px]">{label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[10px] opacity-65">
                    <span>{formatShortDateTime(msg.created_at)}</span>
                    {!isUser && msg.model_name && (
                      <span className="font-mono">{msg.model_name}</span>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </>
        )}
      </div>

      {/* Quick Prompts Strip (compact when conversation active) + Input Form */}
      <div className="p-3 border-t border-border bg-white dark:bg-[#101827] space-y-2 shrink-0">
        {messages.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {PUBLISH_GUIDE_SUGGESTED_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={isAsking}
                onClick={() => void onAskPrompt(prompt)}
                className="shrink-0 px-2 py-1 rounded-full border border-border text-[10px] text-foreground hover:border-info/40 cursor-pointer"
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="flex gap-2 items-end">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit(e);
              }
            }}
            placeholder="Ask about venue fit, fees, verification, or readiness..."
            aria-label="Ask Publish Guide AI"
            className="flex-1 resize-none rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-info/40"
          />
          <Button
            type="submit"
            size="sm"
            variant="primary"
            isLoading={isAsking}
            disabled={!input.trim()}
            aria-label="Send guidance question"
            className="bg-primary hover:bg-info text-info-foreground h-9 px-3"
          >
            <Send className="w-3.5 h-3.5" />
          </Button>
        </form>
      </div>
    </aside>
  );
};
