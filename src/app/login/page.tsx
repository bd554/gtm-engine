import { redirect } from "next/navigation";
import { getCurrentUser, getPendingLogin, safeNext, AUTH_ENABLED } from "@/lib/auth";
import { LoginForm } from "./login-form";
import { business } from "@/config/business";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const next = safeNext(sp.next);

  // If auth is disabled, redirect to the next page (or home)
  if (!AUTH_ENABLED) {
    redirect(next || "/");
  }

  if (await getCurrentUser()) redirect(next || "/");
  const expired = sp.e === "expired";
  // A phone often reloads this tab after a trip to the mail app: pick up the wait where it was.
  const pending = expired ? null : await getPendingLogin();

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-[420px]">
        <div className="mb-8 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/mark.svg" alt="" className="mx-auto mb-4 h-10 w-10" />
          <h1 className="font-display text-[34px] leading-[1.05] font-semibold tracking-[-0.03em]">
            {business.appName}
          </h1>
          <p className="mt-2 text-[14px] text-ink-2">{business.appTagline}</p>
          <p className="mt-1 text-[12.5px] text-muted">for {business.company.name}</p>
        </div>
        <div className="rounded-[var(--radius-sticker)] border-2 border-ink bg-paper p-6 shadow-[var(--shadow-sticker)]">
          <LoginForm next={next} expired={expired} pending={pending} />
        </div>
        <p className="mt-5 text-center text-[12.5px] text-muted">Only people on the team can sign in. No passwords: we email you a one-time code.</p>
      </div>
    </div>
  );
}
