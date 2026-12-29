import type { Metadata } from "next";
import { ProofGatePage } from "@/modules/research/ui/proof-gate-page";

export const metadata: Metadata = { title: "Is Orion worth paying for?" };

export default function Page() {
  return <ProofGatePage />;
}
