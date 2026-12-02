/** Shared result shapes for the outbound pages' server actions (types only, safe on server and client). */
import type { SendOutcome } from "@/lib/outreach";

export type ActionResult = { ok: boolean; message: string } | null;

export type DraftValues = { toEmail: string; subject: string; body: string };

export type SaveDraftResult = {
  ok: boolean;
  message: string;
  saved?: DraftValues;
  /** Someone else changed the draft since it was opened: their version. */
  conflict?: boolean;
  current?: DraftValues;
  /** The draft was sent, skipped or deleted meanwhile. */
  gone?: boolean;
} | null;

export type SendState = { at: number; message?: string; results: SendOutcome[] } | null;

/** "Open in Gmail": the email as it goes out, or why it can't (same shapes as saving). */
export type GmailOpenResult =
  | {
      ok: true;
      /** "draft": written into their connected Gmail, `url` opens it. "paste": copy it and open a new Gmail email. */
      mode: "draft" | "paste";
      url?: string;
      /** Connected, but writing the draft failed (shown to them). */
      warning?: string;
      to: string;
      subject: string;
      html: string;
      text: string;
      account: string;
      saved?: DraftValues;
    }
  | { ok: false; message: string; conflict?: boolean; current?: DraftValues; gone?: boolean };
