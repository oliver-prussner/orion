import type { Metadata } from "next";
import { BriefingPage } from "@/modules/dashboard/ui/briefing-page";

export const metadata: Metadata = { title: "Weekly briefing" };

export default function Page() {
  return <BriefingPage />;
}
