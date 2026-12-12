"use client";

// A confirmation modal in DocuMind's own style, replacing window.confirm().
// Built on the native <dialog> element: showModal() makes the rest of the page
// inert, keeps keyboard focus inside the dialog, and Esc closes it for free.

import { useEffect, useRef, type ReactNode } from "react";

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  busyLabel,
  busy = false,
  danger = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  busyLabel?: string;
  busy?: boolean;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  // Open/close the native dialog when the `open` prop changes.
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      // Esc, or the dialog closing for any other reason, counts as "cancel".
      onClose={() => open && !busy && onCancel()}
      onCancel={(e) => {
        if (busy) e.preventDefault(); // don't close mid-delete
      }}
      // A click on the dark backdrop lands on the <dialog> element itself.
      onClick={(e) => {
        if (e.target === ref.current && !busy) onCancel();
      }}
      aria-labelledby="confirm-title"
      className="dialog-pop m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-rule bg-sheet p-0 text-ink shadow-[0_30px_80px_-20px_rgba(0,0,0,0.6)] backdrop:bg-black/55 backdrop:backdrop-blur-[3px]"
    >
      <div className="p-6">
        <div className="flex items-start gap-4">
          <span
            aria-hidden="true"
            className={`grid size-10 shrink-0 place-items-center rounded-xl ${
              danger ? "bg-danger/15 text-danger" : "bg-highlight/20 text-ink"
            }`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="size-5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 7h14M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
            </svg>
          </span>
          <div className="min-w-0">
            <h2 id="confirm-title" className="text-lg font-bold tracking-tight">
              {title}
            </h2>
            <div className="mt-1.5 text-[0.95rem] text-muted">{children}</div>
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            // Focus starts on the safe choice, so a stray Enter doesn't delete.
            autoFocus
            className="rounded-lg border border-rule px-4 py-2 text-sm font-bold transition-colors hover:border-ink/60 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold transition-all active:scale-[0.97] disabled:opacity-70 ${
              danger
                ? "bg-danger text-white hover:brightness-110 dark:text-black"
                : "bg-highlight text-on-highlight hover:bg-cta-hover"
            }`}
          >
            {busy && (
              <span className="size-3.5 animate-spin rounded-full border-2 border-current/30 border-t-current" />
            )}
            {busy ? (busyLabel ?? confirmLabel) : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
