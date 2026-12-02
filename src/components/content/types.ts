/** Shapes passed between the content server actions, pages and client components. */

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

export type UploadResult =
  | {
      ok: true;
      screenshotId: number;
      /** "done": Claude read it; "failed": Claude tried and couldn't; "skipped": Claude isn't connected */
      extraction: "done" | "failed" | "skipped";
      error?: string;
      /** Numbers Claude read (null = not on screen). Empty when skipped or failed. */
      values: Record<string, number | null>;
      platform?: string;
      notes?: string;
    }
  | { ok: false; error: string };

/** "Post as" on the calendar: yourself or the company. */
export type PostAs = "me" | "company";

/** One post on the calendar, ready for the client (dates already in IST). */
export type CalPost = {
  id: number;
  hook: string;
  body: string;
  postType: string;
  format: string;
  link: string;
  /** The IST day it sits on, "YYYY-MM-DD" */
  day: string;
  /** "10:00 am", or "" */
  time: string;
  state: "planned" | "posted";
  /** "linkedin" | "instagram" | "x", or "" without an account */
  platform: string;
  /** Whose post it is: "Sam", the company name, "Priya" */
  who: string;
  /** "me" / "company" when the viewer may change who posts it; "" for a teammate's post */
  postAs: PostAs | "";
  /** Who put it on the calendar: "you", "Priya", or "" when nobody is on record */
  addedBy: string;
  /** "26 Nov" */
  addedOn: string;
  /** "2 h ago by Priya" when it was changed after it was added, else "" */
  changed: string;
  /** Latest numbers, posted posts only */
  numbers: Record<string, number | null> | null;
  /** "26 Nov", when the latest numbers were taken */
  numbersAt: string;
  /** Screenshot the latest numbers came from */
  screenshotId: number | null;
};

/** One idea in the notepad. */
export type IdeaItem = {
  id: number;
  text: string;
  /** "26 Nov" */
  added: string;
  /** Who wrote it: "you", "Priya", or "" when nobody is on record */
  by: string;
  postAs: PostAs | "";
  platform: string;
};
