import Link from "next/link";
import { Avatar } from "@/components/ui/avatar";
import { ShowMore } from "@/components/ui/show-more";
import { fmtAgo } from "@/lib/dates";
import type { ActivityItem } from "@/lib/activity";

/** "Who did what", newest first. Used on Today. */
export function ActivityList({
  items,
  now = new Date(),
}: {
  items: ActivityItem[];
  now?: Date;
}) {
  if (!items.length)
    return (
      <p className="py-4 text-[13.5px] text-muted">
        Nothing in the last 7 days yet.
      </p>
    );
  return (
    <div className="space-y-3.5">
      <ShowMore initial={6} noun="more" toggleClassName="-ml-3">
        {items.map((it) => {
          const line = (
            <>
              <span className="font-semibold text-ink">{it.who}</span>{" "}
              <span className="text-ink-2">{it.did}</span>
            </>
          );
          return (
            <div key={it.key} className="flex gap-3">
              <Avatar name={it.who} bot={it.bot} size="sm" className="mt-0.5" />
              <div className="min-w-0 flex-1 text-[13.5px] leading-snug">
                {it.href ? (
                  <Link href={it.href} className="hover:underline">
                    {line}
                  </Link>
                ) : (
                  line
                )}
                {it.quote ? (
                  <p className="mt-0.5 truncate text-[12.5px] text-muted">
                    “{it.quote}”
                  </p>
                ) : null}
                <p className="mt-0.5 text-[12px] text-muted">
                  {fmtAgo(it.at, now)}
                </p>
              </div>
            </div>
          );
        })}
      </ShowMore>
    </div>
  );
}
