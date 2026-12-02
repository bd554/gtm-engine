"use client";

/**
 * "Add lead": found something interesting on LinkedIn or
 * anywhere? Screenshot it, drop it here with a line about it. Claude reads it,
 * the post check judges and scores it like the hourly run, drafts the public
 * reply, and it's added if it's a real lead.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Field, Textarea } from "@/components/ui/form";
import { Notice } from "@/components/ui/page";
import type { LeadIntakeResult } from "@/lib/intake";
import { addLeadAnywayAction, addLeadFromShotsAction } from "./actions";
import { ShotPicker, type Shot } from "./shot-picker";


export function AddLeadButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus size={16} aria-hidden />
        Add lead
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Add a lead" description="Drop a screenshot of the post or profile and say what it is. Claude checks it and adds it if it's a real lead.">
        <AddLeadForm onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}

function AddLeadForm({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const [shots, setShots] = useState<Shot[]>([]);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<LeadIntakeResult | null>(null);
  const [anyway, setAnyway] = useState<{ ok: boolean; message: string; leadId?: number } | null>(null);
  const [pending, start] = useTransition();

  const submit = () =>
    start(async () => {
      const fd = new FormData();
      for (const s of shots) fd.append("images", s.file);
      fd.set("note", note);
      const res = await addLeadFromShotsAction(fd);
      setResult(res);
      router.refresh();
    });

  const reset = () => {
    setShots([]);
    setNote("");
    setResult(null);
    setAnyway(null);
  };

  if (pending) {
    return (
      <div className="flex flex-col items-center gap-2 py-10 text-center">
        <Loader2 className="animate-spin text-brand-text" size={26} aria-hidden />
        <p className="font-medium">Reading and checking it…</p>
        <p className="text-[13px] text-muted">About 15 seconds: Claude reads the screenshot, the rules score the lead, and Claude drafts a reply.</p>
      </div>
    );
  }

  if (result) {
    return (
      <div className="space-y-4">
        {result.kind === "lead" ? (
          <Notice tone="ok" title={`Added: ${result.title}`}>
            {result.verdict}
          </Notice>
        ) : result.kind === "duplicate" ? (
          <Notice tone="info" title="Already in your leads">
            {result.verdict}
          </Notice>
        ) : result.kind === "rejected" ? (
          anyway?.ok ? (
            <Notice tone="ok" title="Added anyway">
              It&apos;s in your leads now.
            </Notice>
          ) : (
            <Notice tone="warn" title="Not added: the check doesn't think this is a client lead">
              {result.verdict}
              {anyway && !anyway.ok ? <p className="mt-1 text-bad">{anyway.message}</p> : null}
            </Notice>
          )
        ) : result.kind === "waiting" ? (
          <Notice tone="info" title="Saved, check pending">
            {result.verdict}
          </Notice>
        ) : (
          <Notice tone="bad" title="Couldn't add it">
            {result.message}
          </Notice>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {result.kind === "lead" || (result.kind === "duplicate" && result.leadId) || anyway?.leadId ? (
            <ButtonLink href={`/leads/${result.kind === "lead" ? result.leadId : result.kind === "duplicate" ? result.leadId : anyway?.leadId}`} onClick={onDone}>
              Open lead
            </ButtonLink>
          ) : (
            <Button onClick={onDone}>Close</Button>
          )}
          {result.kind === "rejected" && !anyway?.ok ? (
            <Button
              variant="outline"
              onClick={() =>
                start(async () => {
                  const r = await addLeadAnywayAction(result.signalId);
                  setAnyway(r);
                  router.refresh();
                })
              }
            >
              Add anyway
            </Button>
          ) : null}
          <Button variant="ghost" onClick={reset}>
            Add another
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <ShotPicker shots={shots} onChange={setShots} max={4} />
      <Field label="What is it?" htmlFor="lead-note" hint="A line is enough. Paste the link if you have it.">
        <Textarea id="lead-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Founder of a 60-person firm asking for payroll software" />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!shots.length && note.trim().length < 15}>
          Check and add
        </Button>
        <p className="text-[12.5px] text-muted">Good leads land in Leads and Slack.</p>
      </div>
    </form>
  );
}
