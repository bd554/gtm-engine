import { Field, FormGrid, Input, Select, Textarea } from "@/components/ui";
import { FIT_OPTIONS, INTENT_OPTIONS } from "@/lib/score-words";
import { groupFields, leadFieldSpecs, type FieldSpec } from "./fields";

export type LeadFormValues = Partial<Record<string, string>>;

/** Add a value that isn't in a database-backed list (so editing never drops it). */
function withCurrent(options: string[], current: string): string[] {
  return current && !options.includes(current) ? [current, ...options] : options;
}

function Control({ f, id, value, sourceOptions }: { f: FieldSpec; id: string; value: string; sourceOptions: string[] }) {
  switch (f.kind) {
    case "textarea":
      return <Textarea id={id} name={f.key} rows={f.key === "signalText" ? 4 : 3} defaultValue={value} maxLength={f.max} />;
    case "date":
      return <Input id={id} name={f.key} type="date" defaultValue={value} />;
    case "email":
      return <Input id={id} name={f.key} type="email" autoComplete="off" defaultValue={value} placeholder={f.placeholder} />;
    case "link":
      return <Input id={id} name={f.key} inputMode="url" autoComplete="off" defaultValue={value} placeholder={f.placeholder ?? "https://"} />;
    case "score":
      return <Select id={id} name={f.key} options={f.key === "fit" ? FIT_OPTIONS : INTENT_OPTIONS} defaultValue={value || "0"} />;
    case "select": {
      if (f.dynamic) return <Select id={id} name={f.key} options={withCurrent(sourceOptions, value)} placeholder="–" defaultValue={value} />;
      if (f.key === "emailStatus") return <Select id={id} name={f.key} options={f.options ?? []} defaultValue={value || "None"} />;
      return <Select id={id} name={f.key} options={f.options ?? []} placeholder="–" defaultValue={value} />;
    }
    default:
      return <Input id={id} name={f.key} defaultValue={value} maxLength={f.max} placeholder={f.placeholder} />;
  }
}

/** Every editable field of a lead, in a few small groups ("Edit details" on the lead page). */
export function LeadFields({ values = {}, sourceOptions, idPrefix = "lead" }: { values?: LeadFormValues; sourceOptions: string[]; idPrefix?: string }) {
  const groups = groupFields(leadFieldSpecs());
  return (
    <div className="space-y-6">
      {groups.map((g) => (
        <fieldset key={g.group} className="min-w-0">
          <legend className="mb-3 font-display text-[15px] font-semibold text-ink">{g.group}</legend>
          <FormGrid cols={3}>
            {g.fields.map((f) => {
              const id = `${idPrefix}-${f.key}`;
              return (
                <Field key={f.key} label={f.label} hint={f.hint} htmlFor={id} className={f.wide ? "sm:col-span-full" : undefined}>
                  <Control f={f} id={id} value={values[f.key] ?? ""} sourceOptions={sourceOptions} />
                </Field>
              );
            })}
          </FormGrid>
        </fieldset>
      ))}
    </div>
  );
}
