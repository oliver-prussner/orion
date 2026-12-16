import type { JobRow, JobsRepository } from "@/core/db/repositories/jobs";

/**
 * Job runner (D-010, ARCHITECTURE §7). Handlers split their work into named
 * steps with `ctx.step`; a step's result is saved when it finishes, so a retried
 * job skips the steps it already completed. Each step must be idempotent (safe
 * to run twice), because a worker can stop after the work but before the save.
 */

export interface JobContext {
  readonly job: JobRow;
  /** Runs `fn` once per job; on retries returns the saved result instead. Results must be JSON. */
  step<T>(key: string, fn: () => Promise<T>): Promise<T>;
}

export type JobHandler = (ctx: JobContext) => Promise<unknown>;

/** Throw this from a handler for a failure that retrying cannot fix (bad payload, missing data). */
export class PermanentJobError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PermanentJobError";
  }
}

export interface RunnerOptions {
  repo: JobsRepository;
  handlers: Readonly<Record<string, JobHandler>>;
  worker: string;
  now?: () => Date;
  /** A running job locked longer than this is considered abandoned. Default 15 minutes. */
  staleAfterMs?: number;
  /** Delay before retry number n (1-based). Default 1, 4, 16... minutes. */
  retryDelayMs?: (attempt: number) => number;
}

export type RunOutcome =
  | { status: "idle" }
  | { status: "succeeded" | "retrying" | "failed"; jobId: string; type: string; attempt: number; error?: string };

const MINUTE = 60_000;

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

export function createJobRunner(options: RunnerOptions) {
  const now = options.now ?? (() => new Date());
  const staleAfterMs = options.staleAfterMs ?? 15 * MINUTE;
  const retryDelayMs = options.retryDelayMs ?? ((attempt: number) => 4 ** (attempt - 1) * MINUTE);
  const { repo } = options;

  /** Claims and runs at most one due job. */
  async function runOnce(): Promise<RunOutcome> {
    const job = await repo.claimNext(options.worker, now(), staleAfterMs);
    if (!job) return { status: "idle" };
    const run = await repo.startRun(job.id, job.attempts, options.worker, now());
    const base = { jobId: job.id, type: job.type, attempt: job.attempts };

    const handler = options.handlers[job.type];
    try {
      if (!handler) throw new PermanentJobError(`No handler registered for job type "${job.type}"`);
      const ctx: JobContext = {
        job,
        async step(key, fn) {
          const saved = await repo.findStep(job.id, key);
          if (saved) return saved.result as Awaited<ReturnType<typeof fn>>;
          const result = await fn();
          await repo.saveStep(job.id, key, result);
          return result;
        },
      };
      const result = await handler(ctx);
      await repo.markSucceeded(job.id, result, now());
      await repo.finishRun(run.id, "succeeded", now());
      return { status: "succeeded", ...base };
    } catch (error) {
      const message = describe(error);
      const permanent = error instanceof PermanentJobError;
      if (!permanent && job.attempts < job.maxAttempts) {
        await repo.markForRetry(job.id, message, new Date(now().getTime() + retryDelayMs(job.attempts)));
        await repo.finishRun(run.id, "retrying", now(), message);
        return { status: "retrying", ...base, error: message };
      }
      await repo.markFailed(job.id, message, now());
      await repo.finishRun(run.id, "failed", now(), message);
      return { status: "failed", ...base, error: message };
    }
  }

  /**
   * Runs due jobs one after another until none are left or `budgetMs` has passed,
   * so a scheduled call stays inside the hosting time limit (Vercel Hobby: 300 s).
   */
  async function runUntilIdle(budgetMs: number): Promise<RunOutcome[]> {
    const deadline = now().getTime() + budgetMs;
    const outcomes: RunOutcome[] = [];
    while (now().getTime() < deadline) {
      const outcome = await runOnce();
      if (outcome.status === "idle") break;
      outcomes.push(outcome);
    }
    return outcomes;
  }

  return { runOnce, runUntilIdle };
}
