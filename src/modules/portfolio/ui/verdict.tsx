import type { ReactNode } from "react";

const TONES = { bad: "border-negative text-negative", good: "border-positive text-positive", plain: "border-border-strong text-muted" } as const;

/** One word on how a check came out. Not the "waiting for you" colour: nothing here asks for a tap. */
export function Verdict({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
  return <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-xs font-semibold ${TONES[tone]}`}>{children}</span>;
}
