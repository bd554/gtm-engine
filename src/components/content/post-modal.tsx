"use client";

/**
 * What opens when you click a post on the calendar: edit the hook and the day,
 * "Mark as posted" (with an optional link), delete. "More" holds who posts it,
 * format, type and the draft; "Numbers" lets you fix numbers by hand.
 */
import { useRef, useState, useTransition, type FormEvent } from "react";
import { Check, Trash2 } from "lucide-react";
import { Button, ExtLink, Field, Input, KeyValue, Notice, Select, Textarea } from "@/components/ui";
import { deletePost, savePost, savePostNumbers } from "@/app/(app)/content/actions";
import { fmtDate } from "@/lib/dates";
import { fmtNum, fmtPct } from "@/lib/format";
import { FORMATS, POST_TYPES } from "@/lib/vocab";
import { PLATFORM_SHORT } from "@/lib/owners";
import { engagementParts, NUMBER_FIELDS } from "./fields";
import { Disclosure, NETWORK_ERROR, WhoWhere } from "./plan-forms";
import type { CalPost } from "./types";

function show(v: number | null | undefined): string {
  return typeof v === "number" && Number.isFinite(v) ? String(v) : "";
}

/** "1,234 impressions · 4.5% engagement", or "" without numbers. */
export function numbersLine(post: Pick<CalPost, "numbers">): string {
  const n = post.numbers;
  if (!n || typeof n.impressions !== "number") return "";
  const e = engagementParts(n);
  return `${fmtNum(n.impressions)} impressions${e.den ? ` · ${fmtPct(e.num, e.den)} engagement` : ""}`;
}

/** "Added by Priya on 26 Nov · changed 2 h ago" */
export function addedLine(post: Pick<CalPost, "addedBy" | "addedOn" | "changed">): string {
  const added = post.addedBy ? `Added by ${post.addedBy} on ${post.addedOn}` : `Added on ${post.addedOn}`;
  return post.changed ? `${added} · changed ${post.changed}` : added;
}

