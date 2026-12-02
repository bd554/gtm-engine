import clsx from "clsx";
import type { ComponentProps, ReactNode } from "react";

/** Inputs, selects and text areas share one look: 40px tall, 10px corners, thin border. */
const control =
  "w-full rounded-[10px] border border-line bg-paper px-3 text-[16px] text-ink sm:text-[14px] placeholder:text-muted/70 focus:border-ink focus:outline-none disabled:bg-cream disabled:text-muted";

export function Label({ className, ...props }: ComponentProps<"label">) {
  return <label className={clsx("block text-[13px] font-semibold text-ink-2", className)} {...props} />;
}

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={clsx(control, "h-10", className)} {...props} />;
}

export function Textarea({ className, rows = 4, ...props }: ComponentProps<"textarea">) {
  return <textarea rows={rows} className={clsx(control, "py-2 leading-relaxed", className)} {...props} />;
}

/**
 * Native select with our own arrow (the `select-chevron` class in globals.css),
 * so the arrow sits 12px inside the border instead of against it.
 * Pass `options` as strings or {value,label}; `placeholder` adds an empty first option.
 */
type SelectOption = string | { value: string; label: string };
/** A labelled group of options (an <optgroup>). */
export type SelectGroup = { group: string; options: readonly SelectOption[] };

function renderOption(o: SelectOption) {
  const value = typeof o === "string" ? o : o.value;
  const label = typeof o === "string" ? o : o.label;
  return (
    <option key={value} value={value}>
      {label}
    </option>
  );
}

export function Select({
  options,
  placeholder,
  className,
  ...props
}: ComponentProps<"select"> & {
  options: readonly (SelectOption | SelectGroup)[];
  placeholder?: string;
}) {
  return (
    <select className={clsx(control, "select-chevron h-10 cursor-pointer", className)} {...props}>
      {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
      {options.map((o) =>
        typeof o === "object" && "group" in o ? (
          <optgroup key={o.group} label={o.group}>
            {o.options.map(renderOption)}
          </optgroup>
        ) : (
          renderOption(o)
        ),
      )}
    </select>
  );
}

export function Checkbox({ label, className, ...props }: ComponentProps<"input"> & { label: ReactNode }) {
  return (
    <label className={clsx("inline-flex h-10 cursor-pointer items-center gap-2 text-[14px] text-ink", className)}>
      <input type="checkbox" className="h-4 w-4 rounded border-line" {...props} />
      <span>{label}</span>
    </label>
  );
}

/** Label + control + optional hint, stacked. */
export function Field({
  label,
  hint,
  htmlFor,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={clsx("space-y-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint ? <p className="text-[12.5px] text-muted">{hint}</p> : null}
    </div>
  );
}

/** Responsive grid for forms: 1 column on phones, 2-4 on wider screens. */
export function FormGrid({ cols = 2, className, ...props }: ComponentProps<"div"> & { cols?: 2 | 3 | 4 }) {
  const c = cols === 4 ? "sm:grid-cols-2 lg:grid-cols-4" : cols === 3 ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2";
  return <div className={clsx("grid grid-cols-1 gap-4", c, className)} {...props} />;
}

/**
 * Choice chips: a row of radio buttons that look like buttons. Use instead of a
 * dropdown when there are 2-5 short options ("Me / Acme", "LinkedIn / Instagram / X").
 */
export function ChoiceChips({
  name,
  options,
  defaultValue,
  className,
  required,
}: {
  name: string;
  options: readonly (string | { value: string; label: ReactNode })[];
  defaultValue?: string;
  className?: string;
  required?: boolean;
}) {
  return (
    <div className={clsx("flex flex-wrap gap-2", className)} role="radiogroup">
      {options.map((o) => {
        const value = typeof o === "string" ? o : o.value;
        const label = typeof o === "string" ? o : o.label;
        return (
          <label key={value} className="cursor-pointer">
            <input type="radio" name={name} value={value} defaultChecked={defaultValue === value} required={required} className="peer sr-only" />
            <span className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-line bg-paper px-3 text-[13.5px] font-medium text-ink-2 peer-checked:border-ink peer-checked:bg-ink peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-brand hover:border-ink">
              {label}
            </span>
          </label>
        );
      })}
    </div>
  );
}
