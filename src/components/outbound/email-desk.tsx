"use client";

/**
 * Reach out → Email, the interactive parts (an email client, Superhuman-style):
 * - DraftPane: the open draft (To, Subject, Email) with one blue button. By
 *   default that is "Open in Gmail" (setting outreach.sendVia): it saves the
 *   edits, claims the lead for whoever clicked, copies the email with its
 *   formatting and opens a new Gmail email from their account with the address
 *   and subject filled in. They paste, press Send in Gmail, then "I sent it".
 *   With sendVia "resend" it is the old Send, which sends from here. Skip and
 *   Delete move on to the next draft.
 * - DraftLink: a draft in the list. Opening another draft saves your edits
 *   first, so nothing typed is ever lost.
 * - SendAllButton: "Send all ready (N)" with one confirm step and the results.
 * EmailDesk shares "the open draft has unsaved edits" between them, and keeps
 * the list fresh (LiveRefresh) while nobody is typing.
 *
 * Three people share this queue: saving checks that nobody else changed the
 * draft since you opened it, and offers both versions if they did.
 */
import clsx from "clsx";
import { gmailComposeUrl, styleIssues } from "@/lib/email-style";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { Button, Field, Input, Modal, Notice, Textarea, toast } from "@/components/ui";
import { deleteDraft, openInGmail, saveDraft, sendDrafts, sentFromGmail, skipDraft } from "./actions";
import { LiveRefresh } from "./live-refresh";
import { qs } from "./links";
import type { ActionResult, DraftValues, SendState } from "./types";

type Flush = () => Promise<boolean>;
type DeskCtx = {
  dirtyId: number | null;
  setDirty: (id: number, dirty: boolean) => void;
  /** Saves the open draft's edits (true when there was nothing to save or it saved). */
  flushRef: RefObject<Flush | null>;
};
const Ctx = createContext<DeskCtx>({ dirtyId: null, setDirty: () => {}, flushRef: { current: null } });

export function EmailDesk({ children }: { children: ReactNode }) {
  const [dirtyId, setDirtyId] = useState<number | null>(null);
  const flushRef = useRef<Flush | null>(null);
  const setDirty = useCallback((id: number, dirty: boolean) => {
    setDirtyId((cur) => (dirty ? id : cur === id ? null : cur));
  }, []);
  const value = useMemo(() => ({ dirtyId, setDirty, flushRef }), [dirtyId, setDirty]);
  return (
    <Ctx.Provider value={value}>
      <LiveRefresh paused={dirtyId !== null} />
      {children}
    </Ctx.Provider>
  );
}

/** A draft in the list. With unsaved edits open, it saves them first (and stays put if the save fails). */
export function DraftLink({ href, current, className, children }: { href: string; current: boolean; className?: string; children: ReactNode }) {
  const router = useRouter();
  const { dirtyId, flushRef } = useContext(Ctx);
  const [leaving, setLeaving] = useState(false);

  async function onClick(e: MouseEvent<HTMLAnchorElement>) {
    const flush = flushRef.current;
    if (current || dirtyId === null || !flush || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    setLeaving(true);
    const ok = await flush();
    setLeaving(false);
    if (ok) router.push(href, { scroll: false });
  }

  return (
    <Link href={href} scroll={false} onClick={onClick} aria-current={current ? "true" : undefined} aria-busy={leaving || undefined} className={clsx(className, leaving && "opacity-60")}>
      {children}
    </Link>
  );
}

type Busy = null | "save" | "send" | "skip" | "delete" | "open" | "sent";

type Copied = "rich" | "plain" | "none";
/** The email after "Open in Gmail": what was copied, and the Gmail window it opened. */
type GmailState = { mode: "draft" | "paste"; url: string; html: string; text: string; copied: Copied; blocked: boolean; warning?: string };

/**
 * Copy the email with its formatting (HTML, with a plain-text copy for apps
 * that can't take HTML). It must start inside the click, before anything is
 * awaited, or Safari refuses: so it takes promises that the server fills in.
 */
async function copyEmail(html: Promise<string>, text: Promise<string>): Promise<Copied> {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      const item = new ClipboardItem({
        "text/html": html.then((h) => new Blob([h], { type: "text/html" })),
        "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })),
      });
      await navigator.clipboard.write([item]);
      return "rich";
    }
  } catch {
    // Falls back to plain text below.
  }
  try {
    await navigator.clipboard.writeText(await text);
    return "plain";
  } catch {
    return "none";
  }
}

