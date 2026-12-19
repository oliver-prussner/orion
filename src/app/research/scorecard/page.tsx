import type { Metadata } from "next";
import { ScorecardPage } from "@/modules/research/ui/scorecard-page";

export const metadata: Metadata = { title: "Prediction scorecard" };

export default function Page() {
  return <ScorecardPage />;
}
