"use client";

/**
 * The Accounts page pop-ups: "Add account" (platform and whose; name, handle
 * and link optional) and "Edit" on one account. Both stay open with the error
 * if something is wrong, and close once saved.
 */
import { useState, useTransition, type FormEvent } from "react";
import { Pencil } from "lucide-react";
import { Button, Checkbox, ChoiceChips, Field, Input, Modal, ModalButton, Notice } from "@/components/ui";
import { business } from "@/config/business";
import { addAccount, updateAccount } from "@/app/(app)/content/accounts/actions";
import { Disclosure, NETWORK_ERROR, PLATFORM_OPTIONS, POST_AS_OPTIONS } from "./plan-forms";
import type { ActionResult } from "./types";

function useSave(action: (fd: FormData) => Promise<ActionResult>, onSaved: () => void) {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget);
    setError("");
    start(async () => {
      try {
        const r = await action(fd);
        if (r.ok) onSaved();
        else setError(r.error);
      } catch {
        setError(NETWORK_ERROR);
      }
    });
  }
  return { error, pending, submit };
}

export function AddAccountButton() {
  return (
    <ModalButton label="Add account" title="Add an account" description={`One of yours, or one of ${business.company.name}'s.`}>
      {(close) => <AddAccountForm onSaved={close} />}
    </ModalButton>
  );
}

function AddAccountForm({ onSaved }: { onSaved: () => void }) {
  const { error, pending, submit } = useSave(addAccount, onSaved);
  return (
    <form onSubmit={submit} className="space-y-4">
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <Field label="Platform">
        <ChoiceChips name="platform" options={PLATFORM_OPTIONS} defaultValue="linkedin" required />
      </Field>
      <Field label="Whose">
        <ChoiceChips name="postAs" options={POST_AS_OPTIONS} defaultValue="me" required />
      </Field>
      <Disclosure title="More" hint="handle, profile link, name">
        <div className="space-y-3">
          <Field label="Handle" htmlFor="new-handle" hint="The weekly review uses it to match screenshots to this account.">
            <Input id="new-handle" name="handle" maxLength={80} placeholder="without the @" autoComplete="off" />
          </Field>
          <Field label="Profile link" htmlFor="new-url">
            <Input id="new-url" name="url" type="text" inputMode="url" maxLength={300} placeholder="https://" autoComplete="off" />
          </Field>
          <Field label="Name" htmlFor="new-label" hint="Left blank, it's like “Sam on LinkedIn”.">
            <Input id="new-label" name="label" maxLength={80} autoComplete="off" />
          </Field>
        </div>
      </Disclosure>
      <Button type="submit" disabled={pending}>
        {pending ? "Adding…" : "Add account"}
      </Button>
    </form>
  );
}

export type EditableAccount = { id: number; label: string; handle: string; url: string; active: boolean };

export function EditAccountButton({ account }: { account: EditableAccount }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" aria-label={`Edit ${account.label}`} onClick={() => setOpen(true)}>
        <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Edit ${account.label}`}>
        <EditAccountForm account={account} onSaved={() => setOpen(false)} />
      </Modal>
    </>
  );
}

function EditAccountForm({ account, onSaved }: { account: EditableAccount; onSaved: () => void }) {
  const { error, pending, submit } = useSave(updateAccount, onSaved);
  const id = `acc-${account.id}`;
  return (
    <form onSubmit={submit} className="space-y-4">
      <input type="hidden" name="id" value={account.id} />
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <Field label="Handle" htmlFor={`${id}-handle`} hint="The weekly review uses it to match screenshots to this account.">
        <Input id={`${id}-handle`} name="handle" defaultValue={account.handle} maxLength={80} placeholder="without the @" autoComplete="off" />
      </Field>
      <Field label="Profile link" htmlFor={`${id}-url`}>
        <Input id={`${id}-url`} name="url" type="text" inputMode="url" defaultValue={account.url} maxLength={300} placeholder="https://" autoComplete="off" />
      </Field>
      <Disclosure title="More" hint="name, still in use">
        <div className="space-y-2">
          <Field label="Name" htmlFor={`${id}-label`}>
            <Input id={`${id}-label`} name="label" defaultValue={account.label} maxLength={80} autoComplete="off" />
          </Field>
          <Checkbox name="active" defaultChecked={account.active} label="We still post from it" />
        </div>
      </Disclosure>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
