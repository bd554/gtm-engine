"use client";

/**
 * "Type account numbers in" on the Inbound dashboard: one account's followers (and
 * optionally views, search appearances, impressions) for one week, for when
 * a screenshot was misread or missing.
 */
import { useRef, useState, useTransition, type FormEvent } from "react";
import { Keyboard } from "lucide-react";
import { Button, ChoiceChips, Field, Input, ModalButton, Notice } from "@/components/ui";
import { saveAccountNumbers } from "@/app/(app)/inbound/actions";
import { Disclosure, NETWORK_ERROR, PLATFORM_OPTIONS, POST_AS_OPTIONS, useFocusOnOpen } from "./plan-forms";

const MORE = [
  { key: "profileViews", label: "Profile views" },
  { key: "searchAppearances", label: "Search appearances" },
  { key: "impressionsWeek", label: "Impressions that week" },
];

export function AccountNumbersButton({ today }: { today: string }) {
  return (
    <ModalButton
      label="Type account numbers in"
      title="Account numbers"
      description="One account, one week. A week that already has numbers is updated; blank fields keep what's there."
      variant="outline"
      size="sm"
      icon={<Keyboard className="h-3.5 w-3.5" aria-hidden />}
    >
      {(close) => <AccountNumbersForm today={today} onDone={close} />}
    </ModalButton>
  );
}

function AccountNumbersForm({ today, onDone }: { today: string; onDone: () => void }) {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const followers = useRef<HTMLInputElement>(null);
  useFocusOnOpen(followers);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const fd = new FormData(e.currentTarget);
    setError("");
    start(async () => {
      try {
        const r = await saveAccountNumbers(fd);
        if (r.ok) onDone();
        else setError(r.error);
      } catch {
        setError(NETWORK_ERROR);
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {error ? <Notice tone="bad">{error}</Notice> : null}
      <Field label="Whose account">
        <ChoiceChips name="postAs" options={POST_AS_OPTIONS} defaultValue="me" required />
      </Field>
      <Field label="Platform">
        <ChoiceChips name="platform" options={PLATFORM_OPTIONS} defaultValue="linkedin" required />
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Followers" htmlFor="acc-followers">
          <Input ref={followers} id="acc-followers" name="followers" inputMode="numeric" autoComplete="off" placeholder="–" />
        </Field>
        <Field label="Any day in the week" htmlFor="acc-week">
          <Input id="acc-week" name="week" type="date" required defaultValue={today} max={today} />
        </Field>
      </div>
      <Disclosure title="More" hint="profile views, search, impressions">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {MORE.map((f) => (
            <Field key={f.key} label={f.label} htmlFor={`acc-${f.key}`}>
              <Input id={`acc-${f.key}`} name={f.key} inputMode="numeric" autoComplete="off" placeholder="–" />
            </Field>
          ))}
        </div>
      </Disclosure>
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save numbers"}
      </Button>
    </form>
  );
}
