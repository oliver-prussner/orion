import type { Metadata } from "next";
import { AllocationPage } from "@/modules/portfolio/ui/allocation-page";

export const metadata: Metadata = { title: "Allocation" };

export default function Page() {
  return <AllocationPage />;
}
