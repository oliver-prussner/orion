import type { Metadata } from "next";
import { EntityPage } from "@/modules/research/ui/entity-page";

export const metadata: Metadata = { title: "Theme or entity" };

export default function Page({ params }: { params: Promise<{ entityId: string }> }) {
  return <EntityPage params={params} />;
}
