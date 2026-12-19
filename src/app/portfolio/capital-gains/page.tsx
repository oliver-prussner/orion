import type { Metadata } from "next";
import { CapitalGainsPage } from "@/modules/portfolio/ui/capital-gains-page";

export const metadata: Metadata = { title: "Capital gains" };

export default function Page() {
  return <CapitalGainsPage />;
}
