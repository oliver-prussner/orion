import type { Metadata } from "next";
import { ProofGatePage } from "@/modules/research/ui/proof-gate-page";

export const metadata: Metadata = { title: "Proof of value" };

export default function Page() {
  return <ProofGatePage />;
}
