import type { Metadata } from "next";
import { researchModule } from "@/modules/research";
import { ResearchPage } from "@/modules/research/ui/research-page";

export const metadata: Metadata = { title: researchModule.label };

export default function Page() {
  return <ResearchPage />;
}
