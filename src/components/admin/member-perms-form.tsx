"use client";

/**
 * "What members can do" on Team: grouped ticks, two quick presets that only
 * tick boxes (nothing is saved until Save), and a Save button that wakes up
 * once something changed. Warns when a tick would let members manage the team
 * or settings.
 */
import { useState, useTransition } from "react";
import { buttonClass } from "@/components/ui/button";
import { Notice } from "@/components/ui/page";
import type { ActionResult } from "./types";

type Group = { title: string; items: { key: string; label: string }[] };

const RISKY: Record<string, string> = {
  "team.manage": "add people, change roles and switch people off",
  "settings.manage": "change sending limits, alerts and the Claude budget",
};

export function MemberPermsForm({
  groups,
  initial,
  presets,
  action,
}: {
  groups: Group[];
  initial: string[];
  presets: { all: string[]; usual: string[] };
  action: (fd: FormData) => Promise<ActionResult>;
}) {
  const [saved, setSaved] = useState(() => new Set(initial));
  const [ticked, setTicked] = useState(() => new Set(initial));
  const [result, setResult] = useState<ActionResult>(null);
  const [pending, start] = useTransition();

  const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((k) => b.has(k));
  const dirty = !same(ticked, saved);
  const is = (list: string[]) => same(ticked, new Set(list));
  const risky = Object.keys(RISKY).filter((k) => ticked.has(k));

  // Two columns of about the same height: the first groups fill the left one.
  const total = groups.reduce((n, g) => n + g.items.length + 1, 0);
  const columns: Group[][] = [[], []];
  let left = 0;
  for (const g of groups) {
    const col = columns[1].length || left >= total / 2 ? 1 : 0;
    columns[col].push(g);
    if (col === 0) left += g.items.length + 1;
  }

  function toggle(key: string, on: boolean) {
    const next = new Set(ticked);
    if (on) next.add(key);
    else next.delete(key);
    setTicked(next);
    setResult(null);
  }

  function save() {
    const fd = new FormData();
    for (const k of ticked) fd.append("perm", k);
    start(async () => {
      const r = await action(fd);
      if (r?.ok) setSaved(new Set(ticked));
      setResult(r);
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-muted">Quick pick:</span>
        <button type="button" onClick={() => setTicked(new Set(presets.usual))} disabled={pending || is(presets.usual)} className={buttonClass("outline", "sm")}>
          All but Team and Settings
        </button>
        <button type="button" onClick={() => setTicked(new Set(presets.all))} disabled={pending || is(presets.all)} className={buttonClass("outline", "sm")}>
          Everything
        </button>
      </div>

      <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
        {columns.map((col, i) => (
          <div key={i} className="space-y-4">
            {col.map((g) => (
              <fieldset key={g.title} className="min-w-0 border-0 p-0" disabled={pending}>
                <legend className="mb-1 text-[12.5px] font-semibold text-muted">{g.title}</legend>
                <ul>
                  {g.items.map((p) => (
                    <li key={p.key}>
                      <label className="flex min-h-8 cursor-pointer items-center gap-2.5 py-1 text-[14px] text-ink">
                        <input type="checkbox" className="h-4 w-4 shrink-0 rounded border-line" checked={ticked.has(p.key)} onChange={(e) => toggle(p.key, e.target.checked)} />
                        <span>{p.label}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            ))}
          </div>
        ))}
      </div>

      {risky.length ? <Notice tone="warn">Members will be able to {risky.map((k) => RISKY[k]).join(", and ")}.</Notice> : null}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line/70 pt-4">
        <button type="button" onClick={save} disabled={!dirty || pending} className={buttonClass("primary", "md")}>
          {pending ? "Saving…" : "Save"}
        </button>
        {dirty && !pending ? (
          <>
            <button type="button" onClick={() => setTicked(new Set(saved))} className={buttonClass("ghost", "md")}>
              Undo changes
            </button>
            <span className="text-[13px] text-[#8a5d00]">Not saved yet</span>
          </>
        ) : null}
      </div>
      {result ? (
        <Notice tone={result.ok ? "ok" : "bad"} className="-mt-2">
          {result.message}
        </Notice>
      ) : null}
    </div>
  );
}
