import type { Metadata } from "next";
import { ComparisonSetPage } from "@/modules/comparisons/ui/comparison-set-page";

export const metadata: Metadata = { title: "Comparison" };

export default function Page({ params }: PageProps<"/comparisons/[id]">) {
  return <ComparisonSetPage params={params} />;
}
