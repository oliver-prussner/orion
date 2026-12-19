import type { Metadata } from "next";
import { SharePage } from "@/modules/automations/ui/share-page";

export const metadata: Metadata = { title: "Save a shared link" };

export default function Page({ searchParams }: PageProps<"/share">) {
  return <SharePage searchParams={searchParams} />;
}
