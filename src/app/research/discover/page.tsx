import type { Metadata } from "next";
import { DiscoverPage } from "@/modules/research/ui/discover-page";

export const metadata: Metadata = { title: "Discover" };

export default function Page({ searchParams }: PageProps<"/research/discover">) {
  return <DiscoverPage searchParams={searchParams} />;
}
