"use client";

/**
 * Weekly review: every Sunday evening, drop all of the
 * week's analytics here in one go: screenshots (LinkedIn, Instagram, X; posts
 * and account pages) and the platforms' own exports
 * (Excel .xlsx or .xls, CSV, PDF). Each file is read by Claude and filed: the
 * post is matched on the content calendar (or added as posted on its day) and
 * its numbers saved, so the calendar and the Inbound dashboard update by
 * themselves. One export can fill in many posts at once.
 *
 * Images are shrunk to a JPG in the browser first (that also turns GIF and,
 * in Safari, HEIC photos into something Claude can read). Other files go up
 * as they are, up to 4 MB each.
 *
 * If Claude can't read right now (not connected, or over its spending limit),
 * the page says so up front (`blocked`) instead of offering an upload that
 * can only fail; if that happens mid-batch, the batch stops and the unread
 * files stay here to try again.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, CircleAlert, FileSpreadsheet, FileText, Loader2, Upload, X } from "lucide-react";
import clsx from "clsx";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui";
import { fileWeeklyFileAction, weeklyReviewDoneAction } from "./actions";
import { shrink } from "./shot-picker";

/** The same limit as the server (MAX_UPLOAD_BYTES in weekly-review.ts): Vercel turns away anything over 4.5 MB. */
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_FILES = 40;

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|heic|heif)$/i;
const SHEET_EXT = /\.(xlsx|xls|csv)$/i;
const PDF_EXT = /\.pdf$/i;
const SHEET_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/csv",
  "application/csv",
  "text/comma-separated-values",
]);

/** What the file picker offers (extensions for desktops, types for phones). */
const ACCEPT = [
  ".png,.jpg,.jpeg,.webp,.gif,.heic,.heif,.xlsx,.xls,.csv,.pdf",
  "image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif",
  [...SHEET_TYPES].join(","),
  "application/pdf",
].join(",");

type Kind = "image" | "sheet" | "pdf";
type Item = { id: string; file: File; kind: Kind; url?: string };
type Row = { name: string; state: "waiting" | "working" | "ok" | "failed"; line?: string; details?: string[] };

function kindOf(f: File): Kind | null {
  if (f.type.startsWith("image/") || IMAGE_EXT.test(f.name)) return "image";
  if (PDF_EXT.test(f.name) || f.type === "application/pdf") return "pdf";
  if (SHEET_EXT.test(f.name) || SHEET_TYPES.has(f.type)) return "sheet";
  return null;
}

