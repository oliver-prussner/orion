import type { Metadata } from "next";
import { DigestPage } from "@/modules/automations/ui/digest-page";

export const metadata: Metadata = { title: "Daily digest" };

export default function Page() {
  return <DigestPage />;
}