const sameValues = (a: DraftValues, b: DraftValues) => a.toEmail === b.toEmail && a.subject === b.subject && a.body === b.body;
const valuesKey = (v: DraftValues) => `${v.toEmail}\u0000${v.subject}\u0000${v.body}`;

export function DraftPane({
  id,
  initial,
  problems,
  blocked,
  nextId,
  from,
  via = "resend",
  opened = null,
  pageUrl = "",
  gmailLinked = false,
}: {
  id: number;
  /** The draft as saved right now. */
  initial: DraftValues;
  /** Problems that stop this draft from going out (an edit may fix some). */
  problems: string[];
  /** Why nothing can be sent right now (daily limit, sending off), or null. */
  blocked: string | null;
  /** The draft to open once this one is sent, skipped or deleted. */
  nextId: number | null;
  /** The address emails go from. */
  from: string;
  /** How emails go out: "gmail" (Open in Gmail, then I sent it) or "resend" (Send). */
  via?: "gmail" | "resend";
  /** This draft was already opened in Gmail: by me (show "I sent it") and how long ago. */
  opened?: { mine: boolean; ago: string; by: string } | null;
  /** The sender's page, the one link an email should have. */
  pageUrl?: string;
  /** Their Gmail is connected: Open in Gmail writes the draft there (no copy and paste), and sends are marked by themselves. */
  gmailLinked?: boolean;
}) {
  const router = useRouter();
  const { setDirty, flushRef } = useContext(Ctx);
  /** The saved version these edits started from (sent along, so a change by someone else is caught). */
  const [base, setBase] = useState<DraftValues>(initial);
  const [values, setValues] = useState<DraftValues>(initial);
  const [seen, setSeen] = useState(valuesKey(initial));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [conflict, setConflict] = useState<{ text: string; current: DraftValues } | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [asking, setAsking] = useState(false);
  const [gmail, setGmail] = useState<GmailState | null>(null);
  const [, startTransition] = useTransition();

  const dirty = !sameValues(values, base);
  // Someone else saved this draft (or the page reloaded after our own save) while nothing was being edited: show the saved text.
  if (valuesKey(initial) !== seen && !dirty) {
    setSeen(valuesKey(initial));
    setBase(initial);
    setValues(initial);
  }

  // Put the open draft in the address, so a refresh after someone else sends it can say so instead of silently opening another.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("draft")) return;
    url.searchParams.set("draft", String(id));
    router.replace(`${url.pathname}${url.search}`, { scroll: false });
  }, [id, router]);
  useEffect(() => setDirty(id, dirty), [setDirty, id, dirty]);
  useEffect(() => () => setDirty(id, false), [setDirty, id]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const sendOff = blocked ?? (problems.length && !dirty ? "Fix the problem above first." : null);
  const next = (extra: Record<string, string | number | null> = {}) => `/reach-out${qs({ draft: nextId, ...extra })}`;

  function set<K extends keyof DraftValues>(k: K, v: string) {
    setValues((prev) => ({ ...prev, [k]: v }));
    setMsg(null);
  }

  function formData(force: boolean): FormData {
    const fd = new FormData();
    fd.set("id", String(id));
    fd.set("toEmail", values.toEmail);
    fd.set("subject", values.subject);
    fd.set("body", values.body);
    fd.set("baseToEmail", base.toEmail);
    fd.set("baseSubject", base.subject);
    fd.set("baseBody", base.body);
    if (force) fd.set("force", "1");
    return fd;
  }

  /** Save edits (if any). Returns false when nothing was saved. */
  async function saveIfNeeded(force = false): Promise<boolean> {
    if (!dirty) return true;
    const r = await saveDraft(formData(force));
    if (r?.ok && r.saved) {
      setBase(r.saved);
      setValues(r.saved);
      setConflict(null);
      setMsg({ ok: true, text: r.message });
      return true;
    }
    if (r?.conflict && r.current) {
      setConflict({ text: r.message, current: r.current });
      return false;
    }
    if (r?.gone) {
      // Sent, skipped or deleted by someone else: the page says who, and opens the next draft.
      setDirty(id, false);
      router.replace(`/reach-out${qs({ draft: id })}`, { scroll: false });
      return false;
    }
    setMsg({ ok: false, text: r?.message ?? "Couldn't save. Reload the page." });
    return false;
  }

  // The list's links save the open draft before opening another one.
  const saveRef = useRef(saveIfNeeded);
  useEffect(() => {
    saveRef.current = saveIfNeeded;
  });
  useEffect(() => {
    flushRef.current = () => saveRef.current();
    return () => {
      flushRef.current = null;
    };
  }, [flushRef]);

  /** Runs one action. `fn` returns true when it navigates away (the button keeps its "…" label until then). */
  function run(kind: Exclude<Busy, null>, fn: () => Promise<boolean>) {
    if (busy) return;
    setBusy(kind);
    startTransition(async () => {
      let leaving = false;
      try {
        leaving = await fn();
      } finally {
        if (!leaving) setBusy(null);
      }
    });
  }

  const save = (force = false) =>
    run("save", async () => {
      await saveIfNeeded(force);
      return false;
    });

  const send = () =>
    run("send", async () => {
      if (!(await saveIfNeeded())) return false;
      const res = await sendDrafts([id]);
      const out = res?.results.find((r) => r.id === id);
      if (out?.ok) {
        setDirty(id, false);
        router.replace(next({ sent: id }), { scroll: false });
        return true;
      }
      setMsg({ ok: false, text: out?.message ?? res?.message ?? "It didn't go out. Try again." });
      router.refresh();
      return false;
    });

  /** "Open in Gmail": everything that needs the click (copy, new tab) starts before the first await. */
  const openGmail = () =>
    run("open", async () => {
      // Connected Gmail: the server writes the draft, so only the new tab must start inside the click.
      const tab = gmailLinked ? window.open("", "_blank") : null;
      if (tab) {
        tab.opener = null;
        tab.document.title = "Opening Gmail…";
        tab.document.body.innerHTML = '<p style="font:15px system-ui,sans-serif;color:#3b3f4a;padding:24px">Writing your draft into Gmail…</p>';
      }
      const req = openInGmail(formData(false));
      const ready = req.then((r) => {
        if (!r?.ok || r.mode === "draft") throw new Error("nothing to copy");
        return r;
      });
      const copying = gmailLinked
        ? Promise.resolve<Copied>("none")
        : copyEmail(
            ready.then((r) => r.html),
            ready.then((r) => r.text),
          );
      const r = await req;
      if (!r?.ok) {
        tab?.close();
        void copying.catch(() => undefined);
        if (r?.conflict && r.current) setConflict({ text: r.message, current: r.current });
        else if (r?.gone) {
          setDirty(id, false);
          router.replace(`/reach-out${qs({ draft: id })}`, { scroll: false });
        } else setMsg({ ok: false, text: r?.message ?? "Couldn't open it. Try again." });
        router.refresh();
        return false;
      }
      if (r.saved) {
        setBase(r.saved);
        setValues(r.saved);
      }
      setConflict(null);
      const copied = r.mode === "draft" ? "none" : await copying;
      const url =
        r.mode === "draft" && r.url
          ? r.url
          : gmailComposeUrl({ account: r.account, to: r.to, subject: r.subject, body: copied === "none" ? r.text : undefined });
      let opened = false;
      if (tab && !tab.closed) {
        tab.location.href = url;
        opened = true;
      } else {
        const win = window.open(url, "_blank");
        if (win) win.opener = null;
        opened = Boolean(win);
      }
      setGmail({ mode: r.mode, url, html: r.html, text: r.text, copied, blocked: !opened, warning: r.warning });
      setMsg(null);
      // The server no longer rebuilds the page before answering (that held up the Gmail tab); do it now.
      router.refresh();
      return false;
    });

  const copyAgain = async () => {
    if (!gmail) return;
    const copied = await copyEmail(Promise.resolve(gmail.html), Promise.resolve(gmail.text));
    toast(copied === "none" ? "Couldn't copy. Select the text in the editor and copy it." : "Copied. Paste it into the Gmail email.", copied === "none" ? "bad" : "ok");
  };

  const markSent = () =>
    run("sent", async () => {
      const fd = new FormData();
      fd.set("id", String(id));
      const r = await sentFromGmail(fd);
      if (r?.ok) {
        setDirty(id, false);
        router.replace(next({ sent: id }), { scroll: false });
        return true;
      }
      setMsg({ ok: false, text: r?.message ?? "Couldn't mark it. Try again." });
      router.refresh();
      return false;
    });

  const leaveWith = (kind: "skip" | "delete", action: (fd: FormData) => Promise<ActionResult | void>) =>
    run(kind, async () => {
      const fd = new FormData();
      fd.set("id", String(id));
      await action(fd);
      setDirty(id, false);
      router.replace(next(), { scroll: false });
      return true;
    });

  function useTheirs() {
    if (!conflict) return;
    setBase(conflict.current);
    setValues(conflict.current);
    setConflict(null);
    setMsg({ ok: true, text: "Showing their version." });
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    save();
  }

  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (!sendOff) (gmailMode ? openGmail : send)();
    }
  }

  const gmailMode = via === "gmail";
  const waitingOnGmail = gmailMode && (Boolean(gmail) || Boolean(opened?.mine));
  const status =
    busy === "send"
      ? "Sending…"
      : busy === "open"
        ? "Opening Gmail…"
        : busy === "sent"
          ? "Marking it sent…"
          : busy === "save"
            ? "Saving…"
            : busy
              ? "Working…"
              : msg
                ? msg.text
                : dirty
                  ? "Not saved yet"
                  : "";

  return (
    <form onSubmit={onSubmit} onKeyDown={onKeyDown} className="space-y-3">
      {conflict ? (
        <Notice tone="warn" title={conflict.text}>
          <p>Keep yours to save over their changes, or switch to theirs.</p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => save(true)} disabled={Boolean(busy)}>
              Keep mine
            </Button>
            <Button size="sm" variant="ghost" onClick={useTheirs} disabled={Boolean(busy)}>
              Use theirs
            </Button>
          </div>
        </Notice>
      ) : null}
      <fieldset disabled={Boolean(busy)} className="m-0 min-w-0 space-y-3 border-0 p-0">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
          <Field label="To" htmlFor={`to-${id}`}>
            <Input id={`to-${id}`} type="email" value={values.toEmail} onChange={(e) => set("toEmail", e.target.value)} maxLength={200} required />
          </Field>
          <Field label="Subject" htmlFor={`subject-${id}`}>
            <Input id={`subject-${id}`} value={values.subject} onChange={(e) => set("subject", e.target.value)} maxLength={200} required />
          </Field>
        </div>
        <Field label="Email" htmlFor={`body-${id}`}>
          <Textarea id={`body-${id}`} rows={10} value={values.body} onChange={(e) => set("body", e.target.value)} maxLength={10000} required />
        </Field>
        {styleIssues(values.body).length ? (
          <div className="rounded-[10px] border border-line bg-cream/60 px-3 py-2 text-[12.5px] text-ink-2">
            <p className="font-medium text-ink">Reads a bit like a template:</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {styleIssues(values.body).map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {gmailMode ? (
          <p className="text-[12px] text-muted">
            **bold**, lines starting with - become bullets, and [words](link) makes a link. One link per email, your page:{" "}
            <span className="break-all text-ink-2">[words]({pageUrl})</span>
          </p>
        ) : (
          <p className="text-[12px] text-muted">Links: write [words](https://…) and they go out as a clickable word.</p>
        )}
      </fieldset>

      {waitingOnGmail ? (
        <GmailSteps gmail={gmail} opened={opened} onCopy={copyAgain} linked={gmailLinked} />
      ) : null}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {gmailMode ? (
          waitingOnGmail ? (
            <>
              {gmailLinked ? (
                <>
                  <Button variant="outline" onClick={openGmail} disabled={Boolean(busy) || Boolean(sendOff)} title={sendOff ?? "Update the draft in Gmail and open it"}>
                    {busy === "open" ? "Opening…" : "Open the draft again"}
                  </Button>
                  <Button variant="ghost" onClick={markSent} disabled={Boolean(busy)} title="Already sent it? Mark it now instead of waiting for the check">
                    {busy === "sent" ? "Marking…" : "Mark sent now"}
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="primary" onClick={markSent} disabled={Boolean(busy)} title="You pressed Send in Gmail: mark it sent here">
                    {busy === "sent" ? "Marking…" : "I sent it"}
                  </Button>
                  <Button variant="outline" onClick={openGmail} disabled={Boolean(busy) || Boolean(sendOff)} title={sendOff ?? "Copy it again and open a new Gmail email"}>
                    {busy === "open" ? "Opening…" : "Open in Gmail again"}
                  </Button>
                </>
              )}
            </>
          ) : (
            <Button
              variant="primary"
              onClick={openGmail}
              disabled={Boolean(busy) || Boolean(sendOff)}
              title={sendOff ?? (gmailLinked ? "Claim this lead and open it as a ready draft in your Gmail (⌘ Enter)" : "Claim this lead, copy the email and open it in Gmail (⌘ Enter)")}
            >
              {busy === "open" ? "Opening…" : "Open in Gmail"}
            </Button>
          )
        ) : (
          <Button variant="primary" onClick={send} disabled={Boolean(busy) || Boolean(sendOff)} title={sendOff ?? "Send this email (⌘ Enter)"}>
            {busy === "send" ? "Sending…" : "Send"}
          </Button>
        )}
        <Button variant="outline" onClick={() => leaveWith("skip", skipDraft)} disabled={Boolean(busy)} title="Don't send it. It moves to Skipped.">
          {busy === "skip" ? "Skipping…" : "Skip"}
        </Button>
        {dirty ? (
          <Button type="submit" variant="ghost" disabled={Boolean(busy)}>
            Save
          </Button>
        ) : null}
        <span aria-live="polite" className={clsx("text-[13px]", msg && !busy ? (msg.ok ? "text-[#1d7a51]" : "text-bad") : "text-muted")}>
          {status}
        </span>
        <span className="ml-auto inline-flex flex-wrap items-center justify-end gap-1.5">
          {asking ? (
            <>
              <span className="text-[12.5px] text-ink-2">Delete this draft for good?</span>
              <Button variant="danger" onClick={() => leaveWith("delete", deleteDraft)} disabled={Boolean(busy)}>
                {busy === "delete" ? "Deleting…" : "Yes, delete"}
              </Button>
              <Button variant="ghost" onClick={() => setAsking(false)} disabled={Boolean(busy)}>
                Cancel
              </Button>
            </>
          ) : (
            <Button variant="ghost" onClick={() => setAsking(true)} disabled={Boolean(busy)}>
              Delete
            </Button>
          )}
        </span>
      </div>
      <p className="text-[12px] text-muted">
        {gmailMode
          ? `Opens Gmail as ${from}, so sign in to Gmail with that account in this browser.${sendOff ? "" : " ⌘ Enter opens it, and saves your edits first."}`
          : `Goes from ${from}.${sendOff ? "" : " ⌘ Enter sends, and saves your edits first."}`}
      </p>
    </form>
  );
}

/** After "Open in Gmail": with Gmail connected, press Send there and it's marked by itself; otherwise paste, Send, then "I sent it". */
function GmailSteps({
  gmail,
  opened,
  onCopy,
  linked,
}: {
  gmail: GmailState | null;
  opened: { mine: boolean; ago: string; by: string } | null;
  onCopy: () => void;
  linked: boolean;
}) {
  const blocked = gmail?.blocked ? (
    <p className="mb-1.5">
      Your browser blocked the new tab.{" "}
      <a href={gmail.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-text underline">
        {gmail.mode === "draft" ? "Open the draft" : "Open Gmail"}
      </a>
    </p>
  ) : null;
  if (gmail?.mode === "draft" || (!gmail && linked)) {
    return (
      <Notice tone="info" title={gmail ? "Your draft is in Gmail" : `You opened this in Gmail ${opened?.ago ?? ""}`.trim()}>
        {blocked}
        <p>
          {gmail ? "Check it and press Send in Gmail. " : "If it isn't sent yet, open the draft again and press Send. "}
          Nothing else to do: the GTM engine sees it in your Sent folder and marks it sent, every hour and whenever Reach out opens.
        </p>
      </Notice>
    );
  }
  const paste =
    !gmail || gmail.copied === "rich"
      ? "click in the message box and paste (⌘V). The email is copied with its formatting."
      : gmail.copied === "plain"
        ? "click in the message box and paste (⌘V). It copied as plain text, so links show as addresses."
        : "the email is already in the message box, as plain text.";
  return (
    <Notice tone="info" title={gmail ? "Gmail is open in a new tab" : `You opened this in Gmail ${opened?.ago ?? ""}`.trim()}>
      {gmail?.warning ? <p className="mb-1.5">{gmail.warning}</p> : null}
      {blocked}
      <ol className="list-decimal space-y-0.5 pl-5">
        {gmail ? <li>In Gmail, {paste}</li> : <li>If it isn&apos;t sent yet, open it in Gmail again and paste (⌘V).</li>}
        <li>Read it once, then press Send in Gmail.</li>
        <li>Come back here and click I sent it.</li>
      </ol>
      {gmail && gmail.copied !== "none" ? (
        <button type="button" onClick={onCopy} className="mt-1.5 text-[12.5px] font-semibold text-brand-text underline">
          Copy it again
        </button>
      ) : null}
    </Notice>
  );
}

/** "Send all ready (N)": one confirm step, then the per-email results. */
export function SendAllButton({
  readyIds,
  fromAddress,
  room,
  cap,
  blocked,
}: {
  readyIds: number[];
  fromAddress: string;
  room: number;
  cap: number;
  blocked: string | null;
}) {
  const router = useRouter();
  const { dirtyId } = useContext(Ctx);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<SendState>(null);
  const [pending, startTransition] = useTransition();
  const n = readyIds.length;
  const over = n > Math.max(0, room);

  function close() {
    if (pending) return;
    setOpen(false);
    if (state) {
      setState(null);
      router.refresh();
    }
  }

  function go() {
    if (pending) return;
    startTransition(async () => {
      setState(await sendDrafts(readyIds));
    });
  }

  const sent = state?.results.filter((r) => r.ok).length ?? 0;
  const failed = state ? state.results.filter((r) => !r.ok) : [];

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)} disabled={!n || Boolean(blocked)} title={blocked ?? undefined}>
        Send all ready ({n})
      </Button>
      <Modal
        open={open}
        onClose={close}
        title={state ? (state.results.length ? `Sent ${sent} of ${state.results.length}` : (state.message ?? "Nothing was sent")) : `Send ${n} ${n === 1 ? "email" : "emails"}?`}
        description={state ? undefined : `From ${fromAddress}. This can't be undone.`}
      >
        {state ? (
          <div className="space-y-3">
            {failed.length ? (
              <>
                <p className="text-[13.5px] text-ink-2">These didn&apos;t go out and are still waiting, with the reason:</p>
                <ul className="divide-y divide-line/70 rounded-[12px] border border-line text-[13.5px]">
                  {failed.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2">
                      <span className="break-all text-ink">{r.to}</span>
                      <span className="text-bad">{r.message}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : state.results.length ? (
              <p className="text-[13.5px] text-ink-2">All sent. They&apos;re in the Sent tab now.</p>
            ) : null}
            <div className="flex justify-end">
              <Button onClick={close}>Done</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {dirtyId !== null ? (
              <Notice tone="warn">The open draft has unsaved edits. Save it (or send it) first.</Notice>
            ) : over ? (
              <Notice tone="warn">
                Only {Math.max(0, room)} more can go out today (daily limit {cap}). The rest stay here for tomorrow.
              </Notice>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={close} disabled={pending}>
                Cancel
              </Button>
              <Button onClick={go} disabled={pending || dirtyId !== null}>
                {pending ? "Sending…" : `Yes, send ${n}`}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