function sizeText(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

let seq = 0;

export function WeeklyUpload({ compact = false, blocked = "" }: { compact?: boolean; blocked?: string }) {
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [stopped, setStopped] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const [drag, setDrag] = useState(false);
  const running = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(items);
  useEffect(() => {
    latest.current = items;
  }, [items]);
  const done = rows.length > 0 && !busy;

  const add = async (files: File[]) => {
    if (!files.length) return;
    setAdding(true);
    const issues: string[] = [];
    const out: Item[] = [];
    const room = Math.max(0, MAX_FILES - latest.current.length);
    if (files.length > room) issues.push(`Up to ${MAX_FILES} files at a time; the rest were left out.`);
    for (const f of files.slice(0, room)) {
      const kind = kindOf(f);
      const name = f.name || "file";
      if (!kind) {
        issues.push(`${name}: can't read this kind of file. Use screenshots, Excel (.xlsx or .xls), CSV or PDF.`);
        continue;
      }
      if (kind === "image") {
        try {
          const small = await shrink(f);
          out.push({ id: `f${++seq}`, file: small, kind, url: URL.createObjectURL(small) });
        } catch {
          issues.push(
            /\.(heic|heif)$/i.test(name) || /hei[cf]/i.test(f.type)
              ? `${name}: this browser can't open HEIC photos. Upload it from Safari (iPhone or Mac), or save it as JPG first.`
              : `${name}: couldn't open this image. Use a PNG or JPG screenshot.`,
          );
        }
        continue;
      }
      if (f.size > MAX_FILE_BYTES) {
        issues.push(`${name} is ${sizeText(f.size)}; the limit is 4 MB. Export a shorter date range, or take screenshots instead.`);
        continue;
      }
      if (f.size === 0) {
        issues.push(`${name} is empty.`);
        continue;
      }
      out.push({ id: `f${++seq}`, file: f, kind });
    }
    setProblems(issues);
    if (out.length) setItems([...latest.current, ...out]);
    setAdding(false);
  };

  // Paste a screenshot anywhere while the drop zone is on screen.
  useEffect(() => {
    if (blocked || busy || rows.length) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.items ?? [])
        .filter((i) => i.kind === "file")
        .map((i) => i.getAsFile())
        .filter((f): f is File => Boolean(f));
      if (files.length) {
        e.preventDefault();
        void add(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [blocked, busy, rows.length]);

  if (blocked) {
    return (
      <Notice tone="warn" title="Claude can't read uploads right now">
        {blocked} Until then, type the numbers in by hand: account numbers with &ldquo;Type account numbers in&rdquo;, a post&apos;s numbers by
        opening it on the content calendar.
      </Notice>
    );
  }

  const remove = (it: Item) => {
    if (it.url) URL.revokeObjectURL(it.url);
    setItems(items.filter((x) => x !== it));
  };

  const run = async () => {
    if (running.current || !items.length) return;
    running.current = true;
    setBusy(true);
    setStopped("");
    setProblems([]);
    const batch = items;
    const list: Row[] = batch.map((s) => ({ name: s.file.name, state: "waiting" }));
    setRows([...list]);
    let reason = "";
    for (let i = 0; i < batch.length; i++) {
      if (reason) {
        list[i] = { ...list[i], line: `${batch[i].file.name}: not read yet.` };
        continue;
      }
      list[i] = { ...list[i], state: "working" };
      setRows([...list]);
      const fd = new FormData();
      fd.set("file", batch[i].file);
      try {
        const res = await fileWeeklyFileAction(fd);
        list[i] = { ...list[i], state: res.ok ? "ok" : "failed", line: res.line, details: res.details };
        if (!res.ok && res.blocked) reason = res.line.replace(/^[^:]*:\s*/, "");
      } catch {
        list[i] = { ...list[i], state: "failed", line: `${batch[i].file.name}: upload failed. Try it again.` };
      }
      setRows([...list]);
    }
    setRows([...list]);
    // Keep whatever wasn't filed, so "Try again" picks up where this left off.
    setItems(batch.filter((_, i) => list[i].state !== "ok"));
    setStopped(reason);
    if (list.some((r) => r.state === "ok")) await weeklyReviewDoneAction();
    setBusy(false);
    running.current = false;
    router.refresh();
  };

  const startOver = () => {
    for (const it of items) if (it.url) URL.revokeObjectURL(it.url);
    setRows([]);
    setItems([]);
    setStopped("");
    setProblems([]);
  };

  const okCount = rows.filter((r) => r.state === "ok").length;
  const summary = !okCount
    ? "Nothing was filed."
    : okCount === rows.length
      ? `Filed all ${rows.length}. The calendar and dashboard are updated.`
      : `Filed ${okCount} of ${rows.length}. The calendar and dashboard are updated.`;
  const exports = items.filter((it) => it.kind !== "image").length;

  return (
    <div className={clsx(!compact && "space-y-3")}>
      {!busy && !done ? (
        <>
          <button
            type="button"
            disabled={adding}
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              void add(Array.from(e.dataTransfer.files));
            }}
            className={clsx(
              "flex w-full flex-col items-center justify-center gap-1.5 rounded-[12px] border-2 border-dashed px-4 text-center text-[13.5px] text-ink-2 transition-colors disabled:opacity-60",
              compact ? "py-5" : "py-8",
              drag ? "border-brand-ui bg-brand-soft/50" : "border-line bg-cream/40 hover:border-ink",
            )}
          >
            {adding ? <Loader2 size={compact ? 22 : 26} className="animate-spin text-muted" aria-hidden /> : <Upload size={compact ? 22 : 26} className="text-muted" aria-hidden />}
            <span className="font-medium text-ink">Drop all of this week&apos;s screenshots and exports here (or paste, or click)</span>
            <span className="text-[12.5px] text-muted">
              Screenshots (PNG, JPG, WebP, GIF, HEIC), Excel (.xlsx, .xls), CSV or PDF. Several at once, up to {MAX_FILES}, 4 MB each.
            </span>
          </button>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            multiple
            className="hidden"
            onChange={(e) => {
              void add(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          {problems.length ? (
            <ul className="mt-2 space-y-0.5 text-[13px] text-bad" aria-live="polite">
              {problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          ) : null}
          {items.length ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {items.map((it) => (
                <div key={it.id} className="relative">
                  {it.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={it.url} alt={it.file.name} className="h-20 w-20 rounded-[10px] border border-line object-cover" />
                  ) : (
                    <div className="flex h-20 w-[136px] flex-col justify-between rounded-[10px] border border-line bg-paper p-2" title={it.file.name}>
                      {it.kind === "pdf" ? <FileText size={20} className="text-brand-text" aria-hidden /> : <FileSpreadsheet size={20} className="text-brand-text" aria-hidden />}
                      <span className="min-w-0">
                        <span className="block truncate text-[12px] font-medium text-ink">{it.file.name}</span>
                        <span className="block text-[11.5px] text-muted">{sizeText(it.file.size)}</span>
                      </span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => remove(it)}
                    className="absolute -top-2 -right-2 rounded-full border border-line bg-paper p-0.5 text-muted hover:text-ink"
                    aria-label={`Remove ${it.file.name}`}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          {items.length ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[13px] text-muted">
                {items.length} file{items.length === 1 ? "" : "s"} ready. Claude reads each one: about 5 seconds a screenshot
                {exports ? ", up to a minute for a big export" : ""}.
              </p>
              <Button onClick={run}>Read and file {items.length}</Button>
            </div>
          ) : null}
        </>
      ) : null}
      {stopped ? (
        <Notice tone="warn" title="Claude couldn't read the files" className="mt-3">
          {stopped} Your files weren&apos;t saved; they&apos;re still here to try again later.
        </Notice>
      ) : null}
      {rows.length ? (
        <div className="mt-3 rounded-[12px] border border-line bg-paper">
          <ul className="max-h-[320px] divide-y divide-line/70 overflow-y-auto" aria-live="polite">
            {rows.map((r, i) => (
              <li key={i} className="flex items-start gap-2.5 px-3.5 py-2 text-[13px]">
                {r.state === "working" ? (
                  <Loader2 size={16} className="mt-0.5 shrink-0 animate-spin text-brand-text" aria-hidden />
                ) : r.state === "ok" ? (
                  <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" aria-hidden />
                ) : r.state === "failed" ? (
                  <CircleAlert size={16} className="mt-0.5 shrink-0 text-bad" aria-hidden />
                ) : (
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-line" aria-hidden />
                )}
                <span className="min-w-0 break-words">
                  <span className={clsx(r.state === "waiting" && "text-muted")}>{r.line ?? r.name}</span>
                  {r.details?.length ? (
                    <span className="mt-0.5 block space-y-0.5 text-[12.5px] text-muted">
                      {r.details.map((d, k) => (
                        <span key={k} className="block">
                          {d}
                        </span>
                      ))}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
          {done ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-3.5 py-2.5">
              <p className="text-[13px] font-medium">{summary}</p>
              <div className="flex flex-wrap gap-2">
                {items.length ? (
                  <Button variant="outline" size="sm" onClick={run}>
                    Try {items.length === 1 ? "it" : `the ${items.length}`} again
                  </Button>
                ) : null}
                <Button variant={items.length ? "ghost" : "outline"} size="sm" onClick={startOver}>
                  {items.length ? "Start over" : "Upload more"}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
