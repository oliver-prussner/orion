import type { Metadata } from "next";
import { comparisonsModule } from "@/modules/comparisons";
import { ComparisonsPage } from "@/modules/comparisons/ui/comparisons-page";

export const metadata: Metadata = { title: comparisonsModule.label };

export default function Page() {
  return <ComparisonsPage />;
}
