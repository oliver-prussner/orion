import type { Metadata } from "next";
import { dashboardModule } from "@/modules/dashboard";
import { DashboardPage } from "@/modules/dashboard/ui/dashboard-page";

export const metadata: Metadata = { title: dashboardModule.label };

export default function Page() {
  return <DashboardPage />;
}
