import type { Metadata } from "next";
import { FitPage } from "@/modules/portfolio/ui/fit-page";

export const metadata: Metadata = { title: "What if I add this?" };

export default function Page({ searchParams }: PageProps<"/portfolio/fit">) {
  return <FitPage searchParams={searchParams} />;
}
