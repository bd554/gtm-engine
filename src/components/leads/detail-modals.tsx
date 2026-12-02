"use client";

/** Pop-ups on a lead's page: "Draft email" (the draft goes to Reach out → Email; nothing is sent from here) and "Never email them". */
import type { ReactNode } from "react";
import { Ban, Mail } from "lucide-react";
import { Field, FormGrid, Input, ModalButton, Select, SubmitButton, Textarea, type ButtonVariant } from "@/components/ui";
import { OUTBOX_TYPES } from "@/lib/vocab";
import { ActionForm } from "./action-form";
import { draftEmailAction, suppressLeadAction } from "./actions";

export function DraftEmailButton({
  leadId,
  to,
  defaultType,
  help,
  variant = "outline",
}: {
  leadId: number;
  to: string;
  defaultType: string;
  /** Writing help from the playbook, shown folded under the form. */
  help?: ReactNode;
  variant?: ButtonVariant;
}) {
  const p = `d-${leadId}`;
  return (
    <ModalButton
      label="Draft email"
      title="Draft an email"
      description="Saved to Reach out → Email. Nothing is sent until you press Send there."
      variant={variant}
      size="sm"
      icon={<Mail size={14} aria-hidden />}
      wide
    >
      {() => (
        <>
          <ActionForm action={draftEmailAction} submitLabel="Save draft" pendingLabel="Saving…" resetOnOk>
            <input type="hidden" name="leadId" value={leadId} />
            <FormGrid>
              <Field label="Type" htmlFor={`${p}-type`}>
                <Select id={`${p}-type`} name="type" options={OUTBOX_TYPES} defaultValue={defaultType} />
              </Field>
              <Field label="To" htmlFor={`${p}-to`}>
                <Input id={`${p}-to`} name="to" type="email" required defaultValue={to} placeholder="name@company.com" />
              </Field>
              <Field label="Subject" htmlFor={`${p}-subject`} className="sm:col-span-full">
                <Input id={`${p}-subject`} name="subject" required maxLength={200} />
              </Field>
              <Field label="Email" htmlFor={`${p}-body`} className="sm:col-span-full" hint="Plain text. No P.S. line needed.">
                <Textarea id={`${p}-body`} name="body" rows={9} required />
              </Field>
            </FormGrid>
          </ActionForm>
          {help ? <div className="mt-5">{help}</div> : null}
        </>
      )}
    </ModalButton>
  );
}

/** "Never email them" on a lead's page: a small confirm pop-up instead of a fold-out under the cards. */
export function NeverEmailButton({ leadId, target }: { leadId: number; target: string }) {
  return (
    <ModalButton
      label="Never email them"
      title="Never email them?"
      description={`Adds ${target} to the never-email list. Reach out won't send to them, and they can't be added as a lead again.`}
      variant="ghost"
      icon={<Ban size={15} aria-hidden />}
      className="text-bad hover:text-bad"
    >
      {() => (
        <form action={suppressLeadAction} className="space-y-4">
          <input type="hidden" name="leadId" value={leadId} />
          <Field label="Why (optional)" htmlFor={`ne-${leadId}`}>
            <Input id={`ne-${leadId}`} name="note" maxLength={300} placeholder="e.g. Asked us to stop" />
          </Field>
          <div className="flex">
            <SubmitButton variant="danger" pendingText="Adding…">
              Yes, never email them
            </SubmitButton>
          </div>
        </form>
      )}
    </ModalButton>
  );
}
