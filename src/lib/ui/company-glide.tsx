"use client";

import { useParams } from "next/navigation";
import { useEffect, useSyncExternalStore, ViewTransition, type ReactNode } from "react";

/** Names and prices already on a list, so a company's screen can open with them while the rest loads. */
const seen = new Map<string, { name?: string; price?: string }>();

/**
 * A company's name or price on a list and on its own screen (D-072). Tapping the
 * row slides it to its place at the top of the company. Use each at most once
 * per company on a screen: two with the same name cannot both move.
 */
export function CompanyGlide({ id, part, text, className }: { id: string; part: "name" | "price"; text: string; className?: string }) {
  useEffect(() => {
    seen.set(id, { ...seen.get(id), [part]: text });
  }, [id, part, text]);
  return (
    <Glide id={id} part={part}>
      <span className={`inline-block ${className ?? ""}`}>{text}</span>
    </Glide>
  );
}

function Glide({ id, part, children }: { id: string; part: string; children: ReactNode }) {
  return (
    <ViewTransition name={`company-${part}-${id}`} share="glide" default="none">
      {children}
    </ViewTransition>
  );
}

const never = () => () => {};

/** What a company's screen shows while it loads: its name and price when they were just on a list, and grey blocks for the rest. */
export function CompanyWaiting() {
  const { securityId } = useParams<{ securityId: string }>();
  const known = useSyncExternalStore(never, () => seen.get(securityId), () => undefined);
  return (
    <div role="status">
      <span className="sr-only">Loading the company</span>
      <div aria-hidden className="mt-9 flex items-start justify-between gap-4">
        {known?.name ? (
          <Glide id={securityId} part="name">
            <span className="inline-block min-w-0 text-[1.6875rem] leading-tight font-bold tracking-tight">{known.name}</span>
          </Glide>
        ) : (
          <span className="waiting h-8 w-44" />
        )}
        {known?.price && (
          <Glide id={securityId} part="price">
            <span className="figure-lg inline-block shrink-0 text-xl font-bold">{known.price}</span>
          </Glide>
        )}
      </div>
      <div aria-hidden className="waiting mt-14 h-11" />
      <div aria-hidden className="waiting mt-6 h-32" />
      <div aria-hidden className="waiting mt-6 h-48" />
    </div>
  );
}
