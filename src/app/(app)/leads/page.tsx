import { requirePermission } from "@/lib/auth";
import { LeadsPage } from "@/components/leads/leads-page";

export const metadata = { title: "Leads" };

export default async function LeadsRoute({ searchParams }: PageProps<"/leads">) {
  const user = await requirePermission("leads.view");
  return <LeadsPage user={user} searchParams={await searchParams} />;
}