export function PostDetails({ post, canEdit, today, onClose }: { post: CalPost; canEdit: boolean; today: string; onClose: () => void }) {
  const posted = post.state === "posted";
  const [marking, setMarking] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const form = useRef<HTMLFormElement>(null);

  if (!canEdit) {
    return (
      <div className="space-y-4">
        <p className="whitespace-pre-line break-words text-[15px] leading-snug text-ink">{post.hook}</p>
        <KeyValue
          items={[
            { label: posted ? "Posted on" : "Planned for", value: fmtDate(post.day) },
            { label: "Link", value: post.link ? <ExtLink href={post.link} /> : "" },
            ...(posted ? [{ label: "Numbers", value: numbersLine(post) }] : []),
          ]}
        />
      </div>
    );
  }

  function run(fd: FormData) {
    setError("");
    start(async () => {
      try {
        const r = await savePost(fd);
        if (r.ok) onClose();
        else setError(r.error);
      } catch {
        setError(NETWORK_ERROR);
      }
    });
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget);
    fd.set("intent", marking ? "posted" : "save");
    run(fd);
  }

  function unpost() {
    if (!form.current || pending) return;
    const fd = new FormData(form.current);
    fd.set("intent", "unposted");
    run(fd);
  }

  function remove() {
    setError("");
    start(async () => {
      try {
        const r = await deletePost(post.id);
        if (r.ok) onClose();
        else setError(r.error);
      } catch {
        setError(NETWORK_ERROR);
      }
    });
  }

  return (
    <div className="space-y-4">
      <form ref={form} onSubmit={submit} className="space-y-4">
        <input type="hidden" name="id" value={post.id} />
        {error ? <Notice tone="bad">{error}</Notice> : null}

        <Field label="Idea or hook" htmlFor="post-hook">
          <Textarea id="post-hook" name="hook" rows={3} maxLength={2000} required defaultValue={post.hook} />
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
          <Field label={posted ? "Posted on" : "Day"} htmlFor="post-date">
            <Input id="post-date" name="date" type="date" required defaultValue={post.day} max={posted ? today : undefined} />
          </Field>
          {posted || marking ? (
            <Field label={posted ? "Link" : "Link to the post (optional)"} htmlFor="post-link">
              <Input id="post-link" name="link" type="text" inputMode="url" maxLength={500} placeholder="https://" defaultValue={post.link} autoFocus={marking} />
            </Field>
          ) : null}
        </div>

        <Disclosure title="More" hint="who posts it, format, draft">
          <div className="space-y-4">
            {post.postAs ? (
              <WhoWhere choice={{ postAs: post.postAs, platform: post.platform }} required={false} />
            ) : (
              <p className="text-[13.5px] text-ink-2">
                {post.who}&apos;s post on {PLATFORM_SHORT[post.platform] ?? "no platform"}. Only {post.who} can change who posts it.
              </p>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Format" htmlFor="post-format">
                <Select id="post-format" name="format" options={FORMATS} placeholder="No format" defaultValue={post.format} />
              </Field>
              <Field label="Post type" htmlFor="post-type">
                <Select id="post-type" name="postType" options={POST_TYPES} placeholder="No type" defaultValue={post.postType} />
              </Field>
            </div>
            <Field label="Draft" htmlFor="post-body">
              <Textarea id="post-body" name="body" rows={5} maxLength={20000} defaultValue={post.body} placeholder="Caption, script or post text" />
            </Field>
          </div>
        </Disclosure>

        <div className="flex flex-wrap items-center gap-2">
          {marking ? (
            <>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : "Mark as posted"}
              </Button>
              <Button variant="ghost" onClick={() => setMarking(false)} disabled={pending}>
                Cancel
              </Button>
            </>
          ) : (
            <>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : "Save"}
              </Button>
              {posted ? (
                <Button variant="ghost" onClick={unpost} disabled={pending}>
                  Not posted yet
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setMarking(true)} disabled={pending}>
                  <Check className="h-4 w-4" aria-hidden /> Mark as posted
                </Button>
              )}
            </>
          )}
          <span className="ml-auto flex items-center gap-1">
            {confirmDelete ? (
              <>
                <span className="mr-1 text-[13px] text-ink-2">Delete it{posted ? " and its numbers" : ""}?</span>
                <Button variant="danger" size="sm" onClick={remove} disabled={pending}>
                  Delete
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)} disabled={pending}>
                  Keep
                </Button>
              </>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(true)} disabled={pending}>
                <Trash2 className="h-3.5 w-3.5" aria-hidden /> Delete
              </Button>
            )}
          </span>
        </div>
      </form>

      {posted ? <NumbersForm post={post} /> : null}
    </div>
  );
}

/** Fix a posted post's numbers by hand. Fields not shown keep their latest value. */
function NumbersForm({ post }: { post: CalPost }) {
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const line = numbersLine(post);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget);
    setMsg(null);
    start(async () => {
      try {
        const r = await savePostNumbers(fd);
        setMsg(r.ok ? { tone: "ok", text: r.message ?? "Numbers saved." } : { tone: "bad", text: r.error });
      } catch {
        setMsg({ tone: "bad", text: NETWORK_ERROR });
      }
    });
  }

  return (
    <Disclosure title="Numbers" hint={line || "none yet"}>
      <form onSubmit={submit} className="space-y-3">
        <input type="hidden" name="postId" value={post.id} />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {NUMBER_FIELDS.map((f) => (
            <Field key={f.key} label={f.label} htmlFor={`num-${f.key}`}>
              <Input id={`num-${f.key}`} name={f.key} inputMode="numeric" autoComplete="off" defaultValue={show(post.numbers?.[f.key])} placeholder="–" />
            </Field>
          ))}
        </div>
        <p className="text-[12.5px] text-muted">
          {post.numbersAt ? `Latest numbers from ${post.numbersAt}. ` : "The weekly review fills these in. "}
          {post.screenshotId ? (
            <a href={`/api/files/${post.screenshotId}`} target="_blank" rel="noopener noreferrer" className="text-brand-text hover:underline">
              See the screenshot or file
            </a>
          ) : null}
        </p>
        {msg ? <Notice tone={msg.tone}>{msg.text}</Notice> : null}
        <Button type="submit" variant="outline" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Save numbers"}
        </Button>
      </form>
    </Disclosure>
  );
}
