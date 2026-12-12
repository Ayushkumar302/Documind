"use client";

// The signed-in app frame: a black sidebar (documents, upload, account) next to
// the page content. It lives in app/(app)/layout.tsx, so it stays mounted while
// you move between the library and chats: no reload, no flicker.

import {
  createContext,
  use,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { browser } from "react-dom";
import Link from "next/link";
import { LogoMark } from "@/components/logo";
import { redirect, usePathname, useRouter } from "next/navigation";
import {
  MAX_UPLOAD_BYTES,
  errorMessage,
  getEmail,
  getToken,
  listDocuments,
  signOut,
  uploadDocument,
  type DocumentInfo,
} from "@/lib/api";
import type { ChangeEvent } from "react";

const POLL_INTERVAL_MS = 3000;

// ---------- Shared state: the user's documents ----------

interface DocumentsState {
  docs: DocumentInfo[] | null; // null = still loading
  error: string | null;
  justReady: number[]; // ids that just finished indexing (they flash once)
  refresh: () => Promise<void>;
  removeLocal: (id: number) => void;
}

const DocumentsContext = createContext<DocumentsState | null>(null);

export function useDocuments() {
  const value = useContext(DocumentsContext);
  if (!value) throw new Error("useDocuments must be used inside <AppShell>");
  return value;
}

// Pages use this to open the sidebar drawer on small screens.
const DrawerContext = createContext<() => void>(() => {});

export function MenuButton() {
  const open = useContext(DrawerContext);
  return (
    <button
      type="button"
      onClick={open}
      aria-label="Open the document list"
      className="-ml-1.5 rounded-md p-1.5 text-muted transition-colors hover:bg-rule/50 hover:text-ink active:scale-95 lg:hidden"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="size-5" aria-hidden="true">
        <path strokeLinecap="round" d="M4 7h16M4 12h16M4 17h10" />
      </svg>
    </button>
  );
}

// ---------- The shell ----------

export function AppShell({ children }: { children: ReactNode }) {
  // Render only in the browser: the token lives in localStorage.
  use(browser("Reads the auth token from localStorage."));
  const router = useRouter();
  const pathname = usePathname();

  const [docs, setDocs] = useState<DocumentInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [justReady, setJustReady] = useState<number[]>([]);
  const lastList = useRef<DocumentInfo[] | null>(null); // previous fetch, to spot changes

  const refresh = useCallback(() => {
    return listDocuments()
      .then((list) => {
        // Which documents went from "processing" to "ready" since the last fetch?
        const wasProcessing = new Set(
          (lastList.current ?? []).filter((d) => d.status === "processing").map((d) => d.id),
        );
        const nowReady = list
          .filter((d) => d.status === "ready" && wasProcessing.has(d.id))
          .map((d) => d.id);
        if (nowReady.length) {
          setJustReady((ids) => [...ids, ...nowReady]);
          // Forget them once the flash animation has played.
          setTimeout(() => setJustReady((ids) => ids.filter((id) => !nowReady.includes(id))), 2500);
        }
        lastList.current = list;
        setDocs(list);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const removeLocal = useCallback((id: number) => {
    setDocs((prev) => prev?.filter((d) => d.id !== id) ?? null);
  }, []);

  // First load.
  useEffect(() => {
    refresh();
  }, [refresh]);

  // While any document is still indexing, re-check every few seconds.
  // When none are left, the effect cleans up and polling stops by itself.
  const anyProcessing = docs?.some((d) => d.status === "processing") ?? false;
  useEffect(() => {
    if (!anyProcessing) return;
    const timer = setInterval(refresh, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [anyProcessing, refresh]);

  const state = useMemo(
    () => ({ docs, error, justReady, refresh, removeLocal }),
    [docs, error, justReady, refresh, removeLocal],
  );

  if (!getToken()) redirect("/login");

  // Upload straight from the sidebar, on any page. The new document appears in
  // the list as "Indexing" and polling takes over from there.
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  async function handleSidebarUpload(file: File) {
    setUploadError(null);
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!isPdf) return setUploadError("That file isn't a PDF.");
    if (file.size > MAX_UPLOAD_BYTES) return setUploadError("That PDF is over 20 MB.");
    setUploading(true);
    try {
      await uploadDocument(file);
      await refresh();
      setDrawerOpen(false);
      router.push("/"); // the library shows its indexing progress
    } catch (err) {
      setUploadError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  async function handleLogout() {
    await signOut();
    router.replace("/login");
  }

  return (
    <DocumentsContext.Provider value={state}>
      <DrawerContext.Provider value={() => setDrawerOpen(true)}>
        <div className="flex h-dvh overflow-hidden">
          {/* Dimmed backdrop behind the drawer on small screens */}
          <div
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
            className={`fixed inset-0 z-30 bg-black/40 backdrop-blur-[2px] transition-opacity duration-300 lg:hidden ${
              drawerOpen ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
          />

          <Sidebar
            docs={docs}
            justReady={justReady}
            pathname={pathname}
            open={drawerOpen}
            onNavigate={() => setDrawerOpen(false)}
            onLogout={handleLogout}
            onUpload={handleSidebarUpload}
            uploading={uploading}
            uploadError={uploadError}
          />

          {/* key={pathname}: each page fades in when you navigate */}
          <main key={pathname} className="anim-fade flex min-w-0 flex-1 flex-col">
            {children}
          </main>
        </div>
      </DrawerContext.Provider>
    </DocumentsContext.Provider>
  );
}

// ---------- Sidebar ----------

function Sidebar({
  docs,
  justReady,
  pathname,
  open,
  onNavigate,
  onLogout,
  onUpload,
  uploading,
  uploadError,
}: {
  docs: DocumentInfo[] | null;
  justReady: number[];
  pathname: string;
  open: boolean;
  onNavigate: () => void;
  onLogout: () => void;
  onUpload: (file: File) => void;
  uploading: boolean;
  uploadError: string | null;
}) {
  const [filter, setFilter] = useState("");
  const email = getEmail() ?? "";
  const activeId = pathname.match(/^\/chat\/(\d+)/)?.[1];

  const shown = (docs ?? []).filter((d) =>
    d.filename.toLowerCase().includes(filter.trim().toLowerCase()),
  );

  return (
    <aside
      className={`fixed inset-y-0 left-0 z-40 flex w-72 shrink-0 flex-col bg-side text-side-ink transition-transform duration-300 ease-[cubic-bezier(0.2,0.7,0.2,1)] lg:static lg:translate-x-0 ${
        open ? "translate-x-0" : "-translate-x-full"
      }`}
      aria-label="Documents"
    >
      <div className="flex items-center justify-between px-5 pt-5 pb-4">
        <Link href="/" onClick={onNavigate} className="flex items-center gap-2.5">
          <LogoMark className="size-8 transition-transform duration-300 group-hover:-rotate-6" animated />
          <span className="text-[1.05rem] font-bold tracking-tight">DocuMind</span>
        </Link>
      </div>

      <div className="space-y-3 px-4">
        {/* A label wrapping a hidden file input: clicking it opens the file picker.
            The input stays keyboard-focusable; focus-within shows the focus ring. */}
        <label
          className={`group cta relative flex cursor-pointer items-center justify-center gap-2 overflow-hidden rounded-lg bg-highlight px-3 py-2.5 text-sm font-bold text-on-highlight transition-all duration-200 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus hover:-translate-y-0.5 hover:bg-cta-hover hover:shadow-[0_10px_24px_-10px_var(--highlight)] active:translate-y-0 active:scale-[0.98] ${
            uploading ? "pointer-events-none opacity-70" : ""
          }`}
        >
          <input
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            disabled={uploading}
            onChange={(e: ChangeEvent<HTMLInputElement>) => {
              const file = e.target.files?.[0];
              e.target.value = ""; // allow choosing the same file again
              if (file) onUpload(file);
            }}
          />
          {uploading ? (
            <span className="size-4 animate-spin rounded-full border-2 border-on-highlight/30 border-t-on-highlight" />
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} className="size-4 transition-transform duration-300 group-hover:rotate-90" aria-hidden="true">
              <path strokeLinecap="round" d="M12 5v14M5 12h14" />
            </svg>
          )}
          {uploading ? "Uploading…" : "Upload a PDF"}
        </label>
        {uploadError && (
          <p role="alert" className="anim-rise text-xs font-semibold text-danger">
            {uploadError}
          </p>
        )}

        <label className="relative block">
          <span className="sr-only">Filter documents</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-side-muted" aria-hidden="true">
            <circle cx="11" cy="11" r="6.5" />
            <path strokeLinecap="round" d="m16 16 4 4" />
          </svg>
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter documents"
            className="w-full rounded-lg border border-side-rule bg-side-raised py-2 pr-3 pl-9 text-sm text-side-ink outline-none transition-all placeholder:text-side-muted focus:border-highlight focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--highlight)_25%,transparent)]"
          />
        </label>
      </div>

      <nav className="mt-5 min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <p className="px-2 pb-2 text-xs font-semibold text-side-muted">
          Your documents{docs ? ` (${docs.length})` : ""}
        </p>

        {docs === null && <SidebarSkeleton />}

        {docs && shown.length === 0 && (
          <p className="px-2 py-3 text-sm text-side-muted">
            {docs.length === 0 ? "Uploaded PDFs show up here." : "No matches."}
          </p>
        )}

        <ul className="space-y-0.5">
          {shown.map((doc, i) => {
            const active = String(doc.id) === activeId;
            const ready = doc.status === "ready";
            const row = (
              <>
                {/* Orange bar that grows in on the active document */}
                <span
                  aria-hidden="true"
                  className={`absolute top-2 bottom-2 left-0 w-[3px] origin-center rounded-full bg-highlight transition-transform duration-300 ${
                    active ? "scale-y-100" : "scale-y-0"
                  }`}
                />
                <FileIcon status={doc.status} active={active} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{doc.filename}</span>
                  <span className="block truncate text-xs text-side-muted">
                    {doc.status === "processing"
                      ? "Indexing…"
                      : doc.status === "failed"
                        ? "Couldn't read this PDF"
                        : `${doc.page_count ?? "?"} page${doc.page_count === 1 ? "" : "s"}`}
                  </span>
                </span>
              </>
            );
            const base = `group/row relative flex items-center gap-3 rounded-lg py-2 pr-2 pl-3 transition-all duration-200 ${
              active ? "bg-side-raised" : "hover:translate-x-0.5 hover:bg-side-raised/60"
            } ${justReady.includes(doc.id) ? "flash-ready" : ""}`;
            return (
              <li key={doc.id} className="anim-rise" style={{ animationDelay: `${Math.min(i, 12) * 35}ms` }}>
                {ready ? (
                  <Link
                    href={`/chat/${doc.id}`}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={base}
                  >
                    {row}
                  </Link>
                ) : (
                  <div className={`${base} cursor-default opacity-70`}>{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="flex items-center gap-3 border-t border-side-rule px-4 py-4">
        <span
          aria-hidden="true"
          className="grid size-8 shrink-0 place-items-center rounded-full bg-side-raised text-sm font-bold text-highlight"
        >
          {email.charAt(0).toUpperCase() || "?"}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm text-side-muted" title={email}>
          {email}
        </span>
        <button
          type="button"
          onClick={onLogout}
          className="rounded-md px-2 py-1 text-xs font-semibold text-side-muted transition-colors hover:bg-side-raised hover:text-side-ink"
        >
          Log out
        </button>
      </div>
    </aside>
  );
}

function SidebarSkeleton() {
  return (
    <ul className="space-y-2 px-2" aria-label="Loading documents">
      {[0, 1, 2].map((i) => (
        <li key={i} className="flex animate-pulse items-center gap-3 py-1.5">
          <span className="size-7 rounded-md bg-side-raised" />
          <span className="h-3 flex-1 rounded bg-side-raised" />
        </li>
      ))}
    </ul>
  );
}

function FileIcon({ status, active }: { status: DocumentInfo["status"]; active: boolean }) {
  const color =
    status === "failed"
      ? "text-danger"
      : status === "processing" || active
        ? "text-highlight"
        : "text-side-muted group-hover/row:text-side-ink";
  return (
    <span className={`relative grid size-7 shrink-0 place-items-center ${color}`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className="size-5" aria-hidden="true">
        <path strokeLinejoin="round" d="M6 3h8l4 4v14H6z" />
        <path strokeLinejoin="round" d="M14 3v4h4" />
      </svg>
      {status === "processing" && (
        <span className="absolute -top-0.5 -right-0.5 size-2 animate-ping rounded-full bg-highlight" />
      )}
    </span>
  );
}
