"use client";

/**
 * "Add by hand" on Reach out → Sent: someone reached outside the GTM engine,
 * so nobody pitches them twice. (The never-email list has its own page,
 * /leads/never-email, linked from the same toolbar.)
 */
import { Button, ChoiceChips, Field, Input, ModalButton } from "@/components/ui";
import { REACH_OUT_METHODS } from "@/lib/reach-out-shared";
import { ActionForm } from "./action-form";
import { addContacted } from "./actions";

export function AddContactButton() {
  return (
    <ModalButton label="Add by hand" title="Add someone you reached" description="For people reached outside the GTM engine, so nobody pitches them twice." variant="outline">
      {() => (
        <ActionForm action={addContacted} resetOnSuccess pendingText="Adding…">
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Company" htmlFor="ac-company">
                <Input id="ac-company" name="company" maxLength={200} autoFocus />
              </Field>
              <Field label="Person" htmlFor="ac-person">
                <Input id="ac-person" name="person" maxLength={200} />
              </Field>
            </div>
            <Field label="Email (if you have it)" htmlFor="ac-email">
              <Input id="ac-email" name="email" type="email" maxLength={200} />
            </Field>
            <Field label="How you reached them">
              <ChoiceChips name="channel" options={REACH_OUT_METHODS} defaultValue="LinkedIn DM" required />
            </Field>
            <Button type="submit">Add</Button>
          </div>
        </ActionForm>
      )}
    </ModalButton>
  );
}
