/**
 * "Add person" saves who added someone at the start of their notes:
 * "Added from a screenshot by Sam: runs a 60-person clinic chain".
 * Networking shows that as "Added by Sam from a screenshot" and the rest as
 * the team's notes, and puts the line back when the notes are saved, so the
 * stored text keeps its shape (pure, safe on server and client).
 */
const ADDED = /^Added from a screenshot by ([^:\n]{1,120}?)(?::[ \t]*|[ \t]*\n|$)/;

export function splitNotes(notes: string): { addedBy: string; text: string } {
  const m = ADDED.exec(notes ?? "");
  if (!m) return { addedBy: "", text: (notes ?? "").trim() };
  return { addedBy: m[1].trim(), text: notes.slice(m[0].length).trim() };
}

export function joinNotes(addedBy: string, text: string): string {
  return addedBy ? `Added from a screenshot by ${addedBy}${text ? `: ${text}` : ""}` : text;
}

/** A name that can sit in the "Added from a screenshot by …" line. */
export function validAddedBy(v: string): boolean {
  return v.length > 0 && v.length <= 120 && !/[:\n]/.test(v);
}
