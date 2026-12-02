/**
 * Server-side parsing of the "Edit details" form: trims, clamps, checks links,
 * emails, dates and dropdown values against the same field list the form renders.
 */
import "server-only";
import { clampInt, fstr, normEmail, toHref } from "@/lib/format";
import { isYmd } from "@/lib/dates";
import { SIDES } from "@/lib/vocab";
import { leadFieldSpecs, type FieldSpec, type LeadFieldKey } from "./fields";
import type { Side } from "./side";

export type ParsedLead = Partial<Record<LeadFieldKey, string | number | null>>;

export function parseSide(v: FormDataEntryValue | null): Side | null {
  const s = typeof v === "string" ? v : "";
  return (SIDES as readonly string[]).includes(s) ? (s as Side) : null;
}

/** A positive int32 id from a form value or route param, else null. */
export function parseId(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(String(v ?? ""));
  return Number.isInteger(n) && n > 0 && n < 2_147_483_647 ? n : null;
}

function parseOne(f: FieldSpec, raw: FormDataEntryValue | null): { value: string | number | null } | { error: string } {
  const s = fstr(raw);
  switch (f.kind) {
    case "text":
      return { value: s.slice(0, f.max ?? 200) };
    case "textarea":
      return { value: (typeof raw === "string" ? raw.replace(/\r\n/g, "\n").trim() : "").slice(0, f.max ?? 5000) };
    case "link": {
      if (!s) return { value: "" };
      const href = toHref(s);
      if (!href) return { error: `${f.label} doesn't look like a link.` };
      return { value: href.slice(0, 1000) };
    }
    case "email": {
      if (!s) return { value: "" };
      const e = normEmail(s);
      if (!e) return { error: `${f.label} doesn't look like an email address.` };
      return { value: e.slice(0, 254) };
    }
    case "date":
      if (!s) return { value: null };
      return isYmd(s) ? { value: s } : { error: `${f.label} isn't a valid date.` };
    case "score":
      return { value: clampInt(s, 0, 3, 0) };
    case "select": {
      if (f.dynamic) return { value: s.slice(0, f.max ?? 120) };
      const ok = f.options?.includes(s);
      if (f.key === "emailStatus") return { value: ok ? s : "None" };
      return { value: ok ? s : "" };
    }
  }
}

/** Parse the Edit details form. Returns the fields, or the first problem. */
export function parseLeadForm(fd: FormData): { ok: true; values: ParsedLead } | { ok: false; error: string } {
  const values: ParsedLead = {};
  for (const f of leadFieldSpecs()) {
    const r = parseOne(f, fd.get(f.key));
    if ("error" in r) return { ok: false, error: r.error };
    values[f.key] = r.value;
  }
  return { ok: true, values };
}

/** Labels of the fields whose value changed (for the "edit" timeline entry). */
export function changedFields(before: Record<string, unknown>, after: ParsedLead): { keys: LeadFieldKey[]; labels: string[] } {
  const norm = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  const keys: LeadFieldKey[] = [];
  const labels: string[] = [];
  for (const f of leadFieldSpecs()) {
    if (!(f.key in after)) continue;
    if (norm(before[f.key]) !== norm(after[f.key])) {
      keys.push(f.key);
      labels.push(f.label);
    }
  }
  return { keys, labels };
}
