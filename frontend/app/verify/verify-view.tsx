"use client";

import { Suspense, use, useEffect, useState } from "react";
import { browser } from "react-dom";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { LogoMark } from "@/components/logo";
import { errorMessage, verifyEmail } from "@/lib/api";

// Opened from the email link: /verify?token=...
// Confirms the email with the backend, which also signs the user in.
export default function VerifyView() {
  return (
    <Suspense fallback={null}>
      <Verify />
    </Suspense>
  );
}

function Verify() {
  use(browser("Saves the new session in localStorage."));
  const router = useRouter();
  const token = useSearchParams().get("token");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    verifyEmail(token)
      .then(() => {
        if (!cancelled) router.replace("/");
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [token, router]);

  const message = !token
    ? "This link is missing its code. Open the link from the email again."
    : error;

  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16">
      <div className="anim-rise w-full max-w-sm text-center">
        <LogoMark className="mx-auto size-12" animated />
        {message ? (
          <>
            <h1 className="mt-6 text-2xl font-bold tracking-tight">Couldn&apos;t confirm your email</h1>
            <p role="alert" className="mt-3 text-[0.95rem] text-muted">{message}</p>
            <Link
              href="/login"
              className="cta relative mt-6 inline-block overflow-hidden rounded-lg bg-highlight px-5 py-2.5 text-sm font-bold text-on-highlight"
            >
              Go to sign in
            </Link>
          </>
        ) : (
          <>
            <h1 className="mt-6 text-2xl font-bold tracking-tight">Confirming your email</h1>
            <p className="mt-3 flex items-center justify-center gap-3 text-[0.95rem] text-muted">
              <span className="typing-dots inline-flex items-center gap-1" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              One moment
            </p>
          </>
        )}
      </div>
    </main>
  );
}
