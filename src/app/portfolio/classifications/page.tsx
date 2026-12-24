import type { Metadata } from "next";
import { ClassificationsPage } from "@/modules/portfolio/ui/classifications-page";

export const metadata: Metadata = { title: "Your classifications" };

export default function Page() {
  return <ClassificationsPage />;
}
