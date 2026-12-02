"use client";

/**
 * "Add person": found someone to network with later?
 * Screenshot their profile or post; Claude reads who they are, why to connect
 * and drafts a short note. They land in Networking under "To connect".
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Field, Textarea } from "@/components/ui/form";
import { Notice } from "@/components/ui/page";
import type { PersonIntakeResult } from "@/lib/intake";
import { addPersonFromShotsAction } from "./actions";
import { ShotPicker, type Shot } from "./shot-picker";

export function AddPersonButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus size={16} aria-hidden />
        Add person
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Add a person" description="Drop a screenshot of their profile or a post of theirs. Claude adds them with why to connect and a short note.">
        <AddPersonForm onDone={() => setOpen(false)} />
      </Modal>
    </>
  );
}

function AddPersonForm({ onDone }: { onDone: () => void }) {
  const router = useRouter();
  const [shots, setShots] = useState<Shot[]>([]);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<PersonIntakeResult | null>(null);
  const [pending, start] = useTransition();

  if (pending) {
    return (
      <div className="flex flex-col items-center gap-2 py-10 text-center">
        <Loader2 className="animate-spin text-brand-text" size={26} aria-hidden />
        <p className="font-medium">Reading the screenshot…</p>
      </div>
    );
  }

  if (result) {
    return (
      <div className="space-y-4">
        {result.ok ? (
          <Notice tone={result.existed ? "info" : "ok"} title={result.existed ? `${result.name} is already on your list` : `Added ${result.name}`}>
            {result.existed ? "Nothing changed." : "They're under To connect in Networking, with a note you can copy."}
          </Notice>
        ) : (
          <Notice tone="bad" title="Couldn't add them">
            {result.message}
          </Notice>
        )}
        <div className="flex gap-2">
          <Button onClick={onDone}>Done</Button>
          <Button
            variant="ghost"
            onClick={() => {
              setShots([]);
              setNote("");
              setResult(null);
            }}
          >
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
        start(async () => {
          const fd = new FormData();
          for (const s of shots) fd.append("images", s.file);
          fd.set("note", note);
          setResult(await addPersonFromShotsAction(fd));
          router.refresh();
        });
      }}
    >
      <ShotPicker shots={shots} onChange={setShots} max={3} />
      <Field label="Why them? (optional)" htmlFor="person-note">
        <Textarea id="person-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Runs a growing clinic chain, could need payroll help soon" />
      </Field>
      <div className="flex">
        <Button type="submit" disabled={!shots.length}>
          Add person
        </Button>
      </div>
    </form>
  );
}
