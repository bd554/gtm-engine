import { requirePermission } from "@/lib/auth";
import { LeadDetailPage } from "@/components/leads/lead-detail-page";

export const metadata = { title: "Lead" };

export default async function LeadRoute({ params }: PageProps<"/leads/[id]">) {
  const user = await requirePermission("leads.view");
  const { id } = await params;
  return <LeadDetailPage rawId={id} user={user} />;
}
