"use client";

import { Suspense, use, useState, type ChangeEvent, type DragEvent } from "react";
import { browser } from "react-dom";
import Link from "next/link";
import { MenuButton, useDocuments } from "@/components/app-shell";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  MAX_UPLOAD_BYTES,
  deleteDocument,
  errorMessage,
  uploadDocument,
  type DocumentInfo,
  type DocumentStatus,
} from "@/lib/api";

// The library: upload a PDF and see every document with its status.
// The document list itself (and polling while indexing) lives in <AppShell>,
// so the sidebar and this page always show the same data.
export default function LibraryView() {
  // Rendered only in the browser, like the shell around it (it needs the
  // signed-in user's data). The fallback is what the server prerenders.
  return (
    <Suspense fallback={null}>
      <Library />
    </Suspense>
  );
}

function Library() {
  use(browser("Shows the signed-in user's documents."));
  const { docs, error, justReady, refresh, removeLocal } = useDocuments();
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // The document waiting for the user to confirm deletion in the modal.
  const [pendingDelete, setPendingDelete] = useState<DocumentInfo | null>(null);

  async function confirmDelete() {
    const doc = pendingDelete;
    if (!doc) return;
    setDeletingId(doc.id);
    setActionError(null);
    try {
      await deleteDocument(doc.id);
      removeLocal(doc.id);
      setPendingDelete(null);
    } catch (err) {
      setActionError(errorMessage(err));
      setPendingDelete(null);
    } finally {
      setDeletingId(null);
    }
  }

  const ready = docs?.filter((d) => d.status === "ready").length ?? 0;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <header className="sticky top-0 z-10 border-b border-rule/70 bg-paper/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center gap-3 px-6 py-3.5">
          <MenuButton />
          <h1 className="text-[0.95rem] font-bold">Library</h1>
          {docs && (
            <span className="flex items-center gap-2 text-sm text-muted">
              <span key={docs.length} className="cite-pop rounded-full bg-highlight px-2 py-0.5 text-xs font-bold text-on-highlight">
                {docs.length}
              </span>
              document{docs.length === 1 ? "" : "s"}, {ready} ready
            </span>
          )}
        </div>
      </header>

      <div className="relative mx-auto max-w-4xl px-6 pt-10 pb-16">
        <div
          aria-hidden="true"
          className="glow-orb pointer-events-none absolute -top-24 right-0 -z-0 size-[26rem] rounded-full bg-highlight opacity-[0.13] blur-3xl dark:opacity-[0.09]"
        />
        <section className="anim-rise relative max-w-2xl">
          <h2 className="text-[2rem] leading-tight font-bold tracking-tight sm:text-[2.4rem]">
            {["Ask", "a", "long", "PDF"].map((word, i) => (
              <span key={i} className="anim-rise inline-block" style={{ animationDelay: `${i * 70}ms` }}>
                {word}&nbsp;
              </span>
            ))}
            <span className="anim-rise inline-block" style={{ animationDelay: "280ms" }}>
              <span className="hl-sweep">anything.</span>
            </span>
          </h2>
          <p className="mt-3 text-[1.02rem] text-muted">
            Upload a document, then chat with it. Every answer is marked with the
            page it came from, so you can check it in seconds.
          </p>
        </section>

        <UploadArea onUploaded={refresh} />

        <section className="mt-12" aria-label="Uploaded documents">
          <h3 className="text-sm font-bold">Recent documents</h3>

          {(error || actionError) && <ErrorLine message={(actionError ?? error)!} />}

          {docs === null && !error && <ListSkeleton />}

          {docs?.length === 0 && (
            <p className="anim-fade mt-4 text-[0.95rem] text-muted">
              Nothing here yet. Your first PDF will appear in this list.
            </p>
          )}

          {docs && docs.length > 0 && (
            <ul className="mt-3 divide-y divide-rule/80 overflow-hidden rounded-xl border border-rule/80 bg-sheet/70">
              {docs.map((doc, i) => (
                <DocumentRow
                  key={doc.id}
                  doc={doc}
                  index={i}
                  flash={justReady.includes(doc.id)}
                  deleting={deletingId === doc.id}
                  onDelete={() => setPendingDelete(doc)}
                />
              ))}
            </ul>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this document?"
        confirmLabel="Delete"
        busyLabel="Deleting…"
        busy={deletingId !== null}
        danger
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      >
        <p>
          <span className="font-semibold text-ink">{pendingDelete?.filename}</span> and all
          its chats will be removed. This can&apos;t be undone.
        </p>
      </ConfirmDialog>
    </div>
  );
}

function DocumentRow({
  doc,
  index,
  flash,
  deleting,
  onDelete,
}: {
  doc: DocumentInfo;
  index: number;
  flash: boolean;
  deleting: boolean;
  onDelete: () => void;
}) {
  const ready = doc.status === "ready";
  const added = new Date(doc.created_at).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return (
    <li
      className={`anim-rise group relative flex flex-col gap-3 px-5 py-4 transition-all duration-200 hover:bg-sheet sm:flex-row sm:items-center sm:gap-6 ${
        deleting ? "scale-[0.98] opacity-40" : ""
      } ${flash ? "flash-ready" : ""}`}
      style={{ animationDelay: `${Math.min(index, 10) * 45}ms` }}
    >
      <span
        aria-hidden="true"
        className="absolute top-3 bottom-3 left-0 w-[3px] origin-center scale-y-0 rounded-full bg-highlight transition-transform duration-300 group-hover:scale-y-100"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[1rem] font-bold" title={doc.filename}>
          {doc.filename}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
          <StatusBadge status={doc.status} />
          {doc.page_count != null && (
            <span>
              {doc.page_count} page{doc.page_count === 1 ? "" : "s"}
            </span>
          )}
          <span>Added {added}</span>
        </p>
        {doc.status === "processing" && (
          <div className="progress-sweep mt-3 h-1 max-w-xs rounded-full bg-rule" aria-hidden="true" />
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {ready && (
          <Link
            href={`/chat/${doc.id}`}
            className="group/btn cta relative overflow-hidden bg-highlight text-on-highlight transition-all duration-200 hover:-translate-y-0.5 hover:bg-cta-hover hover:shadow-[0_10px_24px_-10px_var(--highlight)] active:translate-y-0 active:scale-[0.98] flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-bold"
          >
            Open chat
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} className="size-4 transition-transform duration-200 group-hover/btn:translate-x-0.5" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h13m-5-5 5 5-5 5" />
            </svg>
          </Link>
        )}
        <button
          type="button"
          onClick={onDelete}
          disabled={deleting}
          aria-label={`Delete ${doc.filename}`}
          className="rounded-lg p-2 text-muted transition-all hover:bg-danger/10 hover:text-danger active:scale-95 disabled:opacity-50 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="size-[18px]" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 7h14M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
          </svg>
        </button>
      </div>
    </li>
  );
}

const STATUS_TEXT: Record<DocumentStatus, string> = {
  processing: "Indexing",
  ready: "Ready",
  failed: "Couldn't read this PDF",
};

const STATUS_COLOR: Record<DocumentStatus, string> = {
  processing: "text-wait",
  ready: "text-ok",
  failed: "text-danger",
};

function StatusBadge({ status }: { status: DocumentStatus }) {
  return (
    <span className={`inline-flex items-center gap-1.5 font-semibold ${STATUS_COLOR[status]}`}>
      <span className="relative flex size-2">
        {status === "processing" && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-60" />
        )}
        <span className="relative inline-flex size-2 rounded-full bg-current" />
      </span>
      {STATUS_TEXT[status]}
    </span>
  );
}

function UploadArea({ onUploaded }: { onUploaded: () => Promise<void> }) {
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    setNotice(null);

    // Check on the client first so the user gets instant feedback
    // (the backend checks again, since client checks can be bypassed).
    const isPdf =
      file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!isPdf) {
      setError("That file isn't a PDF. Choose a .pdf file.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError(`That PDF is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 20 MB.`);
      return;
    }

    setUploading(true);
    try {
      await uploadDocument(file);
      setNotice(`"${file.name}" is uploaded and indexing now. You can chat once it says Ready.`);
      await onUploaded(); // reload the list; the new "processing" doc starts polling
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow picking the same file again later
    if (file) upload(file);
  }

  function handleDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault(); // otherwise the browser opens the PDF itself
    setDragging(false);
    if (uploading) return;
    const file = e.dataTransfer.files?.[0];
    if (file) upload(file);
  }

  return (
    <section className="anim-rise mt-8" style={{ animationDelay: "80ms" }}>
      <label
        onDragOver={(e) => {
          e.preventDefault(); // required to allow dropping
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`group flex cursor-pointer flex-col items-start gap-5 rounded-2xl border-2 border-dashed px-6 py-7 transition-all duration-300 focus-within:border-focus sm:flex-row sm:items-center ${
          dragging
            ? "drop-pulse scale-[1.01] border-highlight bg-highlight/10"
            : "border-rule bg-sheet/60 hover:border-highlight hover:bg-sheet"
        } ${uploading ? "pointer-events-none" : ""} relative`}
      >
        <input
          type="file"
          accept="application/pdf,.pdf"
          className="sr-only"
          disabled={uploading}
          onChange={handleFileChange}
        />
        <span
          className={`grid size-12 shrink-0 place-items-center rounded-xl bg-highlight text-on-highlight shadow-[0_8px_20px_-8px_var(--highlight)] transition-transform duration-300 ${
            dragging ? "-translate-y-1 rotate-[-4deg]" : "group-hover:-translate-y-0.5"
          }`}
        >
          {uploading ? (
            <span className="size-5 animate-spin rounded-full border-2 border-on-highlight/30 border-t-on-highlight" />
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="bob-on-hover size-6" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 15V4m0 0-4 4m4-4 4 4M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
            </svg>
          )}
        </span>
        <span className="flex-1">
          <span className="block text-[1.05rem] font-bold">
            {uploading ? "Uploading…" : dragging ? "Drop to upload" : "Drop a PDF here, or choose one"}
          </span>
          <span className="mt-0.5 block text-sm text-muted">
            Up to 20 MB. Large PDFs take a few minutes to index.
          </span>
        </span>
        <span className="rounded-lg border border-ink/80 px-4 py-2 text-sm font-bold transition-all duration-200 group-hover:border-highlight group-hover:bg-highlight group-hover:text-on-highlight">
          Choose a PDF
        </span>
      </label>

      {error && <ErrorLine message={error} />}
      {notice && (
        <p className="anim-rise mt-3 flex items-center gap-2 text-sm font-semibold text-ok" role="status">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} className="anim-draw size-4" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="m5 12 4.5 4.5L19 7" />
          </svg>
          {notice}
        </p>
      )}
    </section>
  );
}

function ListSkeleton() {
  return (
    <ul className="mt-3 divide-y divide-rule/80 rounded-xl border border-rule/80" aria-label="Loading documents">
      {[0, 1, 2].map((i) => (
        <li key={i} className="flex animate-pulse items-center gap-4 px-5 py-5">
          <span className="h-3.5 w-1/3 rounded bg-rule" />
          <span className="h-3 w-16 rounded bg-rule/70" />
        </li>
      ))}
    </ul>
  );
}

function ErrorLine({ message }: { message: string }) {
  return (
    <p role="alert" className="anim-rise mt-3 border-l-2 border-danger pl-3 text-sm text-danger">
      {message}
    </p>
  );
}
