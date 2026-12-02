import { PageSkeleton } from "@/components/shell/page-skeleton";

/** Shown at once when this page is opened from its section, while it loads. */
export default function Loading() {
  return <PageSkeleton />;
}
