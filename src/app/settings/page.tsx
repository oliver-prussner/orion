import type { Metadata } from "next";
import { settingsModule } from "@/modules/settings";
import { SettingsPage } from "@/modules/settings/ui/settings-page";
import { ConnectorSection } from "./connector-section";
import { GmailSection } from "./gmail-section";
import { PasskeysSection } from "./passkeys-section";

export const metadata: Metadata = { title: settingsModule.label };

export default function Page({ searchParams }: PageProps<"/settings">) {
  return (
    <SettingsPage
      searchParams={searchParams}
      passkeys={<PasskeysSection />}
      connections={
        <>
          <GmailSection />
          <ConnectorSection />
        </>
      }
    />
  );
}
