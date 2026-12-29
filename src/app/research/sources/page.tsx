import type { Metadata } from "next";
import { SourcesPage } from "@/modules/research/ui/sources-page";

export const metadata: Metadata = { title: "Which sources have been right" };

export default function Page() {
  return <SourcesPage />;
}
