import type { Metadata } from "next";
import { ResearchVersionPage } from "@/modules/research/ui/version-page";

export const metadata: Metadata = { title: "Research" };

export default function Page({ params }: { params: Promise<{ versionId: string }> }) {
  return <ResearchVersionPage params={params} />;
}
