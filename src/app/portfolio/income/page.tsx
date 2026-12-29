import type { Metadata } from "next";
import { IncomePage } from "@/modules/portfolio/ui/income-page";

export const metadata: Metadata = { title: "Dividends" };

export default function Page() {
  return <IncomePage />;
}
