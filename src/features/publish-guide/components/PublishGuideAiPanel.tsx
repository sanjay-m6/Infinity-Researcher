import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  ExternalLink,
  PanelRightClose,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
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
      className="shrink-0 h-full border-l border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-[#0F172A] flex flex-col min-h-0 overflow-hidden"
    >
      {/* Header */}
      <div className="h-11 px-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Bot className="w-4 h-4 text-blue-600 dark:text-cyan-400 shrink-0" />
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200 truncate">
            Publish Guide AI
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onNewSession}
            title="New guidance session"
            aria-label="New guidance session"
            className="p-1 rounded-lg text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-cyan-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onCollapse}
            title="Collapse AI assistant panel"
            aria-label="Collapse AI assistant panel"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <PanelRightClose className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Bound Context Pills & Session History */}
      <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2 bg-white/70 dark:bg-[#101827] shrink-0">
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-[#1E293B] text-slate-700 dark:text-slate-200 max-w-full">
            <strong className="text-blue-600 dark:text-cyan-400">Analysis:</strong>
            <span className="truncate max-w-[160px]">
              {activeAnalysis ? activeAnalysis.title || activeAnalysis.file_name : "None"}
            </span>
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-[#1E293B] text-slate-700 dark:text-slate-200 max-w-full">
            <strong className="text-blue-600 dark:text-cyan-400">Venue:</strong>
            <span className="truncate max-w-[160px]">
              {activeVenue ? activeVenue.name : "None"}
            </span>
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-[#1E293B] text-slate-700 dark:text-slate-200">
            <strong className="text-blue-600 dark:text-cyan-400">Guideline Version:</strong>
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
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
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
            <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#1E293B] p-3 text-xs space-y-1.5">
              <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-cyan-400" />
                <span>Grounded Publication Assistant</span>
              </p>
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                Responses separate <strong>Verified Facts</strong> (with clickable
                official citations), <strong>Recommendations</strong>, and{" "}
                <strong>Unverified / Missing Information</strong> without fabricating
                journal fees, indexing, or submission rules.
              </p>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Suggested Prompts
              </p>
              {PUBLISH_GUIDE_SUGGESTED_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={isAsking}
                  onClick={() => void onAskPrompt(prompt)}
                  className="w-full text-left px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#1E293B] hover:border-blue-400 dark:hover:border-cyan-500/70 text-xs text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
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
                      ? "bg-[#2563EB] text-white ml-6"
                      : "bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-slate-700/80 text-slate-800 dark:text-slate-100 mr-2"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="font-semibold uppercase tracking-wider opacity-80">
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
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-700/70 space-y-1.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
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
                                  ? "border-blue-200 dark:border-cyan-700/60 bg-blue-50/70 dark:bg-cyan-950/35 text-blue-700 dark:text-cyan-300 hover:bg-blue-100 dark:hover:bg-cyan-900/40 cursor-pointer"
                                  : "border-rose-200 dark:border-rose-800 text-rose-500 cursor-not-allowed"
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
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#101827] space-y-2 shrink-0">
        {messages.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {PUBLISH_GUIDE_SUGGESTED_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={isAsking}
                onClick={() => void onAskPrompt(prompt)}
                className="shrink-0 px-2 py-1 rounded-full border border-slate-200 dark:border-slate-700 text-[10px] text-slate-600 dark:text-slate-300 hover:border-blue-400 dark:hover:border-cyan-400 cursor-pointer"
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
            className="flex-1 resize-none rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <Button
            type="submit"
            size="sm"
            variant="primary"
            isLoading={isAsking}
            disabled={!input.trim()}
            aria-label="Send guidance question"
            className="bg-[#2563EB] hover:bg-blue-700 text-white h-9 px-3"
          >
            <Send className="w-3.5 h-3.5" />
          </Button>
        </form>
      </div>
    </aside>
  );
};
