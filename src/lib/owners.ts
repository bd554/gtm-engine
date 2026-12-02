/**
 * Whose social accounts a person may post from: you see your own accounts and
 * the company's, never a teammate's. Each person posts as themselves or as the
 * company. The calendar still shows the whole team's posts, so it stays
 * collaborative.
 *
 * socialAccounts.owner is "company" or a person's first name in lower case.
 */
import { business } from "@/config/business";
import type { SocialAccount } from "@/db/schema";

export const COMPANY_OWNER = "company";

/** A signed-in person's owner key: their first name in lower case ("sam"). */
export function ownerKeyFor(user: { name: string; email: string }): string {
  const fromName = user.name.trim().split(/\s+/)[0] ?? "";
  const fromEmail = user.email.split("@")[0]?.split(/[._+-]/)[0] ?? "";
  return (fromName || fromEmail).toLowerCase().replace(/[^a-z0-9]/g, "") || "me";
}

/** "Sam", "Acme Payroll" (the company), "Priya". */
export function ownerLabel(owner: string): string {
  if (owner === COMPANY_OWNER) return business.company.name;
  return owner ? owner.charAt(0).toUpperCase() + owner.slice(1) : "";
}

/** A teammate's first name for "Planned by Sam": from their name, else their email ("sam.lee@…" → "Sam"). */
export function firstName(name: string | null | undefined, email?: string | null): string {
  const fromName = (name ?? "").trim().split(/\s+/)[0] ?? "";
  if (fromName) return fromName;
  const local = (email ?? "").split("@")[0]?.split(/[._+-]/)[0] ?? "";
  return local ? local.charAt(0).toUpperCase() + local.slice(1) : "";
}

/** The accounts this person may post from: their own, then the company's. */
export function accountsFor<T extends Pick<SocialAccount, "owner">>(accounts: T[], user: { name: string; email: string }): T[] {
  const me = ownerKeyFor(user);
  return [...accounts.filter((a) => a.owner === me), ...accounts.filter((a) => a.owner === COMPANY_OWNER)];
}

export const PLATFORM_SHORT: Record<string, string> = { linkedin: "LinkedIn", instagram: "Instagram", x: "X" };

/** True when an account name looks like the company's own ("acmepayroll", "Acme Payroll"). */
export function isCompanyName(name: string): boolean {
  const squash = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const company = squash(business.company.name);
  return company.length >= 3 && squash(name).includes(company);
}
