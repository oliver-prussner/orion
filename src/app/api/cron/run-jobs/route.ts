import { createDb } from "@/core/db/client";
import { jobsRepository } from "@/core/db/repositories/jobs";
import { DAILY_JOBS, createJobHandlers, createJobRunner, enqueueDailyJobs, isAuthorisedCronRequest } from "@/core/jobs";

// Called by the scheduler (Vercel Cron, daily on the Hobby plan). Queues the
// day's recurring jobs, then works through due jobs within the time limit.
export const maxDuration = 300;

const RUN_BUDGET_MS = 240_000; // leaves a minute of margin under maxDuration

export async function GET(request: Request) {
  // Read the header outside try/catch: Next.js signals "render at request time" by throwing here.
  const authorization = request.headers.get("authorization");
  let authorised: boolean;
  try {
    authorised = isAuthorisedCronRequest(authorization, process.env.CRON_SECRET);
  } catch (error) {
    console.error(error);
    return Response.json({ error: "Job runner is not configured" }, { status: 500 });
  }
  if (!authorised) return Response.json({ error: "Unauthorised" }, { status: 401 });

  const db = createDb();
  const repo = jobsRepository(db);
  const queued = await enqueueDailyJobs(repo, DAILY_JOBS, new Date());
  const outcomes = await createJobRunner({
    repo,
    handlers: createJobHandlers(db),
    worker: `cron-${crypto.randomUUID()}`,
  }).runUntilIdle(RUN_BUDGET_MS);
  return Response.json({ queued, outcomes });
}
