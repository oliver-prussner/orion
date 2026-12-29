/** A share of the whole, 0 to 1, with a mark at its target. Decorative: both figures are always written beside it. */
export function TargetBar({ share, target, over = false }: { share: number; target?: number; over?: boolean }) {
  const at = (v: number) => Math.min(Math.max(v, 0), 1) * 100;
  return (
    <div aria-hidden className="relative mt-2 h-2 rounded-sm bg-surface">
      <span data-motion="grow" className={`absolute inset-y-0 left-0 rounded-sm ${over ? "bg-negative" : "bg-foreground"}`} style={{ width: `${at(share)}%` }} />
      {target !== undefined && <span className="absolute -inset-y-1 -ml-px w-0.5 bg-muted ring-2 ring-card" style={{ left: `${at(target)}%` }} />}
    </div>
  );
}
