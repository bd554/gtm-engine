/**
 * Who's on a lead (collaboration): one teammate owns each lead
 * so three people don't chase the same one. Set by hand, or claimed by the
 * first person who moves it on, reaches out or sends an email.
 */
import { Avatar } from "@/components/ui/avatar";
import { SubmitButton } from "@/components/ui";
import type { Teammate } from "@/lib/people";
import { AutoSubmitSelect } from "./auto-submit";
import { setOwnerAction } from "./reach-actions";

export type OwnerMap = Map<number, Teammate>;

export function ownerMap(team: Teammate[]): OwnerMap {
  return new Map(team.map((t) => [t.id, t]));
}

/** Avatar and first name, or a quiet "Nobody yet". */
export function OwnerChip({ owner, compact = false, empty = "Nobody yet" }: { owner: Teammate | null | undefined; compact?: boolean; empty?: string }) {
  if (!owner) return <span className="text-[12.5px] whitespace-nowrap text-muted">{compact ? "" : empty}</span>;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <Avatar name={owner.first} size="sm" title={`${owner.first} is on it`} />
      {compact ? null : <span className="text-[13px] text-ink-2">{owner.first}</span>}
    </span>
  );
}

/** On the lead page: who's on it, change it, or take it. */
export function OwnerPicker({ leadId, ownerId, team, meId, canEdit }: { leadId: number; ownerId: number | null; team: Teammate[]; meId: number; canEdit: boolean }) {
  const owner = ownerId ? team.find((t) => t.id === ownerId) : undefined;
  if (!canEdit) return <OwnerChip owner={owner} />;
  const options = [{ value: "", label: "Nobody yet" }, ...team.map((t) => ({ value: String(t.id), label: t.id === meId ? "Me" : t.label }))];
  return (
    <div className="flex items-center gap-2">
      <Avatar name={owner?.first ?? ""} />
      <AutoSubmitSelect
        key={ownerId ?? "none"}
        action={setOwnerAction}
        hidden={{ leadId }}
        name="owner"
        options={options}
        defaultValue={ownerId ? String(ownerId) : ""}
        label="Who's on it"
        savedText="Owner saved"
        className="min-w-0 flex-1"
      />
      {ownerId !== meId ? (
        <form action={setOwnerAction}>
          <input type="hidden" name="leadId" value={leadId} />
          <input type="hidden" name="owner" value="me" />
          <SubmitButton variant="outline" pendingText="…">
            Take it
          </SubmitButton>
        </form>
      ) : null}
    </div>
  );
}
