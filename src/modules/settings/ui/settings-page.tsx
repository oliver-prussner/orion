import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { requireUserDb } from "@/core/auth/require-user-db";
import { usersRepository, type UserRow } from "@/core/db/repositories/users";
import { databaseConfigured } from "@/core/db/server";
import { Empty, LinkRow, List, PageTitle, Row, Section, TabBar } from "@/lib/ui/kit";
import { LoadingScreen } from "@/lib/ui/loading-screen";
import { settingsModule } from "../index";
import { currencyOptions, timeZoneOptions } from "../services/preferences";
import { DataSourcesSection } from "./data-sources-section";
import { PreferencesForm } from "./later-forms";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const PARTS = [
  { id: "you", label: "You" },
  { id: "connections", label: "Connections" },
  { id: "data", label: "Data" },
] as const;

interface Slots {
  /** Sign-in and connection parts live with the app's auth code (src/app/settings), so the route passes them in. */
  readonly passkeys: ReactNode;
  readonly connections: ReactNode;
}

/** Settings in three parts, one shown at a time: you, what Orion is connected to, and how its data is doing. */
export function SettingsPage({ searchParams, ...slots }: { searchParams: SearchParams } & Slots) {
  return (
    <section className="page">
      <PageTitle title={settingsModule.label} back={{ href: "/more", label: "More" }} />
      <Suspense fallback={<LoadingScreen parts={[3, 2]} />}>
        <Content searchParams={searchParams} {...slots} />
      </Suspense>
    </section>
  );
}

async function Content({ searchParams, passkeys, connections }: { searchParams: SearchParams } & Slots) {
  // Per-user data: always render at request time, never at build.
  await connection();
  const { show } = await searchParams;
  const part = PARTS.find((p) => p.id === show)?.id ?? "you";
  return (
    <>
      <div className="mt-3">
        <TabBar label="Parts of Settings" tabs={PARTS.map((p) => ({ href: p.id === "you" ? "/settings" : `/settings?show=${p.id}`, label: p.label, current: p.id === part }))} />
      </div>
      <div className={`mt-6 flex flex-col gap-7 ${part === "data" ? "" : "max-w-2xl"}`}>
        {part === "connections" ? (
          connections
        ) : (
          <>
            <ForUser>{(user) => (part === "data" ? <DataSourcesSection userId={user.id} timeZone={user.timeZone} /> : <You user={user} />)}</ForUser>
            {part === "you" && passkeys}
            {part === "you" && <SignOut />}
          </>
        )}
      </div>
    </>
  );
}

async function ForUser({ children }: { children: (user: UserRow) => ReactNode }) {
  if (!databaseConfigured()) return <Empty>The database is not connected in this environment, so there is nothing to show yet.</Empty>;
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Empty>{ctx.message}</Empty>;
  const user = await usersRepository(ctx.db, ctx.user.id).get();
  if (!user) return <Empty>Your Orion account has not been set up yet. Sign out and sign in again to finish it.</Empty>;
  return children(user);
}

function You({ user }: { user: UserRow }) {
  return (
    <>
      <Section title="Profile">
        <List label="Profile">
          <Row title={<span className="break-all">{user.email}</span>} detail={`Signed up ${user.createdAt.toLocaleDateString("en-AU", { timeZone: user.timeZone, dateStyle: "long" })}`} />
          <LinkRow href="/portfolio/policy" title="Your limits" detail="How much is too much in one place" />
          <LinkRow opens href="/settings/audit-log" title="Activity log" detail="Everything that changed, and who did it" />
        </List>
      </Section>
      <Section title="Preferences">
        <PreferencesForm
          current={{ displayName: user.displayName ?? "", reportingCurrency: user.reportingCurrency, timeZone: user.timeZone }}
          currencies={currencyOptions}
          timeZones={timeZoneOptions()}
        />
      </Section>
    </>
  );
}

function SignOut() {
  return (
    <form action="/auth/sign-out" method="post">
      <button type="submit" className="min-h-11 w-full rounded border border-border px-4 font-semibold text-negative sm:w-auto">
        Sign out
      </button>
    </form>
  );
}
