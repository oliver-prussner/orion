import type { Metadata } from "next";
import { automationsModule } from "@/modules/automations";
import { AutomationsPage } from "@/modules/automations/ui/automations-page";

export const metadata: Metadata = { title: automationsModule.label };

export default function Page({ searchParams }: PageProps<"/automations">) {
  return <AutomationsPage searchParams={searchParams} />;
}
