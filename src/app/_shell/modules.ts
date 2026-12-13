import type { ModuleInfo } from "@/lib/module-info";
import { automationsModule } from "@/modules/automations";
import { chatModule } from "@/modules/chat";
import { comparisonsModule } from "@/modules/comparisons";
import { dashboardModule } from "@/modules/dashboard";
import { portfolioModule } from "@/modules/portfolio";
import { researchModule } from "@/modules/research";
import { settingsModule } from "@/modules/settings";
import { valuationModule } from "@/modules/valuation";
import { watchlistsModule } from "@/modules/watchlists";

/** Navigation order of the nine modules (PRODUCT_SPEC §2). */
export const MODULES: readonly ModuleInfo[] = [
  dashboardModule,
  researchModule,
  chatModule,
  portfolioModule,
  comparisonsModule,
  valuationModule,
  watchlistsModule,
  automationsModule,
  settingsModule,
];

/** Returns the module whose section contains `pathname`, or undefined. */
export function findActiveModule(
  pathname: string,
  modules: readonly ModuleInfo[] = MODULES,
): ModuleInfo | undefined {
  if (pathname === "/") return modules.find((m) => m.href === "/");
  return modules.find(
    (m) => m.href !== "/" && (pathname === m.href || pathname.startsWith(`${m.href}/`)),
  );
}
