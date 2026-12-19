import type { Metadata } from "next";
import { MarketScanPage } from "@/modules/research/ui/market-scan-page";

export const metadata: Metadata = { title: "US market scan" };

export default function Page({ searchParams }: PageProps<"/research/discover/market">) {
  return <MarketScanPage searchParams={searchParams} />;
}
