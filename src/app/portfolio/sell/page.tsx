import type { Metadata } from "next";
import { SellPage } from "@/modules/portfolio/ui/sell-page";

export const metadata: Metadata = { title: "What if I sell this?" };

export default function Page({ searchParams }: PageProps<"/portfolio/sell">) {
  return <SellPage searchParams={searchParams} />;
}
