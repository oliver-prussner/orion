import type { Metadata } from "next";
import { ResearchSecurityPage } from "@/modules/research/ui/security-page";

export const metadata: Metadata = { title: "Company" };

export default function Page({ params, searchParams }: PageProps<"/research/security/[securityId]">) {
  return <ResearchSecurityPage params={params} searchParams={searchParams} />;
}
