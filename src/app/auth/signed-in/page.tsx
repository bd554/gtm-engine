import { redirect } from "next/navigation";
import { getCurrentUser, safeNext, AUTH_ENABLED } from "@/lib/auth";
import { ButtonLink } from "@/components/ui";

export const metadata = { title: "Signed in" };
export const dynamic = "force-dynamic";

/**
 * Shown in the browser that opened the emailed link, after "Continue". On a
 * phone this is often the Gmail app's own browser, while the page where the
 * email was typed (say, Safari) signs itself in a moment later. So: say so,
 * and let them pick where to carry on.
 */
export default async function SignedInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  if (!user) redirect(AUTH_ENABLED ? "/login" : "/");
  const sp = await searchParams;
  const next = safeNext(sp.next) || "/";

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-[400px] rounded-[var(--radius-sticker)] border-2 border-ink bg-paper p-6 text-center shadow-[var(--shadow-sticker)]">
        <p className="font-display text-[22px] font-semibold tracking-[-0.02em]">You&apos;re signed in</p>
        <p className="mt-2 text-[14px] text-ink-2">
          The page where you typed your email signs in by itself too. Keep going here, or switch back to it.
        </p>
        <ButtonLink href={next} className="mt-5 w-full">
          Keep going here
        </ButtonLink>
      </div>
    </div>
  );
}
