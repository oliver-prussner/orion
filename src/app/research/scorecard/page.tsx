import type { Metadata } from "next";
import { ScorecardPage } from "@/modules/research/ui/scorecard-page";

export const metadata: Metadata = { title: "How good are Orion's calls?" };

export default function Page() {
  return <ScorecardPage />;
}
