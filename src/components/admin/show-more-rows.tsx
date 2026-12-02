"use client";

/**
 * ShowMore for tables: the first few <tr>s and a "Show N more" row. The kit's
 * ShowMore puts its button in a <div>, which isn't allowed inside <tbody>.
 * Use it as the table body: <ShowMoreRows colSpan={6}>{rows}</ShowMoreRows>.
 */
import { Children, useState, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";

export function ShowMoreRows({ children, initial = 5, colSpan, noun = "more" }: { children: ReactNode; initial?: number; colSpan: number; noun?: string }) {
  const [all, setAll] = useState(false);
  const rows = Children.toArray(children);
  const hidden = rows.length - initial;
  return (
    <tbody>
      {all ? rows : rows.slice(0, initial)}
      {hidden > 0 ? (
        <tr>
          <td colSpan={colSpan} className="px-5 py-1.5">
            <button type="button" className={buttonClass("ghost", "sm")} onClick={() => setAll(!all)}>
              {all ? "Show less" : `Show ${hidden} ${noun}`}
            </button>
          </td>
        </tr>
      ) : null}
    </tbody>
  );
}
