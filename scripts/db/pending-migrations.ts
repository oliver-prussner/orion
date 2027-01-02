/** One line of drizzle/meta/_journal.json. */
export type JournalEntry = { tag: string; when: number };

/**
 * Migrations the code has and the database does not. Drizzle applies an entry
 * when it is newer than the newest one applied, so the same rule decides here.
 * A database that is ahead of the code (an older version put back) lacks nothing.
 */
export function pendingMigrations(entries: readonly JournalEntry[], lastApplied: number): string[] {
  return entries.filter((entry) => entry.when > lastApplied).map((entry) => entry.tag);
}

export type WaitOptions = {
  entries: readonly JournalEntry[];
  /** When the newest applied migration was made, or null when none was. Throws when the database can't be read. */
  lastApplied: () => Promise<number | null>;
  wait: (ms: number) => Promise<void>;
  log: (line: string) => void;
  everyMs: number;
  /** How long to wait for migrations to land. */
  forMs: number;
  /** How long to keep trying a database that has never answered. */
  unreachableMs: number;
};

/**
 * "ready": the database has everything. "missing": time ran out while some were
 * missing. "unknown": the database never answered, which must not stop a fix from
 * going live, so the caller carries on with a warning.
 */
export async function waitForMigrations(options: WaitOptions): Promise<"ready" | "missing" | "unknown"> {
  const { entries, everyMs, forMs, unreachableMs, log } = options;
  let missing: string[] | null = null;
  let told = "";
  for (let waited = 0; ; waited += everyMs) {
    try {
      const last = await options.lastApplied();
      if (last === null) {
        // Someone's own copy before its first setup run: no old version to protect.
        log("This database is new and has no tables yet. Run the setup workflow before signing in.");
        return "ready";
      }
      missing = pendingMigrations(entries, last);
      if (missing.length === 0) {
        log("The database has every migration this version needs.");
        return "ready";
      }
      const line = `Waiting for the database: ${missing.join(", ")} not applied yet. Run "Migrate database" with target prod.`;
      if (line !== told) log(line);
      told = line;
    } catch (error) {
      // Only the error's code: a message could repeat part of the connection string.
      log(`The database did not answer (${(error as { code?: string }).code ?? "unknown error"}).`);
    }
    if (missing === null && waited >= unreachableMs) {
      log("WARNING: the database never answered, so its migrations were not checked.");
      return "unknown";
    }
    if (waited >= forMs) {
      log(`Stopped: ${missing?.join(", ")} still not applied. The old version stays live; apply them, then redeploy.`);
      return "missing";
    }
    await options.wait(everyMs);
  }
}
