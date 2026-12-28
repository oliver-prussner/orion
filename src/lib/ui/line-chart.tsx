"use client";

import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { linePoints, nearestIndex } from "./line-chart-points";
import { RollingNumber } from "./rolling-number";
import { Segments } from "./segments";

export interface ChartPoint {
  /** The day in words: "12 Aug". */
  readonly day: string;
  /** The finished figure for that day: "11.00". */
  readonly text: string;
  /** Where the point sits. For drawing only: never shown, never calculated with. */
  readonly plot: number;
}

export interface ChartPeriod {
  readonly id: string;
  readonly label: string;
  /** Index of the first point in this period. */
  readonly from: number;
  /** The change over the period, already worked out: "+37.5%". */
  readonly change: string;
  readonly tone?: "up" | "down";
}

const TONES = { up: "text-positive", down: "text-negative" } as const;

/**
 * A line ollie can drag a finger along (D-072). The figure above follows the
 * finger at once; letting go returns to the latest. Digits roll only when the
 * period changes. Dragging up or down still scrolls the page, and the arrow keys
 * move along the line one point at a time.
 */
export function LineChart({ label, unit, points, periods, start }: { label: string; unit: string; points: readonly ChartPoint[]; periods: readonly ChartPeriod[]; /** The period shown first. */ start: string }) {
  const [periodId, setPeriodId] = useState(start);
  const [at, setAt] = useState<number | null>(null);
  const period = periods.find((p) => p.id === periodId) ?? periods[0]!;
  const shown = useMemo(() => points.slice(period.from), [points, period.from]);
  const line = useMemo(() => linePoints(shown.map((p) => p.plot)), [shown]);
  if (shown.length < 2) return null;

  const last = shown.length - 1;
  const index = at ?? last;
  const here = shown[index]!;
  const mark = line[index]!;

  const follow = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setAt(nearestIndex((e.clientX - box.left) / box.width, shown.length));
  };
  const keys = (e: KeyboardEvent) => {
    const next = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setAt(Math.min(last, Math.max(0, next)));
  };

  return (
    <figure className="flex flex-col gap-3">
      <figcaption>
        <p className="text-sm text-muted">{here.day}</p>
        <p className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="text-[1.75rem] leading-tight font-semibold">
            <RollingNumber text={here.text} still /> <span className="text-base font-medium text-muted">{unit}</span>
          </span>
          <span className="inline-flex items-baseline gap-2 text-sm text-muted">
            <RollingNumber text={period.change} className={`text-base font-semibold ${period.tone ? TONES[period.tone] : ""}`} /> {period.label}
          </span>
        </p>
      </figcaption>
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={index}
        aria-valuetext={`${here.day}: ${here.text} ${unit}`}
        className="relative h-44 cursor-crosshair touch-pan-y select-none"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          follow(e);
        }}
        onPointerMove={follow}
        onPointerUp={(e) => e.pointerType !== "mouse" && setAt(null)}
        onPointerCancel={() => setAt(null)}
        onPointerLeave={() => setAt(null)}
        onBlur={() => setAt(null)}
        onKeyDown={keys}
      >
        <svg key={period.id} aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="draw size-full overflow-visible">
          <polyline points={line.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(" ")} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {at !== null && <span aria-hidden className="absolute inset-y-0 w-px bg-border-strong" style={{ left: `${mark.x}%` }} />}
        <span aria-hidden className="absolute size-2.5 -translate-1/2 rounded-full bg-foreground ring-3 ring-card" style={{ left: `${mark.x}%`, top: `${mark.y}%` }} />
      </div>
      {periods.length > 1 && (
        <Segments
          label="Period"
          options={periods}
          value={period.id}
          onChange={(id) => {
            setAt(null);
            setPeriodId(id);
          }}
        />
      )}
    </figure>
  );
}
