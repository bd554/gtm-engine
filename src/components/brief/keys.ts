/**
 * Small pure helpers shared by the brief and Networking (safe on server and
 * client).
 */

/**
 * Founder dedupe key: the lower-cased LinkedIn URL without query or trailing
 * slash, else "name|company" lower-cased.
 */
export function founderKey(f: { linkedinUrl?: string | null; name: string; company?: string | null }): string {
  const url = (f.linkedinUrl ?? "").trim().toLowerCase().split(/[?#]/)[0].replace(/\/+$/, "");
  if (url) return url;
  return `${f.name.trim().toLowerCase()}|${(f.company ?? "").trim().toLowerCase()}`;
}

/** The video id of a youtube.com/watch?v= or youtu.be link, else "". */
export function youtubeId(raw: string | null | undefined): string {
  try {
    const u = new URL((raw ?? "").trim());
    const host = u.hostname.replace(/^(www\.|m\.)/, "");
    let id = "";
    if (host === "youtube.com" && u.pathname === "/watch") id = u.searchParams.get("v") ?? "";
    else if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0] ?? "";
    return /^[\w-]{6,20}$/.test(id) ? id : "";
  } catch {
    return "";
  }
}

export function youtubeThumb(raw: string | null | undefined): string {
  const id = youtubeId(raw);
  return id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : "";
}

/** "suggested" → "Suggested" */
export function statusLabel(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** Only http(s) links are rendered as links (brief JSON comes from outside). */
export function safeHref(raw: string | null | undefined): string {
  const v = (raw ?? "").trim();
  return /^https?:\/\//i.test(v) ? v : "";
}

/** First name for greetings: the user's name, else the email's first part. */
export function firstName(name: string | null | undefined, email: string): string {
  const n = (name ?? "").trim().split(/\s+/)[0];
  if (n) return n;
  const local = email.split("@")[0]?.split(/[._-]/)[0] ?? "";
  return local ? local.charAt(0).toUpperCase() + local.slice(1) : "there";
}
