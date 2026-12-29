import type { Metadata } from "next";
import { AutomationsPage } from "@/modules/automations/ui/automations-page";

export const metadata: Metadata = { title: "Alerts" };

export default function Page({ searchParams }: PageProps<"/automations">) {
  return <AutomationsPage searchParams={searchParams} />;
}
