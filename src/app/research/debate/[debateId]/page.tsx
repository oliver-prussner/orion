import type { Metadata } from "next";
import { DebatePage } from "@/modules/research/ui/debate-page";

export const metadata: Metadata = { title: "Debate" };

export default function Page({ params }: { params: Promise<{ debateId: string }> }) {
  return <DebatePage params={params} />;
}
