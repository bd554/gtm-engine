import clsx from "clsx";
import type { ComponentProps } from "react";

/** Data table inside a card. Scrolls sideways on phones instead of squashing. */
export function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    <div className="table-scroll">
      <table className={clsx("w-full border-collapse text-left text-[13.5px]", className)} {...props} />
    </div>
  );
}

export function THead(props: ComponentProps<"thead">) {
  return <thead {...props} />;
}

export function TH({ className, ...props }: ComponentProps<"th">) {
  return (
    <th
      className={clsx(
        "border-b border-line bg-cream/50 px-3 py-2.5 text-[12.5px] font-medium text-muted whitespace-nowrap first:pl-5 last:pr-5",
        className,
      )}
      {...props}
    />
  );
}

export function TR({ className, ...props }: ComponentProps<"tr">) {
  return <tr className={clsx("border-b border-line/70 last:border-0 hover:bg-cream/40", className)} {...props} />;
}

export function TD({ className, ...props }: ComponentProps<"td">) {
  return <td className={clsx("px-3 py-3 align-top first:pl-5 last:pr-5", className)} {...props} />;
}
