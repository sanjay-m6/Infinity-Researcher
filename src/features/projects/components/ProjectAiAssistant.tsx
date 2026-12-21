import React, { useState, useEffect, useRef } from "react";
import { Bot, Send, User, Copy, Check, FileText, Clock, Loader2 } from "lucide-react";
import { askProjectAiAssistant } from "../../../lib/desktop-api";
import { Button } from "../../../components/ui/Button";
import { LiveOrb } from "../../../components/ui/live-orb";
import { MarkdownMessage } from "../../../components/ui/MarkdownMessage";
import { cn } from "../../../lib/utils";

interface ProjectAiAssistantProps {
  projectId: string;
  projectTitle: string;
  onAppendToProjectNotes?: (content: string) => Promise<void>;
  className?: string;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
}

const QUICK_PROMPTS: Array<{ label: string; prompt: string }> = [
  {
    label: "Prioritize next tasks",
    prompt: "What tasks should I prioritize next based on our milestones?",
  },
  {
    label: "Spot bottlenecks",
    prompt: "Analyze our current progress and highlight any potential bottlenecks.",
  },
  {
    label: "Review outline",
    prompt: "Draft a literature review synthesis outline using our linked papers.",
  },
  {
    label: "Blocked tasks",
    prompt: "Are any tasks blocked by unmet prerequisites?",
  },
  {
    label: "Evaluation metrics",
    prompt: "Suggest empirical evaluation metrics for our research questions.",
  },
];

// Keep per-project assistant conversation alive across drawer close/reopen and tab switches.
const projectChatCache = new Map<string, ChatMessage[]>();

function createWelcomeMessage(projectTitle: string, id = "welcome"): ChatMessage {
  return {
    id,
    role: "assistant",
    content:
      id === "welcome_reset"
        ? `History reset. Ready to analyze **${projectTitle}**.`
        : `Project assistant for **${projectTitle}**. Grounded in this project's objectives, milestones, task dependencies, and linked literature.`,
    timestamp: new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    }),
  };
}

