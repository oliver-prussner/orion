import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { usersRepository } from "@/core/db/repositories/users";
import { databaseConfigured } from "@/core/db/server";
import { settingsModule } from "../index";
import { currencyOptions, timeZoneOptions } from "../services/preferences";
import { DataSourcesSection } from "./data-sources-section";
import { PreferencesForm } from "./forms";
import { requireUserDb } from "@/core/auth/require-user-db";

export function SettingsPage() {
  return (
    <section className="mx-auto max-w-5xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{settingsModule.label}</h1>
      <p className="mt-2 text-muted">{settingsModule.summary}</p>
      <Suspense fallback={<p className="mt-8 text-sm text-muted">Loading…</p>}>
        <SettingsContent />
      </Suspense>
    </section>
  );
}

async function SettingsContent() {
  // Per-user data: always render at request time, never at build.
  await connection();
  if (!databaseConfigured()) {
    return <Notice>The database is not connected in this environment, so there is nothing to show yet.</Notice>;
  }
  const ctx = await requireUserDb();
  if (!ctx.ok) return <Notice>{ctx.message}</Notice>;
  const { db, user: signedIn } = ctx;
  const user = await usersRepository(db, signedIn.id).get();
  if (!user) return <Notice>Your Orion account has not been set up yet. Sign out and sign in again to finish it.</Notice>;

  return (
    <div className="mt-8 flex flex-col gap-10">
      <Section id="profile" title="Profile">
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted">Sign-in email</dt>
          <dd>{user.email}</dd>
          <dt className="text-muted">Sign-in method</dt>
          <dd>Email link. Passkeys will be added once Supabase supports them fully.</dd>
          <dt className="text-muted">Member since</dt>
          <dd>{user.createdAt.toLocaleDateString("en-AU", { timeZone: user.timeZone, dateStyle: "long" })}</dd>
        </dl>
        <form action="/auth/sign-out" method="post" className="mt-4">
          <button type="submit" className="rounded border border-border px-3 py-1.5 text-sm">
            Sign out
          </button>
        </form>
      </Section>

      <Section id="preferences" title="Preferences">
        <p className="mb-4 text-sm text-muted">
          The reporting currency is the one Orion converts totals into. Portfolio screens show AUD until daily valuations are switched on; they will
          follow this setting from then. The time zone sets which calendar day &quot;today&quot; is for you.
        </p>
        <PreferencesForm
          current={{ displayName: user.displayName ?? "", reportingCurrency: user.reportingCurrency, timeZone: user.timeZone }}
          currencies={currencyOptions}
          timeZones={timeZoneOptions()}
        />
      </Section>

      <Section id="policy" title="Investment policy">
        <p className="text-sm text-muted">
          Your goals and limits (largest single company, largest sector, speculative share, required return). Orion checks holdings, purchases and ideas against them.
        </p>
        <p className="mt-3 text-sm">
          <Link href="/portfolio/policy" className="underline">
            Review or change your investment policy
          </Link>
        </p>
      </Section>

      <Section id="data-sources" title="Data sources">
        <DataSourcesSection userId={user.id} timeZone={user.timeZone} />
      </Section>

      <Section id="audit" title="Audit log">
        <p className="text-sm text-muted">Orion records every change to your data: what changed, when, and whether you, Orion or an automation made it.</p>
        <p className="mt-3 text-sm">
          <Link href="/settings/audit-log" className="underline">
            Open the audit log
          </Link>
        </p>
      </Section>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`settings-${id}`}>
      <h2 id={`settings-${id}`} className="mb-3 text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return <p className="mt-8 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">{children}</p>;
}
