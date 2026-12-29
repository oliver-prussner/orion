import type { ReactNode } from "react";

/**
 * A named amount with a bar under it. `share` and `was` are 0 to 100, already
 * worked out. The bar slides when `share` changes, over a pale mark of what it was.
 */
export function ShareBar({ label, value, share, was, tone = "plain" }: { label: ReactNode; value: ReactNode; share: number; was?: number; tone?: "plain" | "attention" | "positive" | "negative" }) {
  const colour = { plain: "bg-foreground", attention: "bg-attention", positive: "bg-positive", negative: "bg-negative" }[tone];
  const scale = (n: number) => ({ transform: `scaleX(${Math.min(100, Math.max(0, n)) / 100})` });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 text-[0.9375rem]">
      <span>{label}</span>
      <span className="figure">{value}</span>
      <span aria-hidden className="relative col-span-2 h-2.5 overflow-hidden rounded bg-surface">
        <span data-motion="grow" className="absolute inset-0">
          {was !== undefined && <span className="absolute inset-0 origin-left bg-border-strong/50" style={scale(was)} />}
          <span className={`absolute inset-0 origin-left transition-transform duration-(--roll) ease-(--ease-snap) ${colour}`} style={scale(share)} />
        </span>
      </span>
    </div>
  );
}
