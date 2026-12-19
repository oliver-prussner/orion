import type { Metadata } from "next";
import { PolicyPage } from "@/modules/portfolio/ui/policy-page";

export const metadata: Metadata = { title: "Investment policy" };

export default function Page() {
  return <PolicyPage />;
}
