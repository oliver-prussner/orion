import type { Metadata } from "next";
import { AuditLogPage } from "@/modules/settings/ui/audit-log-page";

export const metadata: Metadata = { title: "Activity log" };

export default function Page({ searchParams }: PageProps<"/settings/audit-log">) {
  return <AuditLogPage searchParams={searchParams} />;
}
