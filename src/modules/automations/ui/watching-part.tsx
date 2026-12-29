import Link from "next/link";
import { WEEKLY_PUSH_CAP, automationsToday, describeSchedule } from "@/core/automations";
import type { AutomationRow, AutomationRunRow } from "@/core/db/repositories/automations";
import type { PushSubscriptionRow } from "@/core/db/repositories/push-subscriptions";
import { datesInWords } from "@/lib/ui/dates";
import { Turning } from "@/lib/ui/disclosure";
import { Empty, Fold, List, Row, Section } from "@/lib/ui/kit";
import { DeleteButton } from "@/lib/ui/delete-button";
import { Switch } from "@/lib/ui/switch";
import { describeRule, sydneyTime } from "../services/describe";
import { deleteAutomationAction, removePushSubscriptionAction, runNowAction, sendTestPushAction, toggleAutomationAction } from "./actions";
import { NewAutomationForm } from "./later-forms";
import { EnableNotifications } from "./notifications";

const quiet = "inline-flex min-h-11 items-center rounded border border-border px-3.5 text-sm font-semibold";

export interface WatchingPartProps {
  automations: readonly AutomationRow[];
  latest: ReadonlyMap<string, AutomationRunRow>;
  targetOf: (a: AutomationRow) => string;
  /** The rule whose history is open, with its runs. */
  selected: { automation: AutomationRow; runs: readonly AutomationRunRow[] } | null;
  watchlists: readonly { id: string; name: string }[];
  accounts: readonly { id: string; name: string }[];
  devices: readonly PushSubscriptionRow[];
  publicKey: string | null;
}

/** What Orion watches for: each rule with an on/off switch, what it last did, and which phones hear about it. */
export function WatchingPart(p: WatchingPartProps) {
  return (
    <div className="flex flex-col gap-7">
      <Section title="What Orion watches for">
        {p.automations.length === 0 ? (
          <Empty>Nothing yet. Add your first one below, such as a price you want to hear about.</Empty>
        ) : (
          <ul aria-label="What Orion watches for" className="card divide-y divide-border px-4">
            {p.automations.map((a) => (
              <Rule key={a.id} automation={a} target={p.targetOf(a)} lastRun={p.latest.get(a.id) ?? null} runs={p.selected?.automation.id === a.id ? p.selected.runs : null} />
            ))}
          </ul>
        )}
        <div className="mt-2.5">
          <Fold summary="Watch for something new">
            <NewAutomationForm watchlists={[...p.watchlists]} accounts={[...p.accounts]} />
          </Fold>
        </div>
        <p className="mt-2 px-1 text-[0.84375rem] text-muted">
          Checked once a day after 9 am Sydney time, on closing prices. You hear once when something becomes true, not every day it stays true. Orion only reads and tells you: it never trades.
        </p>
      </Section>
      <Phones devices={p.devices} publicKey={p.publicKey} />
    </div>
  );
}

function Rule({ automation: a, target, lastRun, runs }: { automation: AutomationRow; target: string; lastRun: AutomationRunRow | null; runs: readonly AutomationRunRow[] | null }) {
  const failed = lastRun?.status === "failed";
  return (
    <li className="py-3 text-[0.9375rem]" id={`rule-${a.id}`}>
      <div className="flex items-start gap-3">
        <div className={`min-w-0 flex-1 ${a.enabled ? "" : "text-muted"}`}>
          <h3 className="font-semibold">{a.name}</h3>
          <p className="mt-0.5 text-[0.84375rem] text-muted">
            {describeRule(a)}. {target}. {describeSchedule(a)}.
          </p>
          <p className={`mt-1 text-[0.84375rem] ${failed ? "text-negative" : "text-muted"}`}>
            {!lastRun ? "Not run yet" : lastRun.status === "running" ? "Running now" : `${failed ? "Failed" : "Checked"} ${sydneyTime(lastRun.startedAt)}. ${datesInWords(lastRun.error ?? lastRun.summary ?? "", automationsToday())}`}
          </p>
        </div>
        <Switch on={a.enabled} label={`${a.name}, on`} id={a.id} action={toggleAutomationAction} />
      </div>
      <details open={runs !== null} className="group">
        <summary className="flex min-h-11 cursor-pointer items-center gap-1.5 text-sm font-semibold text-accent">
          <Turning /> Check now, history, delete
        </summary>
        <div className="flex flex-wrap gap-2 pb-1">
          <form action={runNowAction}>
            <input type="hidden" name="id" value={a.id} />
            <button type="submit" className={quiet} aria-label={`Check now: ${a.name}`}>
              Check now
            </button>
          </form>
          {runs === null && (
            <Link href={`/automations?show=watching&automation=${a.id}#rule-${a.id}`} className={quiet} aria-label={`History: ${a.name}`}>
              History
            </Link>
          )}
          <form action={deleteAutomationAction}>
            <input type="hidden" name="id" value={a.id} />
            <DeleteButton what={a.name} />
          </form>
        </div>
        {runs && <History runs={runs} />}
      </details>
    </li>
  );
}

