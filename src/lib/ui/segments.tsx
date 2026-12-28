"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

const at = (count: number, index: number) => ({ "--count": count, "--at": Math.max(0, index) }) as CSSProperties;

/** A switch between a few choices on this screen. The marker slides to the chosen one. */
export function Segments<T extends string>({ label, options, value, onChange }: { label: string; options: readonly { id: T; label: ReactNode }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div role="group" aria-label={label} className="segments" style={at(options.length, options.findIndex((o) => o.id === value))}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The same switch when each choice has its own address. */
export function SegmentLinks({ label, links }: { label: string; links: readonly { href: string; label: ReactNode; current: boolean }[] }) {
  return (
    <nav aria-label={label} className="segments" style={at(links.length, links.findIndex((l) => l.current))}>
      {links.map((l) => (
        <Link key={l.href} href={l.href} scroll={false} aria-current={l.current ? "page" : undefined}>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
