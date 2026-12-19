import type { Metadata } from "next";
import { OpportunitiesPage } from "@/modules/portfolio/ui/opportunities-page";

export const metadata: Metadata = { title: "Opportunity cost" };

export default function Page() {
  return <OpportunitiesPage />;
}
