import type { Metadata } from "next";
import { TradesPage } from "@/modules/portfolio/ui/trades-page";

export const metadata: Metadata = { title: "Trades" };

export default function Page() {
  return <TradesPage />;
}
