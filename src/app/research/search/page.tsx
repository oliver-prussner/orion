import type { Metadata } from "next";
import { SecuritySearchPage } from "@/modules/research/ui/security-search-page";

export const metadata: Metadata = { title: "Find a security" };

export default function Page({ searchParams }: PageProps<"/research/search">) {
  return <SecuritySearchPage searchParams={searchParams} />;
}
