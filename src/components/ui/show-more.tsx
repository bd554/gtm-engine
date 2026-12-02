"use client";

/**
 * Shows the first few rows and a "Show N more" button for the rest.
 * Inside a table body pass `colSpan` (the table's column count), so the
 * button sits in a proper row.
 */
import { Children, useState, type ReactNode } from "react";
import { buttonClass } from "./button";

export function ShowMore({
  children,
  initial = 5,
  noun = "more",
  colSpan,
  toggleClassName = "px-5 py-2",
}: {
  children: ReactNode;
  initial?: number;
  noun?: string;
  colSpan?: number;
  /** Padding around the button when it isn't in a table row. */
  toggleClassName?: string;
}) {
  const [all, setAll] = useState(false);
  const items = Children.toArray(children);
  const hidden = items.length - initial;
  const toggle =
    hidden > 0 ? (
      <button
        type="button"
        className={buttonClass("ghost", "sm")}
        onClick={() => setAll(!all)}
      >
        {all ? "Show less" : `Show ${hidden} ${noun}`}
      </button>
    ) : null;
  return (
    <>
      {all ? items : items.slice(0, initial)}
      {toggle ? (
        colSpan ? (
          <tr>
            <td colSpan={colSpan} className="px-5 py-2">
              {toggle}
            </td>
          </tr>
        ) : (
          <div className={toggleClassName}>{toggle}</div>
        )
      ) : null}
    </>
  );
}
