import type { Metadata } from "next";
import { ResearchSecurityPage } from "@/modules/research/ui/security-page";

export const metadata: Metadata = { title: "Research" };

export default function Page({ params }: { params: Promise<{ securityId: string }> }) {
  return <ResearchSecurityPage params={params} />;
}
