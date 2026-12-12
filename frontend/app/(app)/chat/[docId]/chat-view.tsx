"use client";

import {
  Fragment,
  Suspense,
  use,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { browser } from "react-dom";
import Link from "next/link";
import { useParams } from "next/navigation";
import { MenuButton } from "@/components/app-shell";
import { LogoMark } from "@/components/logo";
import {
  ApiError,
  askQuestion,
  errorMessage,
  getDocument,
  getMessages,
  listConversations,
  type Citation,
  type DocumentInfo,
  type Message,
} from "@/lib/api";

// A message as shown on screen: the API Message plus UI-only fields.
interface ChatMessage extends Message {
  key: string; // stable React key
  streaming?: boolean; // assistant answer still arriving
  error?: string; // stream failed part-way
  stats?: { latency_ms: number; tokens_in: number | null; tokens_out: number | null };
}

let keyCounter = 0;
const newKey = () => `msg-${keyCounter++}`;

export default function ChatView() {
  // With cacheComponents, the [docId] param is only known at request time,
  // so the component reading it must sit inside a Suspense boundary.
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center">
          <TypingDots />
        </div>
      }
    >
      <Chat />
    </Suspense>
  );
}

function Chat() {
  // Render only in the browser (we need localStorage for the token).
  use(browser("Reads the auth token from localStorage."));
  const { docId } = useParams<{ docId: string }>();

  const [doc, setDoc] = useState<DocumentInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [conversationId, setConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Load the document, then its most recent conversation (if any).
  useEffect(() => {
    let cancelled = false; // ignore results if docId changes / we unmount

    async function load() {
      try {
        const document = await getDocument(docId);
        if (cancelled) return;
        setDoc(document);
        if (document.status === "ready") {
          const conversations = await listConversations(docId);
          const latest = conversations[0]; // newest first
          if (latest) {
            const history = await getMessages(latest.id);
            if (cancelled) return;
            setConversationId(latest.id);
            setMessages(history.map((m) => ({ ...m, key: newKey() })));
          }
        }
      } catch (err) {
        if (cancelled) return;
        setLoadError(
          err instanceof ApiError && err.status === 404
            ? "Document not found."
            : errorMessage(err),
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [docId]);

  // Stop any in-flight answer stream when leaving the page.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Auto-scroll to the newest message whenever the list changes
  // (including every streamed token).
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages]);

  function startNewChat() {
    setConversationId(null);
    setMessages([]);
    setChatError(null);
  }

  async function send(suggested?: string) {
    const question = (suggested ?? input).trim();
    if (!question || streaming || !doc) return;

    setInput("");
    setChatError(null);
    setStreaming(true);

    const userMsg: ChatMessage = {
      key: newKey(),
      role: "user",
      content: question,
      citations: null,
      created_at: new Date().toISOString(),
    };
    const assistantKey = newKey();
    const assistantMsg: ChatMessage = {
      key: assistantKey,
      role: "assistant",
      content: "",
      citations: null,
      created_at: new Date().toISOString(),
      streaming: true,
    };
    setMessages((prev) => [...prev, userMsg, assistantMsg]);

    // Helper: update only the assistant bubble we are streaming into.
    const updateAssistant = (change: (m: ChatMessage) => ChatMessage) =>
      setMessages((prev) =>
        prev.map((m) => (m.key === assistantKey ? change(m) : m)),
      );

    const controller = new AbortController();
    abortRef.current = controller;
    let streamStarted = false;

    try {
      await askQuestion(
        { document_id: doc.id, question, conversation_id: conversationId },
        (event) => {
          streamStarted = true;
          switch (event.type) {
            case "meta":
              // New conversations get their id here; keep it for follow-ups.
              setConversationId(event.conversation_id);
              break;
            case "token":
              updateAssistant((m) => ({ ...m, content: m.content + event.text }));
              break;
            case "done":
              updateAssistant((m) => ({
                ...m,
                streaming: false,
                citations: event.citations,
                stats: {
                  latency_ms: event.latency_ms,
                  tokens_in: event.tokens_in,
                  tokens_out: event.tokens_out,
                },
              }));
              break;
            case "error":
              updateAssistant((m) => ({
                ...m,
                streaming: false,
                error: event.message,
              }));
              break;
          }
        },
        controller.signal,
      );
    } catch (err) {
      if (controller.signal.aborted) return; // page was left; nothing to show
      if (!streamStarted) {
        // Failed before any answer (e.g. 429 rate limit, 409 not ready):
        // remove both bubbles, give the question back, show the error.
        setMessages((prev) =>
          prev.filter((m) => m.key !== userMsg.key && m.key !== assistantKey),
        );
        setInput(question);
        setChatError(errorMessage(err));
      } else {
        updateAssistant((m) => ({ ...m, error: errorMessage(err) }));
      }
    } finally {
      updateAssistant((m) => ({ ...m, streaming: false }));
      setStreaming(false);
      abortRef.current = null;
    }
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    send();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends; Shift+Enter inserts a newline. isComposing avoids sending
    // while an IME (e.g. Japanese input) is still composing a word.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  // ---------- Render ----------

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <TypingDots />
      </div>
    );
  }
  if (loadError || !doc) {
    return <Notice>{loadError ?? "Document not found."}</Notice>;
  }
  if (doc.status !== "ready") {
    return (
      <Notice>
        {doc.status === "processing"
          ? `"${doc.filename}" is still being indexed. Come back in a few minutes.`
          : `DocuMind couldn't read "${doc.filename}". Scanned PDFs have no text layer. Delete it and try a PDF with selectable text.`}
      </Notice>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="z-10 border-b border-rule/70 bg-paper/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-6 py-3">
          <MenuButton />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[0.95rem] font-bold" title={doc.filename}>
              {doc.filename}
            </h1>
            <p className="text-xs text-muted">
              {doc.page_count} page{doc.page_count === 1 ? "" : "s"}{messages.length > 0
                ? `, ${Math.ceil(messages.length / 2)} question${Math.ceil(messages.length / 2) === 1 ? "" : "s"} in this chat`
                : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={startNewChat}
            disabled={streaming || messages.length === 0}
            className="group flex shrink-0 items-center gap-1.5 rounded-lg border border-rule px-3 py-1.5 text-sm font-bold transition-all hover:border-ink active:scale-[0.97] disabled:opacity-40"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="size-4 transition-transform duration-300 group-hover:rotate-90" aria-hidden="true">
              <path strokeLinecap="round" d="M12 5v14M5 12h14" />
            </svg>
            New chat
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-6 py-10">
          {messages.length === 0 && <EmptyState doc={doc} onAsk={send} />}
          <div className="space-y-9">
            {messages.map((m) =>
              m.role === "user" ? (
                <Question key={m.key} text={m.content} />
              ) : (
                <Answer key={m.key} message={m} />
              ),
            )}
          </div>
          <div ref={bottomRef} className="h-4" />
        </div>
      </div>

      <div className="px-4 pb-4 sm:px-6 sm:pb-6">
        <form
          onSubmit={handleSubmit}
          className="mx-auto max-w-3xl rounded-2xl border border-rule bg-sheet p-2 shadow-[0_8px_30px_-12px_rgba(11,15,20,0.25)] transition-colors focus-within:border-muted/70"
        >
          {chatError && (
            <p role="alert" className="anim-rise mx-2 mt-1 mb-2 border-l-2 border-danger pl-3 text-sm text-danger">
              {chatError}
            </p>
          )}
          <div className="flex items-end gap-2">
            <label className="sr-only" htmlFor="question">
              Your question
            </label>
            <textarea
              id="question"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={streaming}
              rows={1}
              placeholder={streaming ? "Writing the answer…" : `Ask about ${doc.filename}`}
              className="field-sizing-content max-h-40 min-h-11 flex-1 resize-none bg-transparent px-3 py-2.5 text-[0.95rem] outline-none placeholder:text-muted focus-visible:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={streaming || !input.trim()}
              aria-label="Ask"
              className="cta relative overflow-hidden bg-highlight text-on-highlight transition-all duration-200 hover:-translate-y-0.5 hover:bg-cta-hover hover:shadow-[0_10px_24px_-10px_var(--highlight)] active:translate-y-0 active:scale-[0.98] grid size-11 shrink-0 place-items-center rounded-xl disabled:translate-y-0 disabled:cursor-not-allowed disabled:bg-rule disabled:text-muted disabled:shadow-none"
            >
              {streaming ? (
                <span className="size-4 animate-spin rounded-full border-2 border-on-highlight/30 border-t-on-highlight" />
              ) : (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} className="size-5" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 19V5m0 0-6 6m6-6 6 6" />
                </svg>
              )}
            </button>
          </div>
        </form>
        <p className="mx-auto mt-2 max-w-3xl px-2 text-center text-xs text-muted">
          Answers come only from this PDF. Enter to ask, Shift+Enter for a new line.
        </p>
      </div>
    </div>
  );
}

const SUGGESTIONS = [
  "Summarise this document in five points",
  "What are the most important numbers or dates?",
  "What should I read first, and on which pages?",
];

function EmptyState({ doc, onAsk }: { doc: DocumentInfo; onAsk: (q: string) => void }) {
  return (
    <div className="anim-rise">
      <span className="grid size-11 place-items-center rounded-xl bg-highlight text-on-highlight shadow-[0_8px_20px_-8px_var(--highlight)]">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="size-6" aria-hidden="true">
          <path strokeLinejoin="round" d="M6 3h8l4 4v14H6z" />
          <path strokeLinecap="round" d="M9 12h6M9 16h4" />
        </svg>
      </span>
      <h2 className="mt-5 text-[1.7rem] leading-tight font-bold tracking-tight">
        What do you want to know?
      </h2>
      <p className="mt-2 max-w-prose text-[0.98rem] text-muted">
        Answers come only from {doc.filename}. Each fact is marked with its page,
        like <span className="cite-mark">p. 12</span>, and if the document
        doesn&apos;t cover something, DocuMind says so.
      </p>
      <div className="mt-7 grid gap-2 sm:grid-cols-3">
        {SUGGESTIONS.map((q, i) => (
          <button
            key={q}
            type="button"
            onClick={() => onAsk(q)}
            className="anim-rise rounded-xl border border-rule bg-sheet/70 px-4 py-3 text-left text-sm font-semibold transition-all hover:-translate-y-0.5 hover:border-highlight hover:bg-sheet hover:shadow-[0_10px_24px_-14px_var(--highlight)] active:translate-y-0"
            style={{ animationDelay: `${120 + i * 70}ms` }}
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  );
}

function Question({ text }: { text: string }) {
  return (
    <div className="anim-slide-right flex justify-end">
      <p className="max-w-[85%] rounded-2xl rounded-br-md bg-accent px-4 py-2.5 text-[0.95rem] font-semibold whitespace-pre-wrap text-paper">
        {text}
      </p>
    </div>
  );
}

function TypingDots() {
  return (
    <span className="typing-dots inline-flex items-center gap-1 text-muted" role="status" aria-label="Reading the document">
      <span />
      <span />
      <span />
    </span>
  );
}

function Answer({ message }: { message: ChatMessage }) {
  const { content, streaming, error, citations, stats } = message;
  const [copied, setCopied] = useState(false);

  function copy() {
    navigator.clipboard.writeText(content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <article className="anim-rise group flex gap-4">
      {/* The logo marks DocuMind's answers; its ribbon bobs while writing */}
      <LogoMark className="mt-0.5 size-8 shrink-0" thinking={streaming} />
      <div className="min-w-0 flex-1">
        <div className="font-serif text-[1.06rem] leading-[1.75]">
          {content ? (
            <AnswerText text={content} />
          ) : streaming ? (
            <span className="flex items-center gap-3 font-sans text-sm text-muted">
              <TypingDots /> Reading the document
            </span>
          ) : null}
          {/* Blinking caret while tokens are still arriving */}
          {streaming && content && (
            <span aria-hidden="true" className="ml-0.5 inline-block h-[1.1em] w-0.5 animate-pulse bg-highlight align-text-bottom" />
          )}
        </div>

        {error && (
          <p className="anim-rise mt-3 border-l-2 border-danger pl-3 text-sm text-danger">{error}</p>
        )}

        {citations && citations.length > 0 && <CitationList citations={citations} />}

        {!streaming && content && (
          <div className="mt-3 flex items-center gap-3 text-xs text-muted">
            {stats && (
              <span>
                Answered in {(stats.latency_ms / 1000).toFixed(1)} s
                {stats.tokens_in != null && `, read ${stats.tokens_in.toLocaleString()} tokens`}
              </span>
            )}
            <button
              type="button"
              onClick={copy}
              className="rounded-md px-1.5 py-0.5 font-semibold transition-all hover:bg-rule/60 hover:text-ink sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
            >
              {copied ? "Copied" : "Copy answer"}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

// The model writes markers like "[page 4]", "[pages 4, 5]" or "[page 2, page 8]".
// Each one becomes a highlighter mark: the visual signature of the app.
const PAGE_MARKER = /\[pages?\s+\d+(?:\s*(?:,|–|-|and)\s*(?:pages?\s+)?\d+)*\]/gi;

// The model answers in light Markdown: paragraphs, "* " or "- " bullet lines,
// "1. " numbered lines and **bold**. We render just those pieces (no library),
// and turn page markers inside them into highlighter marks.
const LIST_ITEM = /^\s*(?:[*-]|\d+\.)\s+/;

function AnswerText({ text }: { text: string }) {
  // Group lines into blocks: consecutive list lines become one list,
  // other lines become paragraphs, blank lines separate paragraphs.
  const blocks: { kind: "p" | "ul"; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const kind = LIST_ITEM.test(line) ? "ul" : "p";
    const last = blocks[blocks.length - 1];
    if (!line.trim()) {
      blocks.push({ kind: "p", lines: [] }); // paragraph break
    } else if (last && last.kind === kind && last.lines.length > 0) {
      last.lines.push(kind === "ul" ? line.replace(LIST_ITEM, "") : line);
    } else {
      blocks.push({ kind, lines: [kind === "ul" ? line.replace(LIST_ITEM, "") : line] });
    }
  }

  return (
    <div className="space-y-4">
      {blocks
        .filter((b) => b.lines.length > 0)
        .map((block, i) =>
          block.kind === "ul" ? (
            <ul key={i} className="list-disc space-y-2 pl-5 marker:text-muted">
              {block.lines.map((line, j) => (
                <li key={j}>
                  <Inline text={line} />
                </li>
              ))}
            </ul>
          ) : (
            <p key={i}>
              {block.lines.map((line, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  <Inline text={line} />
                </Fragment>
              ))}
            </p>
          ),
        )}
    </div>
  );
}

// One line of text: **bold** spans, and page markers as highlighter marks.
function Inline({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  text.split(/(\*\*[^*]+\*\*)/g).forEach((piece, i) => {
    if (piece.startsWith("**") && piece.endsWith("**") && piece.length > 4) {
      parts.push(
        <strong key={i} className="font-semibold">
          <Cited text={piece.slice(2, -2)} />
        </strong>,
      );
    } else if (piece) {
      parts.push(<Cited key={i} text={piece} />);
    }
  });
  return <>{parts}</>;
}

function Cited({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(PAGE_MARKER)) {
    const index = match.index ?? 0;
    const pages = (match[0].match(/\d+/g) ?? []).join(", ");
    parts.push(text.slice(lastIndex, index));
    parts.push(
      <span key={index} className="cite-mark cite-pop" title={`From page ${pages}`}>
        p. {pages}
      </span>,
    );
    lastIndex = index + match[0].length;
  }
  parts.push(text.slice(lastIndex));
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>{part}</Fragment>
      ))}
    </>
  );
}

function CitationList({ citations }: { citations: Citation[] }) {
  // Which source is open (by chunk_id); null = all closed.
  const [openId, setOpenId] = useState<number | null>(null);
  const [shown, setShown] = useState<Citation | null>(null);

  function toggle(c: Citation) {
    const closing = openId === c.chunk_id;
    setOpenId(closing ? null : c.chunk_id);
    if (!closing) setShown(c); // keep the last excerpt visible while it animates closed
  }

  return (
    <div className="anim-fade mt-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-muted">Sources</span>
        {citations.map((c, i) => {
          const active = c.chunk_id === openId;
          return (
            <button
              key={c.chunk_id}
              type="button"
              aria-expanded={active}
              onClick={() => toggle(c)}
              style={{ animationDelay: `${i * 70}ms` }}
              className={`anim-rise flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition-all active:scale-95 ${
                active ? "border-ink bg-ink text-paper" : "border-rule bg-sheet/70 hover:border-ink/60"
              }`}
            >
              <span className={`size-1.5 rounded-full ${active ? "bg-highlight" : "bg-muted"}`} />
              Page {c.page}
            </button>
          );
        })}
      </div>
      <div className="expand" data-open={openId !== null}>
        <div>
          {shown && (
            <blockquote className="mt-3 rounded-xl border border-rule bg-sheet px-5 py-4">
              <p className="text-xs font-bold text-muted">Page {shown.page}, the passage the answer used</p>
              <p className="mt-2 font-serif text-[0.97rem] leading-[1.75] whitespace-pre-wrap">
                <span className="excerpt-mark">{shown.preview}</span>…
              </p>
            </blockquote>
          )}
        </div>
      </div>
    </div>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="anim-rise mx-auto flex max-w-md flex-1 flex-col justify-center gap-5 px-6 py-16">
      <MenuButton />
      <p className="text-[1.1rem] leading-relaxed">{children}</p>
      <Link
        href="/"
        className="self-start rounded-lg bg-accent px-4 py-2 text-sm font-bold text-paper transition-all hover:bg-accent-hover active:scale-[0.97]"
      >
        Back to your library
      </Link>
    </div>
  );
}
