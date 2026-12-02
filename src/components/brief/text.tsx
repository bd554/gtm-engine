import Link from "next/link";
import clsx from "clsx";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { buttonClass } from "@/components/ui";

/**
 * Markdown-light text: blank lines split paragraphs, and lines starting with
 * "- " (or "* ") become a bulleted list. Nothing else is interpreted.
 */
export function RichText({ text, className }: { text: string; className?: string }) {
  const blocks: ({ kind: "p"; lines: string[] } | { kind: "ul"; items: string[] })[] = [];
  for (const raw of (text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    const last = blocks[blocks.length - 1];
    if (!line) {
      blocks.push({ kind: "p", lines: [] });
      continue;
    }
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      if (last?.kind === "ul") last.items.push(bullet[1]);
      else blocks.push({ kind: "ul", items: [bullet[1]] });
    } else if (last?.kind === "p") {
      last.lines.push(line);
    } else {
      blocks.push({ kind: "p", lines: [line] });
    }
  }
  return (
    <div className={clsx("space-y-3 text-[14.5px] leading-relaxed text-ink-2", className)}>
      {blocks.map((b, i) =>
        b.kind === "ul" ? (
          <ul key={i} className="space-y-1.5 pl-1">
            {b.items.map((it, j) => (
              <li key={j} className="flex gap-2.5">
                <span aria-hidden className="mt-[0.6em] h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
                <span>{it}</span>
              </li>
            ))}
          </ul>
        ) : b.lines.length ? (
          <p key={i}>{b.lines.join(" ")}</p>
        ) : null,
      )}
    </div>
  );
}

/** Prev / next page links for long lists (?page=N, other filters kept). */
export function Pager({
  page,
  pageSize,
  total,
  basePath,
  params,
}: {
  page: number;
  pageSize: number;
  total: number;
  basePath: string;
  params?: Record<string, string | undefined>;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const href = (p: number) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) if (v) q.set(k, v);
    if (p > 1) q.set("page", String(p));
    const s = q.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  return (
    <nav className="mt-5 flex items-center justify-between gap-3" aria-label="Pages">
      {page > 1 ? (
        <Link href={href(page - 1)} className={buttonClass("outline", "sm")}>
          <ChevronLeft size={15} aria-hidden /> Newer
        </Link>
      ) : (
        <span />
      )}
      <span className="text-[13px] text-muted tabular-nums">
        Page {page} of {pages}
      </span>
      {page < pages ? (
        <Link href={href(page + 1)} className={buttonClass("outline", "sm")}>
          Older <ChevronRight size={15} aria-hidden />
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

/** First value of a search param. */
export function one(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
}
