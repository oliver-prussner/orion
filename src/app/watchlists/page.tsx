import type { Metadata } from "next";
import { watchlistsModule } from "@/modules/watchlists";
import { WatchlistsPage } from "@/modules/watchlists/ui/watchlists-page";

export const metadata: Metadata = { title: watchlistsModule.label };

export default function Page({ searchParams }: PageProps<"/watchlists">) {
  return <WatchlistsPage searchParams={searchParams} />;
}
