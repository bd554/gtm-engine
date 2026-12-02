import type { ReactNode } from "react";

/**
 * The one toolbar row under the page header: the tab switcher on the left,
 * this tab's filters and secondary actions on the right, all 40px tall.
 * Narrow screens wrap the right side under the switcher, left-aligned.
 */
export function Toolbar({ switcher, children }: { switcher: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
      {switcher}
      {children ? <div className="flex flex-wrap items-center gap-2 sm:ml-auto">{children}</div> : null}
    </div>
  );
}
