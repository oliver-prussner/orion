import type { Metadata } from "next";
import { StatementsPage } from "@/modules/research/ui/statements-page";

export const metadata: Metadata = { title: "Financial statements" };

export default function Page() {
  return <StatementsPage />;
}
