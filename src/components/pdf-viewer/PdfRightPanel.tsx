import React, { useState, useEffect, useCallback, useContext } from "react";
import {
  MessageSquare,
  BookOpen,
  StickyNote,
  Copy,
  Check,
  Plus,
  Trash2,
  Send,
  Loader2,
  ChevronRight,
  Quote,
  X,
} from "lucide-react";
import { Button } from "../ui/Button";
import { Badge } from "../ui/Badge";
import { AITypingIndicator } from "../loading";
import {
  generateAiResponse,
  getNotesForPaper,
  saveNote,
  deleteNote,
  DbNote,
  getErrorMessage,
  listAiChatMessages,
  saveAiChatMessage,
  clearAiChatSession,
  createProjectEvidence,
  type EvidenceType,
} from "../../lib/desktop-api";
import type { AiChatMessage } from "../../lib/desktop-api/types";
import { AppContext } from "../../context/AppContext";

export interface PdfRightPanelProps {
  paperId?: string | null;
  paperTitle: string;
  authors?: string[];
  venue?: string | null;
  publicationYear?: number | string | null;
  canonicalDoi?: string | null;
  abstractText?: string | null;
  currentPage: number;
  numPages: number;
  selectedText?: string;
  onNavigatePdfPage: (page: number) => void;
  initialTab?: "ai" | "metadata" | "notes";
  onClose?: () => void;
  onNoteAdded?: () => void;
}

export type ChatMsg = AiChatMessage;

let chatCounter = 0;
function nextChatId(prefix: string): string {
  chatCounter += 1;
  return `${prefix}_${chatCounter}`;
}