export const ProjectAiAssistant: React.FC<ProjectAiAssistantProps> = ({
  projectId,
  projectTitle,
  onAppendToProjectNotes,
  className = "",
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    const cached = projectChatCache.get(projectId);
    return cached && cached.length > 0 ? cached : [createWelcomeMessage(projectTitle)];
  });
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savedNoteId, setSavedNoteId] = useState<string | null>(null);
  const [noteStatusLabel, setNoteStatusLabel] = useState<Record<string, string>>({});
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    projectChatCache.set(projectId, messages);
  }, [projectId, messages]);

  useEffect(() => {
    const cached = projectChatCache.get(projectId);
    setMessages(
      cached && cached.length > 0 ? cached : [createWelcomeMessage(projectTitle)]
    );
  }, [projectId, projectTitle]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, loading]);

  const handleSend = async (questionText?: string) => {
    const textToSend = (questionText || input).trim();
    if (!textToSend || loading) return;

    const userMsg: ChatMessage = {
      id: `user_${Date.now()}`,
      role: "user",
      content: textToSend,
      timestamp: new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);

    try {
      const answer = await askProjectAiAssistant(projectId, textToSend);
      const aiMsg: ChatMessage = {
        id: `ai_${Date.now()}`,
        role: "assistant",
        content: answer,
        timestamp: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to contact provider.";
      console.error("AI Project Assistant error:", err);
      const errMsg: ChatMessage = {
        id: `err_${Date.now()}`,
        role: "assistant",
        content: `Error consulting AI assistant: ${message}`,
        timestamp: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        }),
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleSaveAsNote = async (id: string, text: string) => {
    const formatted = `### AI Copilot Note — ${projectTitle}\n${text}`;
    if (!onAppendToProjectNotes) {
      try {
        await navigator.clipboard.writeText(formatted);
        setNoteStatusLabel((prev) => ({ ...prev, [id]: "Copied for Notes" }));
      } catch {
        setNoteStatusLabel((prev) => ({ ...prev, [id]: "Copy failed" }));
      }
      setSavedNoteId(id);
      setTimeout(() => setSavedNoteId((curr) => (curr === id ? null : curr)), 2500);
      return;
    }
    try {
      await onAppendToProjectNotes(formatted);
      setNoteStatusLabel((prev) => ({ ...prev, [id]: "Saved to Notes" }));
      setSavedNoteId(id);
      setTimeout(() => setSavedNoteId((curr) => (curr === id ? null : curr)), 2500);
    } catch {
      setNoteStatusLabel((prev) => ({ ...prev, [id]: "Save failed" }));
      setSavedNoteId(id);
      setTimeout(() => setSavedNoteId((curr) => (curr === id ? null : curr)), 3000);
    }
  };

  return (
    <div
      className={cn(
        "flex flex-col h-[650px] min-h-[420px] border border-border rounded-xl bg-card overflow-hidden",
        className
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border bg-surface-muted shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-2 rounded-lg bg-primary/10 text-primary shrink-0">
            <Bot className="w-4 h-4" strokeWidth={1.5} />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground">Project assistant</h3>
            <p className="text-[11px] text-muted-foreground truncate">
              Grounded in current milestones, active tasks, and linked papers
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            const reset = [createWelcomeMessage(projectTitle, "welcome_reset")];
            projectChatCache.set(projectId, reset);
            setMessages(reset);
          }}
          className="text-xs text-muted-foreground hover:text-foreground px-2.5 py-1 rounded-md border border-border hover:bg-muted transition-colors cursor-pointer shrink-0"
        >
          Clear chat
        </button>
      </div>

      {/* Messages */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
        {messages.map((msg) => {
          const isSystemWelcome =
            msg.id === "welcome" || msg.id === "welcome_reset";

          return (
            <div
              key={msg.id}
              className={`flex items-start gap-2.5 ${
                msg.role === "user" ? "flex-row-reverse" : "flex-row"
              }`}
            >
              {msg.role === "user" ? (
                <div className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 bg-primary text-primary-foreground">
                  <User className="w-3.5 h-3.5" strokeWidth={1.5} />
                </div>
              ) : (
                <div className="w-7 h-7 rounded-full overflow-hidden ring-1 ring-border bg-muted flex items-center justify-center shrink-0">
                  <LiveOrb
                    size={28}
                    interactive={false}
                    blink
                    variant="webgl"
                    colors={["#6366f1", "#8b5cf6", "#ec4899"]}
                  />
                </div>
              )}

              <div
                className={`max-w-[85%] rounded-xl px-3.5 py-3 text-xs leading-relaxed ${
                  msg.role === "user"
                    ? "bg-primary text-primary-foreground rounded-tr-none whitespace-pre-wrap"
                    : "bg-surface-muted border border-border text-foreground rounded-tl-none"
                }`}
              >
                {msg.role === "assistant" ? (
                  <MarkdownMessage content={msg.content} className="text-xs leading-relaxed" />
                ) : (
                  msg.content
                )}

                {msg.role === "assistant" && !isSystemWelcome && (
                  <div className="flex items-center gap-2 mt-3 pt-2 border-t border-border-subtle text-[11px] text-muted-foreground">
                    <span className="flex items-center gap-1 tabular-nums">
                      <Clock className="w-3 h-3" strokeWidth={1.5} />
                      {msg.timestamp}
                    </span>
                    <div className="flex-1" />
                    <button
                      type="button"
                      onClick={() => handleCopy(msg.id, msg.content)}
                      className="flex items-center gap-1 hover:text-foreground transition-colors cursor-pointer"
                    >
                      {copiedId === msg.id ? (
                        <Check className="w-3 h-3 text-success" strokeWidth={1.5} />
                      ) : (
                        <Copy className="w-3 h-3" strokeWidth={1.5} />
                      )}
                      <span>{copiedId === msg.id ? "Copied" : "Copy"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveAsNote(msg.id, msg.content)}
                      className="flex items-center gap-1 hover:text-foreground transition-colors cursor-pointer"
                    >
                      {savedNoteId === msg.id ? (
                        <Check className="w-3 h-3 text-success" strokeWidth={1.5} />
                      ) : (
                        <FileText className="w-3 h-3" strokeWidth={1.5} />
                      )}
                      <span>
                        {savedNoteId === msg.id
                          ? noteStatusLabel[msg.id] || "Saved to notes"
                          : onAppendToProjectNotes
                            ? "Save to notes"
                            : "Copy for notes"}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {loading && (
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-full overflow-hidden ring-1 ring-border bg-muted flex items-center justify-center shrink-0">
              <LiveOrb
                size={28}
                interactive={false}
                blink
                variant="webgl"
                colors={["#6366f1", "#8b5cf6", "#ec4899"]}
              />
            </div>
            <div className="bg-surface-muted border border-border rounded-xl rounded-tl-none px-3.5 py-2.5 text-xs text-muted-foreground flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 text-primary animate-spin shrink-0" strokeWidth={1.5} />
              <span>Analyzing project structure...</span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Suggested Prompt Pills */}
      <div className="px-4 py-2.5 border-t border-border bg-surface-muted flex flex-wrap items-center gap-1.5 shrink-0">
        <span className="text-[11px] font-medium text-muted-foreground mr-1">
          Suggestions:
        </span>
        {QUICK_PROMPTS.map((item) => (
          <button
            key={item.label}
            type="button"
            title={item.prompt}
            onClick={() => handleSend(item.prompt)}
            disabled={loading}
            className="text-[11px] px-2.5 py-1 rounded-full bg-background border border-border hover:border-primary/40 text-foreground transition-colors hover:bg-muted cursor-pointer disabled:opacity-50"
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Chat Input */}
      <div className="p-3 border-t border-border bg-background shrink-0">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={loading}
            placeholder="Ask about tasks, milestones, or linked papers..."
            className="flex-1 min-w-0 px-3.5 py-2 rounded-lg border border-input bg-background text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-primary"
          />
          <Button
            type="submit"
            disabled={loading || !input.trim()}
            className="px-4 py-2 rounded-lg flex items-center gap-1.5 text-xs shrink-0"
          >
            <Send className="w-3.5 h-3.5" strokeWidth={1.5} />
            Send
          </Button>
        </form>
      </div>
    </div>
  );
};
