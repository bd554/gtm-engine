import Link from "next/link";
import clsx from "clsx";
import type { ComponentProps } from "react";

/**
 * The one button style for the whole GTM engine.
 *
 * - primary: the blue button, for the one main action on a screen ("Add lead", "Save", "Send").
 * - outline: white with a thin border, for every other action.
 * - ghost: text only, for quiet actions in tables and toolbars ("Clear", "Show more").
 * - danger: red outline, for delete / archive.
 *
 * "accent" is kept as another name for primary, so older code still works.
 * Shape: 10px corners, never pills.
 */
export type ButtonVariant = "primary" | "accent" | "outline" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "icon";

const base =
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[10px] font-semibold whitespace-nowrap transition-[color,background-color,border-color,transform] duration-150 select-none active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50";
const variants: Record<ButtonVariant, string> = {
  primary: "bg-brand-ui text-white hover:bg-[#0d55e6]",
  accent: "bg-brand-ui text-white hover:bg-[#0d55e6]",
  outline: "border border-line bg-paper text-ink hover:border-ink",
  ghost: "text-ink-2 hover:bg-cream-deep hover:text-ink",
  danger: "border border-bad/40 bg-paper text-bad hover:border-bad hover:bg-bad-soft",
};
const sizes: Record<ButtonSize, string> = {
  // 36px on phones so a thumb can hit it; 32px on a desk where density matters.
  sm: "h-9 px-3 text-[13.5px] sm:h-8 sm:text-[13px]",
  md: "h-10 px-4 text-[14px]",
  icon: "h-10 w-10 text-[14px]",
};

export function buttonClass(variant: ButtonVariant = "primary", size: ButtonSize = "md", extra?: string) {
  return clsx(base, variants[variant], sizes[size], extra);
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  type = "button",
  ...props
}: ComponentProps<"button"> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button type={type} className={buttonClass(variant, size, className)} {...props} />;
}

export function ButtonLink({
  variant = "primary",
  size = "md",
  className,
  ...props
}: ComponentProps<typeof Link> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <Link className={buttonClass(variant, size, className)} {...props} />;
}
