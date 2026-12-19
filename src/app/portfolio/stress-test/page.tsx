import type { Metadata } from "next";
import { StressTestPage } from "@/modules/portfolio/ui/stress-test-page";

export const metadata: Metadata = { title: "Stress test" };

export default function Page({ searchParams }: PageProps<"/portfolio/stress-test">) {
  return <StressTestPage searchParams={searchParams} />;
}
