import clsx from "clsx";
import type { ComponentProps, ReactNode } from "react";

/**
 * Cards. Plain cards (thin outline, 14px corners) for everything. `sticker`
 * (ink outline + hard shadow, the platform's signature) only for the single
 * thing on a page that matters most, so pages stay calm.
 */
export function Card({
  sticker = false,
  className,
  ...props
}: ComponentProps<"div"> & { sticker?: boolean }) {
  return (
    <div
      className={clsx(
        "rounded-[14px] bg-paper",
        sticker ? "border-2 border-ink shadow-[var(--shadow-sticker)]" : "border border-line",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx("flex flex-wrap items-center justify-between gap-3 px-5 pt-4 pb-3", className)}>
      <div className="min-w-0">
        <h2 className="font-display text-[16.5px] font-semibold tracking-[-0.01em] text-ink">{title}</h2>
        {description ? <p className="mt-0.5 text-[13px] text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function CardBody({ className, ...props }: ComponentProps<"div">) {
  return <div className={clsx("px-5 pb-5", className)} {...props} />;
}