function History({ runs }: { runs: readonly AutomationRunRow[] }) {
  if (runs.length === 0) return <p className="py-2 text-sm text-muted">It has not run yet.</p>;
  return (
    <ol aria-label="History" className="mt-2 divide-y divide-border border-t border-border text-sm">
      {runs.map((r) => (
        <li key={r.id} className="py-2.5">
          <div className="flex flex-wrap justify-between gap-x-3">
            <span className="font-medium">{sydneyTime(r.startedAt)}</span>
            <span className={r.status === "failed" ? "text-negative" : "text-muted"}>
              {r.status === "failed" ? "Failed" : r.status === "running" ? "Running" : r.alertsRaised === 0 ? "No new alerts" : `${r.alertsRaised} new ${r.alertsRaised === 1 ? "alert" : "alerts"}`}
            </span>
          </div>
          <p className="mt-0.5 text-muted">
            {datesInWords(r.error ?? r.summary ?? "", automationsToday())}
            {r.trigger !== "schedule" && " You started it."}
            {Number(r.costUsd) !== 0 && ` Cost US$${r.costUsd}.`}
          </p>
          <Details results={r.results} />
        </li>
      ))}
    </ol>
  );
}

function Details({ results }: { results: unknown }) {
  const entries = Object.values((results ?? {}) as Record<string, { status: string; reason: string }>);
  if (entries.length === 0) return null;
  return (
    <ul className="mt-1 list-disc pl-5 text-muted">
      {entries.map((t, i) => (
        <li key={i}>{datesInWords(t.reason, automationsToday())}</li>
      ))}
    </ul>
  );
}

const LEVEL_TEXT: Record<PushSubscriptionRow["minMateriality"], string> = {
  material: "Only the biggest alerts",
  notable: "Notable and big alerts",
  info: "Every alert",
};

function Phones({ devices, publicKey }: { devices: readonly PushSubscriptionRow[]; publicKey: string | null }) {
  return (
    <Section
      title="On your phone"
      id="on-your-phone"
      action={
        devices.length > 0 &&
        publicKey !== null && (
          <form action={sendTestPushAction}>
            <button type="submit" className="tap min-h-8 font-semibold text-accent">
              Send a test
            </button>
          </form>
        )
      }
    >
      <div className="flex flex-col gap-2.5">
        {devices.length > 0 && (
          <List label="Devices">
            {devices.map((d) => (
              <Row
                key={d.id}
                title={d.label}
                detail={`${LEVEL_TEXT[d.minMateriality]}${d.lastSuccessAt ? `. Last one arrived ${sydneyTime(d.lastSuccessAt)}` : ""}${d.failureCount > 0 ? `. ${d.failureCount} failed` : ""}`}
                right={
                  <form action={removePushSubscriptionAction}>
                    <input type="hidden" name="id" value={d.id} />
                    <DeleteButton word="Remove" what={d.label} />
                  </form>
                }
              />
            ))}
          </List>
        )}
        {publicKey === null ? (
          <Empty>Push notifications are not set up on the server yet, so alerts only appear here.</Empty>
        ) : devices.length > 0 ? (
          <Fold summary="Add this device">
            <EnableNotifications publicKey={publicKey} />
          </Fold>
        ) : (
          <div className="card p-4">
            <EnableNotifications publicKey={publicKey} />
          </div>
        )}
      </div>
      <p className="mt-2 px-1 text-[0.84375rem] text-muted">
        Only &ldquo;Act now&rdquo; alerts are sent, at most {WEEKLY_PUSH_CAP} in any seven days: a reason for owning that failed, a takeover, capital raising or guidance change at a company you own, a price that reached your level, or a company that became one of Orion&apos;s picks.
      </p>
    </Section>
  );
}
