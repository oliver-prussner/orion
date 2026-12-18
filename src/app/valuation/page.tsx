import type { Metadata } from "next";
import { valuationModule } from "@/modules/valuation";
import { ValuationPage } from "@/modules/valuation/ui/valuation-page";

export const metadata: Metadata = { title: valuationModule.label };

export default function Page({ searchParams }: PageProps<"/valuation">) {
  return <ValuationPage searchParams={searchParams} />;
}
