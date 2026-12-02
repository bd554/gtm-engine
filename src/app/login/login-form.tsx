"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { Field, Input, Notice, SubmitButton, buttonClass } from "@/components/ui";
import { cancelLogin, requestLink, verifyCode, type CodeState, type LoginState } from "./actions";

/** How often the waiting screen asks whether the link was used somewhere else. */
const POLL_MS = 2500;

type Pending = { email: string; msLeft: number };

/**
 * The sign-in form. Step 1: email. Step 2 ("Check your email"): type the
 * 6-digit code here, or tap the link in the email in any app; this screen then
 * signs in by itself.
 * `expired`: the user came back from a used or old link (shown until a new one is sent).
 * `pending`: this browser is already waiting on a code (the tab was reloaded).
 */
export function LoginForm({ next, expired = false, pending = null }: { next: string; expired?: boolean; pending?: Pending | null }) {
  const [round, setRound] = useState(0);
  const [prefill, setPrefill] = useState("");
  const [, startTransition] = useTransition();

  /** Back to the email box. This browser stops waiting for the old code and link. */
  function restart(email: string) {
    setPrefill(email);
    setRound((n) => n + 1);
    startTransition(async () => {
      await cancelLogin();
    });
  }

  const initial: LoginState =
    round === 0 && pending ? { stage: "sent", email: pending.email, msLeft: pending.msLeft } : { stage: "form", email: prefill || undefined };
  return <Form key={round} next={next} expired={expired && round === 0} initial={initial} onRestart={restart} />;
}

function Form({
  next,
  expired,
  initial,
  onRestart,
}: {
  next: string;
  expired: boolean;
  initial: LoginState;
  onRestart: (email: string) => void;
}) {
  const [state, action] = useActionState<LoginState, FormData>(requestLink, initial);

  if (state.stage === "sent") {
    return (
      <Waiting
        email={state.email}
        msLeft={state.msLeft}
        next={next}
        devLink={state.devLink}
        devCode={state.devCode}
        onRestart={onRestart}
      />
    );
  }

  return (
    <form action={action} className="space-y-4">
      {expired && !state.error ? <Notice tone="warn">That link has expired or was already used. Ask for a new one below.</Notice> : null}
      <input type="hidden" name="next" value={next} />
      <Field label="Work email" htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="email" required placeholder="you@example.com" defaultValue={state.email} autoFocus />
      </Field>
      {state.error ? (
        <p role="alert" className="text-[13px] text-bad">
          {state.error}
        </p>
      ) : null}
      <SubmitButton className="w-full" pendingText="Sending…">
        Email me a sign-in code
      </SubmitButton>
    </form>
  );
}

