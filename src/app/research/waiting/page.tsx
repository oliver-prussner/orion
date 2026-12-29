import type { Metadata } from "next";
import { WaitingPage } from "@/modules/research/ui/waiting-page";

export const metadata: Metadata = { title: "Waiting for you" };

export default function Page() {
  return <WaitingPage />;
}
