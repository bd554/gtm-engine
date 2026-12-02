"use client";

/** Pop-ups on the "Posts checked" tab: make a lead, drop a post, add a post by its link. */
import { Link2 } from "lucide-react";
import { ChoiceChips, Field, FormGrid, Input, ModalButton, Select, SubmitButton, Textarea } from "@/components/ui";
import { business } from "@/config/business";
import { DOMAINS } from "@/lib/vocab";
import { ActionForm } from "./action-form";
import { FIT_OPTIONS, INTENT_OPTIONS } from "@/lib/score-words";
import { addSignalAction, rejectSignalAction, signalToLeadAction } from "./post-actions";

const FIT = FIT_OPTIONS;
const SIGNAL = INTENT_OPTIONS;

export function MakeLeadButton({ signalId, author, sourceLabel }: { signalId: number; author: string; sourceLabel: string }) {
  const p = `mk-${signalId}`;
  return (
    <ModalButton
      label="Make a lead"
      title="Make a lead from this post"
      description={`The link, post text, date and source (${sourceLabel}) come from the post.`}
      variant="outline"
      size="sm"
      wide
    >
      {() => (
        <ActionForm action={signalToLeadAction} submitLabel="Add lead" pendingLabel="Adding…">
          <input type="hidden" name="signalId" value={signalId} />
          <FormGrid>
            <Field label="Person" htmlFor={`${p}-name`}>
              <Input id={`${p}-name`} name="name" defaultValue={author.replace(/^u\//, "")} maxLength={200} />
            </Field>
            <Field label="Company" htmlFor={`${p}-company`}>
              <Input id={`${p}-company`} name="company" maxLength={200} />
            </Field>
            <Field label="Kind of work" htmlFor={`${p}-domain`}>
              <Select id={`${p}-domain`} name="domain" options={DOMAINS} placeholder="Pick one" />
            </Field>
            <Field label="City" htmlFor={`${p}-city`}>
              <Input id={`${p}-city`} name="city" maxLength={100} />
            </Field>
            <Field label="Fit grade" htmlFor={`${p}-fit`}>
              <Select id={`${p}-fit`} name="fit" options={FIT} defaultValue="2" />
            </Field>
            <Field label="Intent level" htmlFor={`${p}-signal`}>
              <Select id={`${p}-signal`} name="signal" options={SIGNAL} defaultValue="2" />
            </Field>
            <Field label="Note (optional)" htmlFor={`${p}-notes`} className="sm:col-span-full">
              <Textarea id={`${p}-notes`} name="notes" rows={2} maxLength={2000} placeholder="Why it's a lead, the angle to take…" />
            </Field>
          </FormGrid>
        </ActionForm>
      )}
    </ModalButton>
  );
}

const DROP_REASONS = [`Not in ${business.market.name}`, "Full-time job", "Selling, not buying", "No real ask", "Spam"];

export function DropButton({ signalId }: { signalId: number }) {
  return (
    <ModalButton label="Drop" title="Drop this post" description="Pick a reason, or type one. It stays in the Dropped list." variant="ghost" size="sm">
      {() => (
        <form action={rejectSignalAction} className="space-y-4">
          <input type="hidden" name="signalId" value={signalId} />
          <ChoiceChips name="preset" options={DROP_REASONS} />
          <Field label="Or in your words (optional)" htmlFor={`drop-${signalId}`}>
            <Input id={`drop-${signalId}`} name="reason" maxLength={280} placeholder="e.g. They already hired someone" />
          </Field>
          <div className="flex">
            <SubmitButton variant="danger" pendingText="Dropping…">
              Drop it
            </SubmitButton>
          </div>
        </form>
      )}
    </ModalButton>
  );
}

export function AddPostButton() {
  return (
    <ModalButton
      label="Add a post by link"
      title="Add a post by link"
      description="Found a post yourself? It waits here with the others and gets the same check."
      variant="ghost"
      size="sm"
      icon={<Link2 size={15} aria-hidden />}
    >
      {() => (
        <ActionForm action={addSignalAction} submitLabel="Add post" pendingLabel="Adding…" resetOnOk>
          <div className="space-y-4">
            <Field label="Link to the post" htmlFor="ap-url">
              <Input id="ap-url" name="url" inputMode="url" autoComplete="off" placeholder="https://" />
            </Field>
            <Field label="Who posted it (optional)" htmlFor="ap-author">
              <Input id="ap-author" name="author" maxLength={200} />
            </Field>
            <Field label="What they wrote" htmlFor="ap-text" hint="Paste the post, or leave it empty if the link is enough.">
              <Textarea id="ap-text" name="text" rows={4} maxLength={8000} />
            </Field>
          </div>
        </ActionForm>
      )}
    </ModalButton>
  );
}
