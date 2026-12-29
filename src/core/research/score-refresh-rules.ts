import { toDecimal } from "@/core/finance";

/** Who made a run that the refresh added (D-073). */
export const SCORE_REFRESH_TRIGGER = "job:score-refresh";

/** A move in the total smaller than this is noise and adds no run. */
export const REFRESH_MIN_MOVE = toDecimal(1);
