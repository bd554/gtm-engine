import { redirect } from "next/navigation";
import { approveLoginLink, peekLoginToken, safeNext } from "@/lib/auth";
import { SubmitButton } from "@/components/ui";
import { business } from "@/config/business";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

async function continueSignIn(formData: FormData) {
  "use server";
  const token = String(formData.get("token") ?? "");
  const next = safeNext(formData.get("next"));
  const ok = await approveLoginLink(token);
  if (!ok) redirect("/login?e=expired");
  redirect(next ? `/auth/signed-in?next=${encodeURIComponent(next)}` : "/auth/signed-in");
}

/**
 * The link from the email lands here, in whatever browser opened it (on a
 * phone that is often the Gmail app's own browser). It shows a button instead
 * of signing in straight away, so email security scanners that open links
 * can't use it up. "Continue" signs in this browser, and also the page where
 * the email was typed (it is polling for this).
 */
export default async function VerifyPage({ searchParams }: PageProps<"/auth/verify">) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const next = safeNext(sp.next);
  const found = await peekLoginToken(token);
  if (!found) redirect("/login?e=expired");

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <form
        action={continueSignIn}
        className="w-full max-w-[400px] rounded-[var(--radius-sticker)] border-2 border-ink bg-paper p-6 text-center shadow-[var(--shadow-sticker)]"
      >
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="next" value={next} />
        <p className="font-display text-[22px] font-semibold tracking-[-0.02em]">Sign in to {business.appName}</p>
        <p className="mt-1.5 text-[14px] break-all text-ink-2">as {found.email}</p>
        <SubmitButton className="mt-5 w-full" pendingText="Signing in…">
          Continue
        </SubmitButton>
        {found.signsInOther ? (
          <p className="mt-4 text-left text-[13px] leading-relaxed text-muted">
            This also signs in the page where you typed your email
            {found.askedOn ? ` (${found.askedOn}, ${found.askedAgo})` : ` (${found.askedAgo})`}. Didn&apos;t ask for this link? Just close this
            page.
          </p>
        ) : null}
      </form>
    </div>
  );
}
