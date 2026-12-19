import { pillarHealth, thesisHealth, type Health, type IndicatorStatus } from "@/core/finance";
import { readPillars, type ThesisIndicator, type ThesisPillar } from "./structure";

export interface IndicatorState {
  readonly indicator: ThesisIndicator;
  readonly status: IndicatorStatus;
  /** Latest check, if any. */
  readonly check: { readonly value: string | null; readonly period: string | null; readonly checkedAt: Date; readonly note: string | null } | null;
}

export interface PillarState {
  readonly pillar: ThesisPillar;
  readonly health: Health;
  readonly indicators: readonly IndicatorState[];
}

export interface ThesisState {
  /** Null when the thesis has no pillars. */
  readonly health: Health | null;
  readonly pillars: readonly PillarState[];
}

type LatestCheck = { status: IndicatorStatus; value: string | null; period: string | null; checkedAt: Date; note: string | null };

/** A thesis's pillars with each indicator's latest status and the resulting health. Unchecked indicators are unknown. */
export function thesisState(storedPillars: unknown, latest: ReadonlyMap<string, LatestCheck> | undefined): ThesisState {
  const pillars = readPillars(storedPillars).map((pillar) => {
    const indicators = pillar.indicators.map((indicator) => {
      const check = latest?.get(indicator.key) ?? null;
      return { indicator, status: check?.status ?? "unknown", check } satisfies IndicatorState;
    });
    return { pillar, indicators, health: pillarHealth(indicators.map((i) => i.status)) };
  });
  return { health: thesisHealth(pillars.map((p) => p.health)), pillars };
}
