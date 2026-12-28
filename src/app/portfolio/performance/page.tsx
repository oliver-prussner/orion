import type { Metadata } from "next";
import { PerformancePage } from "@/modules/portfolio/ui/performance-page";

export const metadata: Metadata = { title: "How you're doing" };

export default function Page() {
  return <PerformancePage />;
}
