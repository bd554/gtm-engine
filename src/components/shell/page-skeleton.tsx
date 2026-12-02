/**
 * The grey stand-in shown while a page loads (the loading.tsx files). Calm on
 * purpose: a title, a toolbar and a few rows, roughly where the real ones land.
 */
function Bar({ className }: { className: string }) {
  return <div className={`rounded-full bg-ink/[0.07] ${className}`} />;
}

export function PageSkeleton({ title }: { title?: string }) {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading…</span>
      <div className="mb-6">
        {title ? (
          <h1 className="font-display text-[26px] leading-[1.15] font-semibold tracking-[-0.02em] text-ink">{title}</h1>
        ) : (
          <Bar className="h-[30px] w-64 max-w-full" />
        )}
        <Bar className="mt-2.5 h-3.5 w-80 max-w-full" />
      </div>
      <div className="animate-pulse">
        <div className="mb-4 flex flex-wrap gap-2">
          <Bar className="h-9 w-56 max-w-full" />
          <Bar className="h-9 w-28" />
          <Bar className="h-9 w-28" />
        </div>
        <div className="overflow-hidden rounded-[14px] border border-line bg-paper">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex items-center gap-4 border-b border-line/70 px-5 py-4 last:border-0">
              <div className="min-w-0 flex-1">
                <Bar className={`h-3.5 ${i % 2 ? "w-40" : "w-52"} max-w-full`} />
                <Bar className={`mt-2 h-3 ${i % 3 ? "w-72" : "w-96"} max-w-full`} />
              </div>
              <Bar className="hidden h-6 w-20 sm:block" />
              <Bar className="hidden h-3.5 w-12 md:block" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
