import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  Send,
  Loader2,
  FileText,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  BookOpen,
  User,
} from "lucide-react";
import {
  EvidenceCopilotMessage,
  EvidenceSource,
  MatrixRow,
} from "../../lib/desktop-api/types";
import * as desktopApi from "../../lib/desktop-api";
import { Button } from "../../components/ui/Button";
import { Modal } from "../../components/ui/Modal";
import { AITypingIndicator } from "../../components/loading";
import { MarkdownMessage } from "../../components/ui/MarkdownMessage";

interface EvidenceCopilotModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceId: string;
  rows: MatrixRow[];
  onNavigateToPdf?: (paperId: string, pageNumber: number) => void;
}

function generateId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

export const EvidenceCopilotModal: React.FC<EvidenceCopilotModalProps> = ({
  isOpen,
  onClose,
  workspaceId,
  rows,
  onNavigateToPdf,
}) => {
  const [messages, setMessages] = useState<EvidenceCopilotMessage[]>([]);
  const [inputQuery, setInputQuery] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [sessionId] = useState(() => `session_matrix_${workspaceId}`);
  const [expandedEvidence, setExpandedEvidence] = useState<Record<string, boolean>>({});
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const loadMessages = useCallback(async () => {
    try {
      const history = await desktopApi.getEvidenceCopilotMessages(sessionId);
      if (history && history.length > 0) {
        setMessages(history);
      } else {
        // Welcome message
        setMessages([
          {
            id: "msg_welcome",
            session_id: sessionId,
            role: "assistant",
            content: `I am your Evidence-Linked Copilot for this Literature Review Matrix (${rows.length} papers loaded). Ask me to compare findings, explain methodologies, or synthesize limitations across studies. Every response includes verifiable page-level evidence chips.`,
            evidence_sources_json: "[]",
            created_at: new Date().toISOString(),
          },
        ]);
      }
    } catch (err) {
      console.warn("Could not load copilot messages:", err);
    }
  }, [sessionId, rows.length]);

  useEffect(() => {
    if (isOpen) {
      void loadMessages();
    }
  }, [isOpen, loadMessages]);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        onClose();
      }
    };
    if (isOpen) {
      window.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  const handleSend = async (queryToSend?: string) => {
    const q = queryToSend || inputQuery;
    if (!q.trim() || isLoading) return;

    setInputQuery("");
    setIsLoading(true);

    // Optimistic user message
    const tempUserMsg: EvidenceCopilotMessage = {
      id: generateId("usr"),
      session_id: sessionId,
      role: "user",
      content: q,
      evidence_sources_json: "[]",
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUserMsg]);

    try {
      const assistantMsg = await desktopApi.askEvidenceCopilot(
        sessionId,
        q,
        workspaceId,
        rows.length > 0 ? rows[0].paper_id : null
      );
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      console.error("Copilot request failed:", err);
      const msg = desktopApi.getErrorMessage(
        err,
        "Failed to communicate with local AI assistant."
      );
      const errorMsg: EvidenceCopilotMessage = {
        id: generateId("err"),
        session_id: sessionId,
        role: "assistant",
        content: `Error generating response: ${msg}. Please check local index.`,
        evidence_sources_json: "[]",
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsLoading(false);
    }
  };

  const toggleEvidence = (msgId: string) => {
    setExpandedEvidence((prev) => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  if (!isOpen) return null;

  const quickPrompts = [
    "Compare the experimental results and metrics across papers",
    "What datasets and sample sizes were evaluated?",
    "What common limitations are reported across studies?",
    "Synthesize the research questions and objectives",
  ];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Evidence-Linked Copilot"
      description={`Grounded QA · Scope: Matrix Workspace (${rows.length} papers) · Verifiable citations`}
      maxWidth="3xl"
      bodyClassName="flex flex-col flex-1 min-h-0 overflow-hidden h-[75vh]"
    >
      {/* Quick Suggestion Chips */}
      <div className="px-6 py-2 bg-surface-muted border-b border-border flex items-center gap-2 overflow-x-auto text-xs shrink-0">
        <span className="text-muted-foreground font-medium whitespace-nowrap">Suggested:</span>
        {quickPrompts.map((p, idx) => (
          <button
            key={idx}
            onClick={() => handleSend(p)}
            disabled={isLoading}
            className="px-2.5 py-1 rounded-lg bg-card border border-border hover:border-primary text-foreground hover:text-primary whitespace-nowrap transition-colors cursor-pointer"
          >
            {p}
          </button>
        ))}
      </div>

      {/* Message Stream */}
      <div className="flex-1 overflow-y-auto p-6 space-y-4">
        {messages.map((msg) => {
          const evidenceList: EvidenceSource[] = (() => {
            try {
              return JSON.parse(msg.evidence_sources_json || "[]");
            } catch {
              return [];
            }
          })();
          const isAssistant = msg.role === "assistant";
          const isEvidenceOpen = expandedEvidence[msg.id];

          return (
            <div
              key={msg.id}
              className={`flex gap-3 ${isAssistant ? "items-start" : "items-start justify-end"}`}
            >
              {isAssistant && (
                <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary border border-primary/20 flex items-center justify-center shrink-0">
                  <BookOpen className="w-4 h-4" strokeWidth={1.5} />
                </div>
              )}

              <div
                className={`max-w-[85%] rounded-xl p-4 text-sm leading-relaxed ${
                  isAssistant
                    ? "bg-surface-muted text-foreground border border-border"
                    : "bg-primary text-primary-foreground"
                }`}
              >
                {isAssistant ? (
                  <MarkdownMessage content={msg.content} />
                ) : (
                  <div className="whitespace-pre-wrap">{msg.content}</div>
                )}

                {/* Evidence Drawer in Assistant Messages */}
                {isAssistant && evidenceList.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-border">
                    <button
                      onClick={() => toggleEvidence(msg.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span className="tabular-nums">
                        Show Supporting Evidence ({evidenceList.length} passages)
                      </span>
                      {isEvidenceOpen ? (
                        <ChevronUp className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                    </button>

                    {isEvidenceOpen && (
                      <div className="mt-3 space-y-2">
                        {evidenceList.map((ev, evIdx) => (
                          <div
                            key={evIdx}
                            className="p-3 rounded-xl bg-card border border-border text-xs space-y-1.5"
                          >
                            <div className="flex items-center justify-between text-muted-foreground">
                              <span className="font-medium text-foreground line-clamp-1">
                                {ev.paper_title}
                              </span>
                              <div className="flex items-center gap-1.5">
                                {ev.page_number && (
                                  <span className="font-mono tabular-nums px-1.5 py-0.5 rounded bg-surface-muted text-[11px] text-foreground">
                                    p. {ev.page_number}
                                  </span>
                                )}
                                <span className="text-success font-medium tabular-nums">
                                  {Math.round(ev.confidence * 100)}%
                                </span>
                              </div>
                            </div>
                            <p className="text-foreground bg-surface-muted p-2 rounded-lg border border-border-subtle">
                              "{ev.passage}"
                            </p>
                            {onNavigateToPdf && ev.page_number && (
                              <button
                                onClick={() =>
                                  onNavigateToPdf(ev.paper_id, ev.page_number!)
                                }
                                className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline pt-0.5 font-medium cursor-pointer"
                              >
                                <ExternalLink className="w-3 h-3" strokeWidth={1.5} />
                                Open Page <span className="tabular-nums">{ev.page_number}</span> in PDF Reader
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {!isAssistant && (
                <div className="w-8 h-8 rounded-lg bg-muted text-foreground flex items-center justify-center shrink-0">
                  <User className="w-4 h-4" strokeWidth={1.5} />
                </div>
              )}
            </div>
          );
        })}

        <AITypingIndicator
          visible={isLoading}
          activityState="generating"
          context="matrix_copilot"
          statusMessage="Searching local library passages and synthesizing verifiable evidence..."
          variant="chat"
        />

        <div ref={messagesEndRef} />
      </div>

      {/* Input Bar */}
      <div className="p-4 border-t border-border bg-surface-muted shrink-0">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={inputQuery}
            onChange={(e) => setInputQuery(e.target.value)}
            placeholder="Ask a question about these papers (e.g. 'Compare the sample sizes and metrics')..."
            disabled={isLoading}
            className="flex-1 p-3 rounded-xl border border-input bg-card text-sm text-foreground placeholder:text-muted-foreground focus:ring-2 focus:ring-ring focus:outline-none"
          />
          <Button
            type="submit"
            variant="primary"
            disabled={!inputQuery.trim() || isLoading}
            className="px-4 py-3 rounded-xl flex items-center gap-2"
          >
            {isLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" strokeWidth={1.5} />
            )}
            <span>Ask</span>
          </Button>
        </form>
      </div>
    </Modal>
  );
};
