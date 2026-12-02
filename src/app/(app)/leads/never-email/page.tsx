import { requirePermission } from "@/lib/auth";
import { NeverEmailPage } from "@/components/leads/never-email-page";

export const metadata = { title: "Never email" };

export default async function NeverEmailRoute() {
  const user = await requirePermission("leads.view");
  return <NeverEmailPage user={user} />;
}
