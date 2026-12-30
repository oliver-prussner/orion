import type { Metadata } from "next";
import { BearCasePage } from "@/modules/research/ui/bear-case-page";

export const metadata: Metadata = { title: "The case against" };

export default function Page({ params }: { params: Promise<{ bearCaseId: string }> }) {
  return <BearCasePage params={params} />;
}
