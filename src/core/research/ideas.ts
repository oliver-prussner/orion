/**
 * Idea pipeline (Stage D discovery, issue #203; PRODUCT_SPEC §16): each idea
 * moves spotted, triaged, researched, decided, with ollie's reason at every
 * step, or is dropped with a reason. Steps are a permanent record, so the
 * pipeline also shows which ideas were passed over and why. Pure rules.
 */

export const IDEA_STAGES = ["spotted", "triaged", "researched", "decided", "dropped"] as const;
export type IdeaStage = (typeof IDEA_STAGES)[number];

export const IDEA_STAGE_LABELS: Record<IdeaStage, string> = {
  spotted: "Spotted",
  triaged: "Up next",
  researched: "Researched",
  decided: "Decided",
  dropped: "Dropped",
};

/** What each stage means, shown beside the form. */
export const IDEA_STAGE_MEANINGS: Record<IdeaStage, string> = {
  spotted: "Noticed, with where it came from.",
  triaged: "Worth a closer look: why, and what would have to be true.",
  researched: "Research done: what it found.",
  decided: "Bought, passed or put on hold, with the reason (record the decision on the research page too).",
  dropped: "Not worth more time now, and why.",
};

export const MAX_IDEA_REASON_LENGTH = 1000;
export const MAX_IDEA_SOURCE_LENGTH = 300;

/** Stages an idea can move to from its current stage (null: not in the pipeline). */
export function nextIdeaStages(current: IdeaStage | null): readonly IdeaStage[] {
  switch (current) {
    case null:
    case "decided":
    case "dropped":
      return ["spotted"];
    case "spotted":
      return ["triaged", "dropped"];
    case "triaged":
      return ["researched", "dropped"];
    case "researched":
      return ["decided", "dropped"];
  }
}

/** What ollie can choose with one press on a company Orion found, and the step each records. */
export const IDEA_CHOICES = {
  research_next: { stage: "triaged", reason: "Chosen on Discover to be researched next." },
  not_for_me: { stage: "dropped", reason: "Marked \"Not for me\" on Discover." },
} as const satisfies Record<string, { stage: IdeaStage; reason: string }>;
export type IdeaChoice = keyof typeof IDEA_CHOICES;

export class IdeaStepError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdeaStepError";
  }
}

export interface IdeaStepInput {
  readonly stage: IdeaStage;
  readonly reason: string;
  /** Where the idea came from; only for "spotted". */
  readonly source?: string | null;
}

/** Checks a step against the current stage; returns the cleaned step or throws with a message for ollie. */
export function checkIdeaStep(current: IdeaStage | null, input: IdeaStepInput): { stage: IdeaStage; reason: string; source: string | null } {
  if (!nextIdeaStages(current).includes(input.stage)) {
    const from = current ? IDEA_STAGE_LABELS[current].toLowerCase() : "not in the pipeline";
    throw new IdeaStepError(`An idea that is ${from} can move to ${nextIdeaStages(current).map((s) => IDEA_STAGE_LABELS[s].toLowerCase()).join(" or ")}, not ${IDEA_STAGE_LABELS[input.stage].toLowerCase()}.`);
  }
  const reason = input.reason.trim();
  if (!reason) throw new IdeaStepError("Give the reason for this step.");
  if (reason.length > MAX_IDEA_REASON_LENGTH) throw new IdeaStepError(`Keep the reason under ${MAX_IDEA_REASON_LENGTH} characters.`);
  const source = input.stage === "spotted" ? input.source?.trim() || null : null;
  if (input.stage === "spotted" && !source) throw new IdeaStepError("Say where you spotted it.");
  if (source && source.length > MAX_IDEA_SOURCE_LENGTH) throw new IdeaStepError(`Keep the source under ${MAX_IDEA_SOURCE_LENGTH} characters.`);
  return { stage: input.stage, reason, source };
}

export interface IdeaStepRecord {
  readonly securityId: string;
  readonly stage: IdeaStage;
  readonly occurredOn: string;
  readonly createdAt: Date;
}

/** The latest recorded step per security (dates cannot go backwards, so this is also the latest by date). */
export function currentIdeaStages<T extends IdeaStepRecord>(steps: readonly T[]): Map<string, T> {
  const latest = new Map<string, T>();
  for (const s of steps) {
    const prev = latest.get(s.securityId);
    if (!prev || s.createdAt > prev.createdAt) latest.set(s.securityId, s);
  }
  return latest;
}
