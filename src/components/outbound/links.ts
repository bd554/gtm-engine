/** Link helpers shared by the outbound pages. */

/** The lead's page (both sides live under /leads). `side` is kept for older callers. */
export function leadHref(_side: string, leadId: number | null | undefined): string | null {
  if (!leadId) return null;
  return `/leads/${leadId}`;
}

/** Build a query string from filters, dropping empty values. */
export function qs(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/** One search param as a trimmed string (first value if repeated). */
export function param(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v ?? "").trim();
}
