import type { Metadata } from "next";
import { portfolioModule } from "@/modules/portfolio";
import { PortfolioPage } from "@/modules/portfolio/ui/portfolio-page";

export const metadata: Metadata = { title: portfolioModule.label };

export default function Page() {
  return <PortfolioPage />;
}