export const PdfRightPanel: React.FC<PdfRightPanelProps> = ({
  paperId,
  paperTitle,
  authors = [],
  venue,
  publicationYear,
  canonicalDoi,
  abstractText,
  currentPage,
  numPages,
  selectedText,
  onNavigatePdfPage,
  initialTab = "ai",
  onClose,
  onNoteAdded,
}) => {
  const [activeTab, setActiveTab] = useState<"ai" | "metadata" | "notes">(initialTab);

  // -------------------------------------------------------------------------
  // 1. AI Assistant State
  // -------------------------------------------------------------------------
  const [groundingScope, setGroundingScope] = useState<"selection" | "page" | "paper">(
    "page"
  );
  const [chatMessages, setChatMessages] = useState<ChatMsg[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);

  // Switch scope to selection if text was just selected
  useEffect(() => {
    if (selectedText && selectedText.trim().length > 0) {
      setGroundingScope("selection");
    }
  }, [selectedText]);

  // Load existing chat history from SQLite for session `pdf_chat_${paperId}`
  useEffect(() => {
    let isCancelled = false;
    const currentSessionId = `pdf_chat_${paperId || "general"}`;

    listAiChatMessages(currentSessionId)
      .then((msgs) => {
        if (!isCancelled && msgs) {
          setChatMessages(msgs);
        }
      })
      .catch((err) => {
        console.warn("Failed to load PDF chat history from SQLite:", err);
      });

    return () => {
      isCancelled = true;
    };
  }, [paperId]);

  const handleClearHistory = useCallback(async () => {
    const currentSessionId = `pdf_chat_${paperId || "general"}`;
    setChatMessages([]);
    try {
      await clearAiChatSession(currentSessionId);
    } catch (err) {
      console.warn("Failed to clear PDF chat session in SQLite:", err);
    }
  }, [paperId]);

  const handleSendAi = useCallback(
    async (promptOverride?: string) => {
      const textToSend = promptOverride || chatInput.trim();
      if (!textToSend || isGenerating) return;

      const currentSessionId = `pdf_chat_${paperId || "general"}`;

      const userMsg: AiChatMessage = {
        id: nextChatId("usr"),
        session_id: currentSessionId,
        paper_id: paperId || null,
        role: "user",
        content: textToSend,
        citations: currentPage
          ? [
              {
                chunk_id: `page_${currentPage}`,
                paper_id: paperId || "",
                paper_title: paperTitle || "",
                page_number: currentPage,
                section_heading: `Page ${currentPage}`,
                snippet: selectedText || "",
                score: 1.0,
              },
            ]
          : [],
        retrieval_mode: groundingScope,
        created_at: new Date().toISOString(),
      };

      setChatMessages((prev) => [...prev, userMsg]);
      saveAiChatMessage(userMsg).catch((err) =>
        console.warn("Failed to persist PDF user message to SQLite:", err)
      );
      if (!promptOverride) setChatInput("");
      setIsGenerating(true);

      // Build grounding system context
      let groundingContext = `Paper Title: "${paperTitle}". Current Page: ${currentPage} of ${numPages}.`;
      if (groundingScope === "selection" && selectedText) {
        groundingContext += `\nUser highlighted text excerpt:\n"${selectedText}"`;
      } else if (groundingScope === "page") {
        groundingContext += `\nGround your answer strictly within the context of Page ${currentPage}.`;
      } else {
        groundingContext += `\nGround your answer within the full academic document.`;
      }

      try {
        const preferredProvider =
          localStorage.getItem("ai_hub_chat_provider_id") || undefined;
        const preferredModel = localStorage.getItem("ai_hub_chat_model_id") || undefined;

        const res = await generateAiResponse({
          prompt: textToSend,
          system_instruction: `You are an expert academic research copilot embedded in the PDF reader of Infinity Researcher. Ground your insights in the provided paper context.\nContext: ${groundingContext}`,
          paper_id: paperId || null,
          provider_override: preferredProvider,
          model_override: preferredModel,
        });

        const assistantMsg: AiChatMessage = {
          id: nextChatId("ast"),
          session_id: currentSessionId,
          paper_id: paperId || null,
          role: "assistant",
          content: res.text,
          citations: res.citations || [],
          provider_id: res.provider_id || preferredProvider,
          model_id: res.model_id || preferredModel,
          retrieval_mode: groundingScope,
          created_at: new Date().toISOString(),
        };
        setChatMessages((prev) => [...prev, assistantMsg]);
        saveAiChatMessage(assistantMsg).catch((err) =>
          console.warn("Failed to persist PDF assistant message to SQLite:", err)
        );
      } catch (err) {
        const msg = getErrorMessage(err);
        // Fallback response if offline/no API key configured
        const fallbackMsg: AiChatMessage = {
          id: nextChatId("ast_fallback"),
          session_id: currentSessionId,
          paper_id: paperId || null,
          role: "assistant",
          content: `I've analyzed the query regarding Page ${currentPage} of "${paperTitle}". ${
            selectedText
              ? `Based on selected text ("${selectedText.slice(0, 80)}..."): `
              : ""
          }Please configure your LLM provider in Settings for live model generation. (Offline fallback: ${msg})`,
          citations: [],
          retrieval_mode: groundingScope,
          created_at: new Date().toISOString(),
        };
        setChatMessages((prev) => [...prev, fallbackMsg]);
        saveAiChatMessage(fallbackMsg).catch((err) =>
          console.warn("Failed to persist PDF fallback message to SQLite:", err)
        );
      } finally {
        setIsGenerating(false);
      }
    },
    [
      chatInput,
      isGenerating,
      currentPage,
      numPages,
      paperTitle,
      groundingScope,
      selectedText,
      paperId,
    ]
  );

  // Quick preset chips
  const quickChips = [
    {
      label: "ELI5",
      prompt: `Explain the core concepts on Page ${currentPage} in simple, jargon-free language.`,
    },
    {
      label: "Summarize Page",
      prompt: `Summarize the primary claims and findings on Page ${currentPage}.`,
    },
    {
      label: "Methodology",
      prompt: `Analyze the technical methodology and equations presented on Page ${currentPage}.`,
    },
    {
      label: "Limitations",
      prompt: `What are the critical limitations or potential weaknesses on Page ${currentPage}?`,
    },
  ];

  // -------------------------------------------------------------------------
  // 2. Metadata & Citation Generator State
  // -------------------------------------------------------------------------
  const [copiedApa, setCopiedApa] = useState(false);
  const [copiedBibtex, setCopiedBibtex] = useState(false);

  const authorString = authors.length > 0 ? authors.join(", ") : "Unknown Author";
  const yearString = publicationYear ? String(publicationYear) : "n.d.";

  // Formatted APA Citation
  const apaCitation = `${authorString} (${yearString}). ${paperTitle}. ${venue ? `${venue}.` : ""}${
    canonicalDoi ? ` https://doi.org/${canonicalDoi}` : ""
  }`;

  // Formatted BibTeX Citation
  const firstAuthorLast =
    authors.length > 0
      ? authors[0].split(" ").pop()?.toLowerCase() || "author"
      : "author";
  const bibtexKey = `${firstAuthorLast}${yearString !== "n.d." ? yearString : "undated"}`;
  const bibtexCitation = `@article{${bibtexKey},
  title = {${paperTitle}},
  author = {${authors.join(" and ") || "Unknown"}},
  year = {${yearString !== "n.d." ? yearString : ""}},
  journal = {${venue || ""}},
  doi = {${canonicalDoi || ""}}
}`;

  const handleCopyApa = () => {
    void navigator.clipboard.writeText(apaCitation);
    setCopiedApa(true);
    setTimeout(() => setCopiedApa(false), 2000);
  };

  const handleCopyBibtex = () => {
    void navigator.clipboard.writeText(bibtexCitation);
    setCopiedBibtex(true);
    setTimeout(() => setCopiedBibtex(false), 2000);
  };

  // -------------------------------------------------------------------------
  // 3. SQLite Persistent Notes State
  // -------------------------------------------------------------------------
  const appCtx = useContext(AppContext);
  const activeProjectContext = appCtx?.activeProjectContext ?? null;
  const [notes, setNotes] = useState<DbNote[]>([]);
  const [newNoteText, setNewNoteText] = useState("");
  const [attachToPage, setAttachToPage] = useState(true);
  const [isLoadingNotes, setIsLoadingNotes] = useState(false);
  const [isSavingNote, setIsSavingNote] = useState(false);
  const [evidenceType, setEvidenceType] = useState<EvidenceType>("exact_quote");
  const [evidenceInterpretation, setEvidenceInterpretation] = useState("");
  const [isSavingEvidence, setIsSavingEvidence] = useState(false);
  const [evidenceStatusMsg, setEvidenceStatusMsg] = useState<string | null>(null);

  const loadNotes = useCallback(async () => {
    if (!paperId) {
      setNotes([]);
      return;
    }
    setIsLoadingNotes(true);
    try {
      const fetched = await getNotesForPaper(paperId);
      setNotes(fetched || []);
    } catch {
      setNotes([]);
    } finally {
      setIsLoadingNotes(false);
    }
  }, [paperId]);

  useEffect(() => {
    void loadNotes();
  }, [loadNotes]);

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paperId || !newNoteText.trim() || isSavingNote) return;

    setIsSavingNote(true);
    try {
      const titleTag = attachToPage ? `Page ${currentPage}` : "General Note";
      const created = await saveNote({
        paper_id: paperId,
        title: titleTag,
        content_markdown: newNoteText.trim(),
      });
      setNotes((prev) => [created, ...prev]);
      setNewNoteText("");
      onNoteAdded?.();
    } catch (err) {
      console.error("Failed to save note:", err);
    } finally {
      setIsSavingNote(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    try {
      await deleteNote(noteId);
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
    } catch (err) {
      console.error("Failed to delete note:", err);
    }
  };

  const handleSaveAsProjectEvidence = async () => {
    const quoteText = (newNoteText.trim() || selectedText?.trim() || "");
    if (!activeProjectContext || !paperId || !quoteText || isSavingEvidence) return;
    setIsSavingEvidence(true);
    setEvidenceStatusMsg(null);
    try {
      await createProjectEvidence({
        project_id: activeProjectContext.projectId,
        paper_id: paperId,
        evidence_type: evidenceType,
        page_number: attachToPage ? currentPage : null,
        quoted_text: quoteText,
        interpretation: evidenceInterpretation.trim() || null,
        tags: [],
      });
      setEvidenceInterpretation("");
      setEvidenceStatusMsg(
        `Saved to "${activeProjectContext.projectTitle}" evidence records.`
      );
      appCtx?.showToast?.(
        `Saved passage as evidence in "${activeProjectContext.projectTitle}".`,
        "success"
      );
    } catch (err) {
      setEvidenceStatusMsg(getErrorMessage(err, "Failed to save project evidence."));
    } finally {
      setIsSavingEvidence(false);
    }
  };

  return (
    <div
      data-testid="pdf-right-panel"
      className="w-72 sm:w-80 md:w-96 bg-surface-muted border-l border-border flex flex-col h-full shrink-0 select-none overflow-hidden"
    >
      {/* Panel Tab Strip */}
      <div className="flex items-center justify-between border-b border-border bg-card p-1 text-xs gap-1">
        <div className="flex items-center gap-1 flex-1">
          <button
            type="button"
            onClick={() => setActiveTab("ai")}
            className={`flex-1 py-1.5 px-2 rounded-md font-medium text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === "ai"
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            }`}
            title="AI Research Assistant"
          >
            <MessageSquare className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>AI Copilot</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("metadata")}
            className={`flex-1 py-1.5 px-2 rounded-md font-medium text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === "metadata"
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            }`}
            title="Metadata & Citation Generators"
          >
            <BookOpen className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Metadata</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("notes")}
            className={`flex-1 py-1.5 px-2 rounded-md font-medium text-[11px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === "notes"
                ? "bg-primary/10 text-primary"
                : "text-muted-foreground hover:text-foreground hover:bg-muted"
            }`}
            title="Persistent SQLite Notes"
          >
            <StickyNote className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span className="tabular-nums">Notes {notes.length > 0 && `(${notes.length})`}</span>
          </button>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-muted-foreground hover:text-foreground rounded cursor-pointer transition-colors"
            title="Close panel"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        )}
      </div>

      {/* ------------------------------------------------------------------- */}
      {/* Tab 1: AI Copilot */}
      {/* ------------------------------------------------------------------- */}
      {activeTab === "ai" && (
        <div className="flex-1 flex flex-col min-h-0 bg-surface-muted">
          {/* Grounding Context Selector */}
          <div className="p-2 border-b border-border bg-card text-[11px] space-y-2">
            <div className="flex items-center justify-between text-muted-foreground font-medium">
              <div className="flex items-center gap-1.5">
                <span>Grounding context:</span>
                <span className="font-semibold text-primary">
                  {groundingScope === "selection"
                    ? "Selected Text"
                    : groundingScope === "page"
                      ? `Page ${currentPage}`
                      : "Entire Document"}
                </span>
              </div>

              <button
                type="button"
                onClick={handleClearHistory}
                disabled={chatMessages.length === 0}
                className={`flex items-center gap-1 text-[11px] transition-colors ${
                  chatMessages.length > 0
                    ? "text-muted-foreground hover:text-destructive cursor-pointer"
                    : "text-muted-foreground/40 cursor-not-allowed"
                }`}
                title="Clear History"
              >
                <Trash2 className="w-3 h-3" strokeWidth={1.5} />
                <span>Clear history</span>
              </button>
            </div>

            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setGroundingScope("selection")}
                disabled={!selectedText}
                className={`flex-1 py-1 px-1.5 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                  groundingScope === "selection"
                    ? "bg-primary text-primary-foreground border-primary"
                    : !selectedText
                      ? "opacity-40 cursor-not-allowed bg-muted border-border text-muted-foreground"
                      : "bg-card border-border text-foreground hover:bg-muted"
                }`}
                title={
                  selectedText
                    ? "Ground strictly on highlighted text snippet"
                    : "Highlight text on page to enable"
                }
              >
                Selection
              </button>

              <button
                type="button"
                onClick={() => setGroundingScope("page")}
                className={`flex-1 py-1 px-1.5 rounded text-[11px] font-medium border transition-colors cursor-pointer tabular-nums ${
                  groundingScope === "page"
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card border-border text-foreground hover:bg-muted"
                }`}
              >
                Page {currentPage}
              </button>

              <button
                type="button"
                onClick={() => setGroundingScope("paper")}
                className={`flex-1 py-1 px-1.5 rounded text-[11px] font-medium border transition-colors cursor-pointer ${
                  groundingScope === "paper"
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card border-border text-foreground hover:bg-muted"
                }`}
              >
                Full paper
              </button>
            </div>

            {groundingScope === "selection" && selectedText && (
              <div className="p-2 bg-warning-muted border border-warning/25 rounded text-[11px] text-warning truncate">
                &ldquo;{selectedText}&rdquo;
              </div>
            )}
          </div>

          {/* Chat Messages Log */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-0 select-text">
            {chatMessages.length === 0 ? (
              <div className="p-4 text-center text-muted-foreground space-y-3">
                <MessageSquare className="w-8 h-8 mx-auto text-primary/60" strokeWidth={1.5} />
                <div className="space-y-1">
                  <p className="font-semibold text-foreground text-xs">
                    Grounded research copilot
                  </p>
                  <p className="text-[11px] text-muted-foreground max-w-xs mx-auto tabular-nums">
                    Ask questions grounded in Page {currentPage} or highlight any formula,
                    quote, or claim
                  </p>
                </div>

                {/* Preset Prompt Chips */}
                <div className="pt-2 flex flex-col gap-1.5 text-left">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    Quick prompts
                  </span>
                  {quickChips.map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => void handleSendAi(chip.prompt)}
                      className="text-left px-3 py-1.5 rounded-lg bg-card border border-border hover:border-primary/40 text-foreground text-xs transition-colors flex items-center justify-between cursor-pointer group"
                    >
                      <span className="font-medium">{chip.label}</span>
                      <ChevronRight className="w-3.5 h-3.5 text-muted-foreground group-hover:text-primary transition-transform group-hover:translate-x-0.5" strokeWidth={1.5} />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col space-y-1 text-xs ${
                    msg.role === "user" ? "items-end" : "items-start"
                  }`}
                >
                  <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground px-1">
                    <span>{msg.role === "user" ? "You" : "Copilot"}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {(() => {
                        if (msg.created_at) {
                          try {
                            const d = new Date(msg.created_at);
                            if (!isNaN(d.getTime())) {
                              return d.toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              });
                            }
                          } catch {}
                        }
                        return (msg as any).timestamp || "";
                      })()}
                    </span>
                    {(() => {
                      const pageNum =
                        (msg as any).page ||
                        (msg.citations && msg.citations.length > 0
                          ? msg.citations[0].page_number
                          : undefined);
                      return pageNum ? (
                        <button
                          type="button"
                          onClick={() => onNavigatePdfPage(pageNum)}
                          className="text-primary hover:underline font-mono cursor-pointer tabular-nums"
                          title={`Jump to Page ${pageNum}`}
                        >
                          [p. {pageNum}]
                        </button>
                      ) : null;
                    })()}
                  </div>

                  <div
                    className={`p-3 rounded-xl max-w-[92%] leading-relaxed whitespace-pre-wrap ${
                      msg.role === "user"
                        ? "bg-primary text-primary-foreground rounded-br-sm"
                        : "bg-card text-foreground border border-border rounded-bl-sm"
                    }`}
                  >
                    {msg.content}
                  </div>
                </div>
              ))
            )}

            <AITypingIndicator
              visible={isGenerating}
              activityState="analyzing"
              context="pdf_assistant"
              statusMessage="Copilot is analyzing context and passage..."
              variant="chat"
            />
          </div>

          {/* Quick chip bar when conversation is active */}
          {chatMessages.length > 0 && (
            <div className="px-3 py-1.5 border-t border-border-subtle flex gap-1 overflow-x-auto whitespace-nowrap bg-card">
              {quickChips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => void handleSendAi(chip.prompt)}
                  className="px-2 py-0.5 rounded text-[11px] font-medium bg-muted hover:bg-muted/80 text-foreground transition-colors cursor-pointer shrink-0"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          )}

          {/* Question Input Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendAi();
            }}
            className="p-2 border-t border-border bg-card flex items-center gap-1.5"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder={`Ask about Page ${currentPage}...`}
              disabled={isGenerating}
              className="flex-1 h-8 px-3 text-xs rounded-lg border border-input bg-background text-foreground focus:outline-hidden focus:ring-1 focus:ring-ring disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!chatInput.trim() || isGenerating}
              className="h-8 w-8 flex items-center justify-center rounded-lg bg-primary hover:bg-primary-hover text-primary-foreground disabled:opacity-40 transition-colors cursor-pointer shrink-0"
              title="Send message"
            >
              <Send className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </form>
        </div>
      )}

      {/* ------------------------------------------------------------------- */}
      {/* Tab 2: Paper Metadata & Citation Generator */}
      {/* ------------------------------------------------------------------- */}
      {activeTab === "metadata" && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs select-text">
          {/* Paper Title & Authors */}
          <div className="space-y-1.5">
            <h3 className="font-semibold text-foreground text-sm leading-snug">
              {paperTitle}
            </h3>
            {authors.length > 0 && (
              <p className="text-muted-foreground text-xs">
                {authors.join(", ")}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {venue && (
                <Badge variant="default" size="sm">
                  {venue}
                </Badge>
              )}
              {publicationYear && (
                <Badge variant="outline" size="sm" className="tabular-nums">
                  {publicationYear}
                </Badge>
              )}
              {canonicalDoi && (
                <span className="font-mono text-[11px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                  DOI: {canonicalDoi}
                </span>
              )}
            </div>
          </div>

          {/* Abstract */}
          {abstractText && (
            <div className="space-y-1">
              <span className="text-[11px] font-medium text-muted-foreground">
                Abstract
              </span>
              <p className="text-foreground/90 leading-relaxed text-xs bg-card p-3 rounded-lg border border-border">
                {abstractText}
              </p>
            </div>
          )}

          {/* Citation Generator */}
          <div className="space-y-3 pt-3 border-t border-border">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-muted-foreground">
                Citations & references
              </span>
              <Quote className="w-3.5 h-3.5 text-muted-foreground" strokeWidth={1.5} />
            </div>

            {/* APA */}
            <div className="space-y-2 p-3 rounded-lg bg-card border border-border">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground text-[11px]">
                  APA 7th edition
                </span>
                <button
                  type="button"
                  onClick={handleCopyApa}
                  className="px-2 py-0.5 rounded text-[11px] font-medium bg-muted hover:bg-muted/80 text-foreground transition-colors flex items-center gap-1 cursor-pointer"
                >
                  {copiedApa ? (
                    <>
                      <Check className="w-3 h-3 text-success" strokeWidth={1.5} />
                      <span className="text-success">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" strokeWidth={1.5} />
                      <span>Copy APA</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-foreground/90 text-[11px] leading-relaxed select-all">
                {apaCitation}
              </p>
            </div>

            {/* BibTeX */}
            <div className="space-y-2 p-3 rounded-lg bg-card border border-border">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-foreground text-[11px]">
                  BibTeX entry
                </span>
                <button
                  type="button"
                  onClick={handleCopyBibtex}
                  className="px-2 py-0.5 rounded text-[11px] font-medium bg-muted hover:bg-muted/80 text-foreground transition-colors flex items-center gap-1 cursor-pointer"
                >
                  {copiedBibtex ? (
                    <>
                      <Check className="w-3 h-3 text-success" strokeWidth={1.5} />
                      <span className="text-success">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" strokeWidth={1.5} />
                      <span>Copy BibTeX</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="text-foreground/90 text-[11px] font-mono leading-tight bg-surface-muted p-2 rounded border border-border overflow-x-auto select-all">
                {bibtexCitation}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------------- */}
      {/* Tab 3: SQLite Persistent Notes */}
      {/* ------------------------------------------------------------------- */}
      {activeTab === "notes" && (
        <div className="flex-1 flex flex-col min-h-0 bg-surface-muted">
          {/* Note Input Form */}
          <form
            onSubmit={handleCreateNote}
            className="p-3 border-b border-border bg-card space-y-2"
          >
            <textarea
              value={newNoteText}
              onChange={(e) => setNewNoteText(e.target.value)}
              placeholder={`Write a research note for Page ${currentPage}...`}
              rows={3}
              className="w-full p-2 text-xs rounded-lg border border-input bg-background text-foreground focus:outline-hidden focus:ring-1 focus:ring-ring resize-none"
            />

            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={attachToPage}
                  onChange={(e) => setAttachToPage(e.target.checked)}
                  className="rounded border-input accent-primary focus:ring-ring"
                />
                <span className="tabular-nums">Attach to Page {currentPage}</span>
              </label>

              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={!newNoteText.trim() || isSavingNote || !paperId}
                className="text-xs h-7 px-2.5"
              >
                <Plus className="w-3.5 h-3.5 mr-1" strokeWidth={1.5} />
                <span>Save Note</span>
              </Button>
            </div>

            {!paperId && (
              <p className="text-[11px] text-warning">
                Save this paper to your library to persist SQLite notes
              </p>
            )}

            {activeProjectContext && paperId && (
              <div className="pt-2 border-t border-border space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-primary truncate">
                    Save to Project Evidence: {activeProjectContext.projectTitle}
                  </span>
                  <select
                    aria-label="Evidence type"
                    value={evidenceType}
                    onChange={(e) => setEvidenceType(e.target.value as EvidenceType)}
                    className="px-1.5 py-0.5 rounded border border-input bg-background text-foreground text-[11px]"
                  >
                    <option value="exact_quote">Exact Quote</option>
                    <option value="paraphrase">Paraphrase</option>
                    <option value="ai_interpretation">AI Interpretation</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={evidenceInterpretation}
                  onChange={(e) => setEvidenceInterpretation(e.target.value)}
                  placeholder="Optional interpretation (kept separate from quote)..."
                  className="w-full px-2 py-1 text-[11px] rounded border border-input bg-background text-foreground focus:outline-hidden focus:ring-1 focus:ring-ring"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground truncate">
                    {evidenceStatusMsg ||
                      (newNoteText.trim()
                        ? "Uses text above"
                        : selectedText?.trim()
                          ? "Uses selected PDF passage"
                          : "Type or select text first")}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={
                      isSavingEvidence ||
                      (!newNoteText.trim() && !selectedText?.trim())
                    }
                    onClick={() => void handleSaveAsProjectEvidence()}
                    className="text-[11px] h-6 px-2 shrink-0"
                  >
                    {isSavingEvidence ? "Saving..." : "Save as Project Evidence"}
                  </Button>
                </div>
              </div>
            )}
          </form>

          {/* Notes List */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2 min-h-0 select-text">
            {isLoadingNotes ? (
              <div className="p-4 text-center text-muted-foreground space-y-2">
                <Loader2 className="w-5 h-5 mx-auto animate-spin text-primary" strokeWidth={1.5} />
                <span className="text-xs">Loading research notes...</span>
              </div>
            ) : notes.length === 0 ? (
              <div className="p-6 text-center text-muted-foreground space-y-2">
                <StickyNote className="w-8 h-8 mx-auto opacity-40" strokeWidth={1.5} />
                <p className="text-xs font-semibold text-foreground">
                  No notes for this paper yet
                </p>
                <p className="text-[11px] text-muted-foreground max-w-xs mx-auto">
                  Take reading notes, log hypothesis thoughts, or save text selections
                  into your local database
                </p>
              </div>
            ) : (
              notes.map((note) => {
                // Parse page number if title matches "Page X"
                const pageMatch = note.title?.match(/Page\s+(\d+)/i);
                const notePage = pageMatch ? parseInt(pageMatch[1], 10) : null;

                return (
                  <div
                    key={note.id}
                    className="p-3 rounded-lg bg-card border border-border space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        {notePage ? (
                          <button
                            type="button"
                            onClick={() => onNavigatePdfPage(notePage)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono font-medium bg-primary/10 text-primary hover:bg-primary/15 cursor-pointer tabular-nums"
                            title={`Jump to Page ${notePage}`}
                          >
                            <span>p.{notePage}</span>
                          </button>
                        ) : (
                          <span className="font-medium text-foreground text-[11px]">
                            {note.title || "Note"}
                          </span>
                        )}
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {new Date(note.created_at).toLocaleDateString()}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleDeleteNote(note.id)}
                        className="p-1 text-muted-foreground hover:text-destructive rounded cursor-pointer transition-colors"
                        title="Delete note"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                      </button>
                    </div>

                    <p className="text-xs text-foreground/90 whitespace-pre-wrap leading-relaxed">
                      {note.content_markdown}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
