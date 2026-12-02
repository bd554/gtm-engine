/**
 * /hi/<name>: a sender's page, the one link in their outreach emails (like a
 * Linktree). Public, no sign-in, not indexed. It offers the two things an
 * email would otherwise link separately: the main call to action
 * (business.company.signupUrl) and a call with this person (their own booking
 * link). The words come from business.senderPage in src/config/business.ts.
 *
 * No tracking of any kind on this page.
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { business } from "@/config/business";
import { JOIN_URL, pageForSlug } from "@/lib/pages";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/hi/[slug]">): Promise<Metadata> {
  const page = await pageForSlug((await params).slug);
  return {
    title: { absolute: page ? `${page.first} from ${business.company.name}` : business.company.name },
    description: business.company.pitch,
    robots: { index: false, follow: false },
  };
}

export default async function SenderPage({ params }: PageProps<"/hi/[slug]">) {
  const page = await pageForSlug((await params).slug);
  if (!page) notFound();
  const copy = business.senderPage;
  const withName = (t: string) => t.replace(/\{first\}/g, page.first);

  return (
    <main className="flex min-h-screen flex-col items-center px-4 pt-[max(2.5rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))]">
      <div className="w-full max-w-[440px]">
        <a href={JOIN_URL} className="mx-auto mb-8 flex w-fit items-center gap-2" aria-label={business.company.name}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/mark.svg" alt="" className="h-7 w-7" />
          <span className="font-display text-[22px] leading-none font-semibold tracking-[-0.03em]">{business.company.name}</span>
        </a>

        <div className="rounded-[var(--radius-sticker)] border-2 border-ink bg-paper px-6 pt-7 pb-6 shadow-[var(--shadow-sticker)]">
          <div className="flex items-center gap-4">
            <span
              aria-hidden
              className="flex size-14 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-brand font-display text-[24px] font-semibold text-white"
            >
              {page.first.charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <h1 className="font-display text-[28px] leading-[1.05] font-semibold tracking-[-0.03em]">Hi, I&apos;m {page.first}</h1>
              <p className="mt-1 text-[14px] text-ink-2">
                {page.title}, {business.company.name}
              </p>
            </div>
          </div>

          <p className="mt-5 text-[15px] leading-relaxed text-ink-2">{business.company.pitch}</p>

          <div className="mt-6 space-y-3">
            <a
              href={JOIN_URL}
              className="block rounded-[12px] border-2 border-ink bg-ink px-5 py-4 text-white shadow-[var(--shadow-sticker-sm)] transition-transform active:translate-x-[1px] active:translate-y-[1px] active:shadow-none"
            >
              <span className="block font-display text-[18px] font-semibold">{withName(copy.primaryLabel)}</span>
              <span className="mt-0.5 block text-[13.5px] text-white/80">{withName(copy.primaryDescription)}</span>
            </a>

            {page.booking ? (
              <a
                href={page.booking}
                className="block rounded-[12px] border-2 border-ink bg-paper px-5 py-4 shadow-[var(--shadow-sticker-sm)] transition-transform active:translate-x-[1px] active:translate-y-[1px] active:shadow-none"
              >
                <span className="block font-display text-[18px] font-semibold text-ink">{withName(copy.bookLabel)}</span>
                <span className="mt-0.5 block text-[13.5px] text-ink-2">{withName(copy.bookDescription)}</span>
              </a>
            ) : (
              <a
                href={`mailto:${page.address}`}
                className="block rounded-[12px] border-2 border-ink bg-paper px-5 py-4 shadow-[var(--shadow-sticker-sm)] transition-transform active:translate-x-[1px] active:translate-y-[1px] active:shadow-none"
              >
                <span className="block font-display text-[18px] font-semibold text-ink">Reply to my email</span>
                <span className="mt-0.5 block text-[13.5px] break-all text-ink-2">{page.address}</span>
              </a>
            )}
          </div>
        </div>

        <p className="mt-6 text-center text-[13px] text-ink-2">
          Or just reply to my email: <span className="font-medium break-all text-ink">{page.address}</span>
        </p>
        {copy.footerLinkLabel ? (
          <p className="mt-2 text-center text-[13px] text-muted">
            {copy.footerText}{" "}
            <a href={copy.footerUrl || JOIN_URL} className="font-semibold text-brand-text underline">
              {copy.footerLinkLabel}
            </a>
          </p>
        ) : null}
      </div>
    </main>
  );
}
