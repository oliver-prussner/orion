import type { Metadata } from "next";
import { settingsModule } from "@/modules/settings";
import { SettingsPage } from "@/modules/settings/ui/settings-page";

export const metadata: Metadata = { title: settingsModule.label };

export default function Page() {
  return <SettingsPage />;
}