/** "Check your email": the code box, plus a quiet wait for the link to be used anywhere. */
function Waiting({
  email,
  msLeft,
  next,
  devLink,
  devCode,
  onRestart,
}: {
  email: string;
  msLeft: number;
  next: string;
  devLink?: string;
  devCode?: string;
  onRestart: (email: string) => void;
}) {
  const [timedOut, setTimedOut] = useState(false);

  // Ask the server every few seconds, while this page is on screen, whether the
  // emailed link was used (in any browser). If so, the server signs this tab in.
  useEffect(() => {
    const deadline = Date.now() + msLeft + 30_000;
    let timer: number | undefined;
    let stopped = false;
    let busy = false;

    async function check() {
      window.clearTimeout(timer);
      if (stopped || busy || document.visibilityState === "hidden") return; // picks up again when shown
      busy = true;
      try {
        const res = await fetch("/api/auth/login-status", { method: "POST", cache: "no-store" });
        const data = res.ok ? ((await res.json()) as { status?: string }) : null;
        if (data?.status === "signed_in") {
          stopped = true;
          window.location.replace(next || "/");
          return;
        }
      } catch {
        // Offline for a moment: try again on the next tick.
      } finally {
        busy = false;
      }
      if (stopped) return;
      if (Date.now() > deadline) {
        stopped = true;
        setTimedOut(true);
        return;
      }
      timer = window.setTimeout(check, POLL_MS);
    }

    function onShow() {
      if (document.visibilityState === "visible") void check();
    }
    timer = window.setTimeout(check, POLL_MS);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("focus", onShow);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("focus", onShow);
    };
  }, [msLeft, next]);

  if (timedOut) {
    return (
      <div className="text-center">
        <p className="font-display text-[20px] font-semibold">This code has expired</p>
        <p className="mt-2 text-[14px] text-ink-2">Codes and links work for 10 minutes. Ask for a new one.</p>
        <button type="button" onClick={() => onRestart(email)} className={buttonClass("primary", "md", "mt-5 w-full")}>
          Start again
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="text-center">
        <p className="font-display text-[20px] font-semibold">Check your email</p>
        <p className="mt-2 text-[14px] text-ink-2">
          If <b className="break-all">{email}</b> is on the team, we&apos;ve sent a 6-digit code and a sign-in link.
        </p>
      </div>

      <CodeForm email={email} next={next} onAskAgain={() => onRestart(email)} />

      <p role="status" className="mt-4 flex items-start gap-2.5 text-[13px] text-ink-2">
        <span aria-hidden className="mt-[6px] h-2 w-2 shrink-0 animate-pulse rounded-full bg-brand-ui" />
        <span>Or tap the link in the email, in any app. This page will sign you in by itself.</span>
      </p>

      {devCode || devLink ? (
        <div className="mt-4 rounded-[12px] border border-dashed border-brand/50 bg-brand-soft/50 p-3 text-left text-[13px]">
          <p className="font-semibold text-brand">Local copy: email isn&apos;t connected, so here they are</p>
          {devCode ? (
            <p className="mt-1.5">
              Code: <b className="font-mono text-[15px] tracking-[0.2em]">{devCode}</b>
            </p>
          ) : null}
          {devLink ? (
            <a className={buttonClass("outline", "sm", "mt-2")} href={devLink} target="_blank" rel="noopener noreferrer">
              Open the link in a new tab
            </a>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[12.5px] text-muted">
        <span>Both work once, for 10 minutes.</span>
        <button type="button" onClick={() => onRestart("")} className={buttonClass("ghost", "sm", "-mr-2")}>
          Use a different email
        </button>
      </div>
    </div>
  );
}

/**
 * The 6-digit code box. Numeric keyboard on phones, and the code can be filled
 * in from the email (iOS) or pasted. Six digits in: it sends itself.
 */
function CodeForm({ email, next, onAskAgain }: { email: string; next: string; onAskAgain: () => void }) {
  const [state, action] = useActionState<CodeState, FormData>(verifyCode, {});
  const lastSent = useRef("");

  return (
    <form action={action} className="mt-5 space-y-3">
      <input type="hidden" name="email" value={email} />
      <input type="hidden" name="next" value={next} />
      <Field label="6-digit code" htmlFor="code">
        <Input
          id="code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          enterKeyHint="go"
          autoFocus
          placeholder="······"
          aria-invalid={state.error ? true : undefined}
          aria-describedby={state.error ? "code-error" : undefined}
          className="h-14 pl-[0.35em] text-center font-mono text-[26px] tracking-[0.35em]"
          onChange={(e) => {
            const input = e.currentTarget;
            const digits = input.value.replace(/\D/g, "").slice(0, 6);
            if (digits !== input.value) input.value = digits;
            if (digits.length < 6) lastSent.current = "";
            else if (digits !== lastSent.current) {
              lastSent.current = digits;
              input.form?.requestSubmit();
            }
          }}
        />
      </Field>
      {state.error ? (
        <p id="code-error" role="alert" className="text-[13px] text-bad">
          {state.error}
          {state.tooMany ? (
            <>
              {" "}
              <button type="button" onClick={onAskAgain} className="font-semibold underline underline-offset-2">
                Ask for a new code
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      <SubmitButton className="w-full" pendingText="Checking…">
        Sign in
      </SubmitButton>
    </form>
  );
}
