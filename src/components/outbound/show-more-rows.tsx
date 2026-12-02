"use client";

/**
 * ShowMore for table rows: the first few <tr>s, then a full-width row with
 * "Show N more" (the kit's ShowMore puts a <div> after the items, which isn't
 * allowed inside a <tbody>).
 */
import { Children, useState, type ReactNode } from "react";
import { buttonClass } from "@/components/ui";

export function ShowMoreRows({ children, initial = 8, cols, noun = "more" }: { children: ReactNode; initial?: number; cols: number; noun?: string }) {
  const [all, setAll] = useState(false);
  const rows = Children.toArray(children);
  const hidden = rows.length - initial;
  return (
    <>
      {all ? rows : rows.slice(0, initial)}
      {hidden > 0 ? (
        <tr>
          <td colSpan={cols} className="px-3 py-2 first:pl-4">
            <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setAll(!all)}>
              {all ? "Show less" : `Show ${hidden} ${noun}`}
            </button>
          </td>
        </tr>
      ) : null}
    </>
  );
}
