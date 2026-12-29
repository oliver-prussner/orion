import type { Metadata } from "next";
import { AllocationPage } from "@/modules/portfolio/ui/allocation-page";

export const metadata: Metadata = { title: "Where your money sits" };

export default function Page() {
  return <AllocationPage />;
}
