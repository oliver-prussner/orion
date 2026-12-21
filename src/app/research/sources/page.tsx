import type { Metadata } from "next";
import { SourcesPage } from "@/modules/research/ui/sources-page";

export const metadata: Metadata = { title: "Source track record" };

export default function Page() {
  return <SourcesPage />;
}
