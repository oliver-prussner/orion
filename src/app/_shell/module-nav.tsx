"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { findActiveModule, MODULES } from "./modules";

export function ModuleNav() {
  const active = findActiveModule(usePathname());

  return (
    <nav aria-label="Modules" className="flex gap-1 overflow-x-auto px-3 py-2 md:flex-col md:overflow-visible md:px-3 md:py-4">
      {MODULES.map((m) => {
        const isActive = m.slug === active?.slug;
        return (
          <Link
            key={m.slug}
            href={m.href}
            aria-current={isActive ? "page" : undefined}
            className={`whitespace-nowrap rounded-md px-3 py-2 text-sm transition-colors ${
              isActive ? "bg-accent text-accent-foreground" : "text-muted hover:bg-surface hover:text-foreground"
            }`}
          >
            {m.label}
          </Link>
        );
      })}
    </nav>
  );
}
