"use client";

import { Fragment, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LogoMark } from "@/components/logo";
import { ApiError, errorMessage, login, register, resendVerification } from "@/lib/api";

type Mode = "signin" | "register";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Email verification states: "sent" after sign-up, "unverified" when an
  // unconfirmed account tries to sign in (offer to send the link again).
  const [emailStep, setEmailStep] = useState<"none" | "sent" | "unverified">("none");
  const [resent, setResent] = useState(false);

  const isRegister = mode === "register";

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); // stop the browser's default full-page form submit
    setError(null);
    setLoading(true);
    try {
      if (isRegister) {
        const result = await register(email, password);
        if (result === "check-email") {
          setEmailStep("sent"); // nothing to sign in to until the link is clicked
          setLoading(false);
          return;
        }
      } else {
        await login(email, password); // stores the token on success
      }
      window.location.replace("/");
    } catch (err) {
      // 403 from login = right password, but the email isn't confirmed yet.
      if (err instanceof ApiError && err.status === 403) setEmailStep("unverified");
      setError(errorMessage(err));
      setLoading(false);
    }
  }

  async function handleResend() {
    try {
      await resendVerification(email);
      setResent(true);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function toggleMode() {
    setMode(isRegister ? "signin" : "register");
    setError(null);
    setEmailStep("none");
    setResent(false);
  }

  return (
    <main className="grid flex-1 lg:grid-cols-[1.1fr_1fr]">
      {/* Left: black panel showing what the product does, with a real-looking answer. */}
      <section className="relative hidden flex-col justify-between overflow-hidden border-r border-side-rule bg-side p-12 text-side-ink lg:flex">
        <PageLines />
        <p className="anim-rise relative flex items-center gap-2.5 text-[1.05rem] font-bold tracking-tight">
          <LogoMark className="size-8" animated />
          DocuMind
        </p>
        <div className="relative">
          {/* Each line of the headline rises in after the one before it */}
          <h1 className="max-w-lg text-[2.6rem] leading-[1.1] font-bold tracking-tight">
            {["Ask a long PDF anything.", "Every answer shows", "the page it came from."].map((line, i) => (
              <span key={line} className="anim-rise block" style={{ animationDelay: `${100 + i * 110}ms` }}>
                {line}
              </span>
            ))}
          </h1>
          <Specimen />
        </div>
        <p className="anim-fade relative text-sm text-side-muted" style={{ animationDelay: "700ms" }}>
          Hybrid search over your document, answers streamed with page citations.
        </p>
      </section>

      {/* Right: the form. */}
      <section className="flex w-full max-w-sm flex-col justify-center justify-self-center px-6 py-12">
        <p className="mb-10 flex items-center gap-2.5 text-[1.05rem] font-bold tracking-tight lg:hidden">
          <LogoMark className="size-8" animated />
          DocuMind
        </p>
        <h2 className="anim-rise text-2xl font-bold tracking-tight" style={{ animationDelay: "150ms" }}>
          {isRegister ? "Create your account" : "Sign in"}
        </h2>
        <p className="anim-rise mt-1 text-sm text-muted" style={{ animationDelay: "200ms" }}>
          {isRegister
            ? "Your documents stay private to your account."
            : "Pick up where you left off."}
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <Field label="Email" delay={260}>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={INPUT}
            />
          </Field>

          <Field
            label="Password"
            delay={320}
            hint={isRegister ? "At least 8 characters." : undefined}
          >
            <input
              type="password"
              required
              // Same limits as the backend (bcrypt only uses the first 72 bytes).
              minLength={isRegister ? 8 : undefined}
              maxLength={72}
              autoComplete={isRegister ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={INPUT}
            />
          </Field>

          {error && (
            <p
              role="alert"
              className="anim-rise border-l-2 border-danger pl-3 text-sm text-danger"
            >
              {error}
            </p>
          )}

          {emailStep !== "none" && (
            <div role="status" className="anim-rise rounded-lg border border-highlight/60 bg-highlight/10 px-4 py-3 text-sm">
              {emailStep === "sent" && (
                <p>
                  <span className="font-bold">Check your inbox.</span> If {email} can be used,
                  we sent it a link to confirm the account. Click it to finish signing up.
                </p>
              )}
              <p className={emailStep === "sent" ? "mt-2 text-muted" : "text-muted"}>
                {resent ? "A new link is on its way." : "No email after a minute? Check spam, or "}
                {!resent && (
                  <button
                    type="button"
                    onClick={handleResend}
                    className="font-bold text-ink underline decoration-highlight decoration-2 underline-offset-4"
                  >
                    send the link again
                  </button>
                )}
              </p>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            style={{ animationDelay: "380ms" }}
            className="anim-rise cta relative overflow-hidden bg-highlight text-on-highlight transition-all duration-200 hover:-translate-y-0.5 hover:bg-cta-hover hover:shadow-[0_10px_24px_-10px_var(--highlight)] active:translate-y-0 active:scale-[0.98] w-full rounded-lg px-4 py-3 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading
              ? isRegister
                ? "Creating account…"
                : "Signing in…"
              : isRegister
                ? "Create account"
                : "Sign in"}
          </button>
        </form>

        <p className="anim-fade mt-6 text-sm text-muted" style={{ animationDelay: "460ms" }}>
          {isRegister ? "Already have an account?" : "New here?"}{" "}
          <button
            type="button"
            onClick={toggleMode}
            className="font-bold text-ink underline decoration-highlight decoration-2 underline-offset-4 transition-colors hover:decoration-ink"
          >
            {isRegister ? "Sign in" : "Create an account"}
          </button>
        </p>
      </section>
    </main>
  );
}

const INPUT =
  "mt-1.5 w-full rounded-lg border border-rule bg-sheet px-3.5 py-3 text-[0.95rem] outline-none transition-all focus:border-ink focus:shadow-[0_0_0_4px_color-mix(in_srgb,var(--highlight)_25%,transparent)]";

function Field({
  label,
  hint,
  delay = 0,
  children,
}: {
  label: string;
  hint?: string;
  delay?: number;
  children: React.ReactNode;
}) {
  return (
    <label className="anim-rise block" style={{ animationDelay: `${delay}ms` }}>
      <span className="text-sm font-semibold">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

// ---------- The live demo on the left ----------
// A question types itself, DocuMind "reads", the answer streams in word by word
// and the page citations pop in. Then it moves on to the next example.
// Everything is derived from one tick counter, so there is a single timer.

type Part = string | { page: number };

const DEMOS: { question: string; answer: Part[]; source: string }[] = [
  {
    question: "What happens if I cancel on the same day?",
    answer: [
      "Cancelling within 24 hours of the appointment costs 10% of the fee",
      { page: 4 },
      ". The rest is refunded to the original card in 5 to 7 working days",
      { page: 4 },
      ".",
    ],
    source: "a clinic's refund policy",
  },
  {
    question: "Who has to approve expenses above ₹50,000?",
    answer: [
      "They need written approval from the finance head",
      { page: 12 },
      ", and receipts must be uploaded within 7 days",
      { page: 13 },
      ".",
    ],
    source: "a company expense policy",
  },
  {
    question: "Is the warranty still valid if I open the device?",
    answer: [
      "No. Opening the casing voids the warranty",
      { page: 3 },
      ", except for a battery replacement at an authorised service centre",
      { page: 5 },
      ".",
    ],
    source: "a product warranty card",
  },
];

const TICK_MS = 30;

// Split the answer into words and citation marks: the streaming units.
function tokens(parts: Part[]): Part[] {
  return parts.flatMap((p): Part[] => (typeof p === "string" ? p.split(/(?<= )/) : [p]));
}

// The timeline of one demo, in ticks.
function timeline(i: number) {
  const typed = DEMOS[i].question.length; // 1 character per tick
  const thinkStart = typed + 12;
  const answerStart = thinkStart + 30;
  const words = tokens(DEMOS[i].answer).length;
  const answerEnd = answerStart + words * 2; // 1 word every 2 ticks
  const end = answerEnd + 110; // hold, so it can be read
  return { typed, thinkStart, answerStart, answerEnd, end };
}

function Specimen() {
  const [{ demo, tick }, setState] = useState({ demo: 0, tick: 0 });

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const id = setInterval(() => {
      setState(({ demo, tick }) => {
        const t = timeline(demo);
        // Reduced motion: jump straight to the finished answer and stay there.
        if (reduced) return { demo, tick: t.answerEnd };
        return tick + 1 > t.end
          ? { demo: (demo + 1) % DEMOS.length, tick: 0 }
          : { demo, tick: tick + 1 };
      });
    }, TICK_MS);
    return () => clearInterval(id);
  }, []);

  const { question, answer, source } = DEMOS[demo];
  const t = timeline(demo);
  const shownQuestion = question.slice(0, Math.min(tick, t.typed));
  const typing = tick < t.typed;
  const thinking = tick >= t.thinkStart && tick < t.answerStart;
  const answerTokens = tokens(answer).slice(
    0,
    tick < t.answerStart ? 0 : Math.floor((tick - t.answerStart) / 2) + 1,
  );
  const leaving = tick > t.end - 14; // fade out before the next example

  return (
    <figure
      className="anim-rise mt-10 max-w-md rounded-2xl border border-side-rule bg-side-raised p-6 shadow-[0_30px_60px_-30px_rgba(0,0,0,0.6)]"
      style={{ animationDelay: "420ms" }}
      aria-label="Example of a question and an answer with page citations"
    >
      <div className={`transition-opacity duration-300 ${leaving ? "opacity-0" : "opacity-100"}`}>
        <div className="flex min-h-10 justify-end">
          {shownQuestion && (
            <p className="w-fit max-w-[90%] rounded-2xl rounded-br-md bg-side-ink px-4 py-2 text-[0.9rem] font-semibold text-side">
              {shownQuestion}
              {typing && <span className="ml-0.5 inline-block h-[1em] w-0.5 animate-pulse bg-side align-text-bottom" />}
            </p>
          )}
        </div>

        <div className="mt-5 min-h-[5.4rem] font-serif text-[1.02rem] leading-[1.75]">
          {thinking && (
            <span className="typing-dots inline-flex items-center gap-1 text-side-muted">
              <span />
              <span />
              <span />
            </span>
          )}
          {answerTokens.map((tok, i) =>
            typeof tok === "string" ? (
              <span key={i} className="anim-fade" style={{ animationDuration: "0.25s" }}>
                {tok}
              </span>
            ) : (
              <Fragment key={i}>
                <span className="cite-mark cite-pop">p. {tok.page}</span>
              </Fragment>
            ),
          )}
        </div>

        <figcaption className="mt-4 flex items-center justify-between gap-4 text-xs text-side-muted">
          <span>Example answer from {source}.</span>
          {/* Which example is showing */}
          <span className="flex gap-1.5" aria-hidden="true">
            {DEMOS.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-all duration-500 ${
                  i === demo ? "w-5 bg-highlight" : "w-1.5 bg-side-rule"
                }`}
              />
            ))}
          </span>
        </figcaption>
      </div>
    </figure>
  );
}

// Decoration: a faint page of text in the background, with an orange
// highlighter stroke sweeping across one line after another.
function PageLines() {
  const widths = [78, 92, 64, 88, 70, 95, 58, 84, 73, 90, 66, 80];
  return (
    <div aria-hidden="true" className="pointer-events-none absolute top-16 -right-24 w-80 rotate-[-6deg] opacity-[0.22]">
      <div className="space-y-4 rounded-2xl border border-side-muted/40 p-8">
        {widths.map((w, i) => (
          <div key={i} className="relative h-2 rounded-full bg-side-muted/50" style={{ width: `${w}%` }}>
            {(i === 3 || i === 7 || i === 10) && (
              <span
                className="page-sweep absolute inset-y-[-3px] left-0 rounded-sm bg-highlight"
                style={{ animationDelay: `${i === 3 ? 0 : i === 7 ? 2 : 4}s` }}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
