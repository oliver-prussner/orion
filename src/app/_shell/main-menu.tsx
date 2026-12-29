"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { activePlace, hidesMenu, MORE, PLACES, type Place } from "./navigation";

const ICONS: Record<Place["id"], React.ReactNode> = {
  today: <path d="M4 11l8-7 8 7M6 9.5V20h12V9.5" />,
  portfolio: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5V12l6 6" />
    </>
  ),
  companies: <path d="M5 20V8l7-4 7 4v12M9 20v-5h6v5M9 10.5h.01M15 10.5h.01" />,
  watchlist: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  more: <path d="M4 7h16M4 12h16M4 17h16" />,
};

function Icon({ id }: { id: Place["id"] }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-[22px] shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      {ICONS[id]}
    </svg>
  );
}

/** Phones: five places in thumb reach. Sits above the iPhone home bar. */
export function BottomBar() {
  const pathname = usePathname();
  if (hidesMenu(pathname)) return null;
  const active = activePlace(pathname);
  const at = PLACES.findIndex((p) => p.id === active);
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 flex border-t border-border bg-card/85 pr-[calc(0.375rem+env(safe-area-inset-right))] pl-[calc(0.375rem+env(safe-area-inset-left))] backdrop-blur-lg pb-[env(safe-area-inset-bottom)] md:hidden">
      {/* The marker slides to the place you tapped. */}
      <span
        aria-hidden
        className="absolute top-1 left-[calc(0.375rem+env(safe-area-inset-left))] -z-10 h-12 rounded-lg bg-surface transition-transform duration-(--move) ease-(--ease-snap)"
        style={{
          width: `calc((100% - 0.75rem - env(safe-area-inset-left) - env(safe-area-inset-right)) / ${PLACES.length})`,
          // A screen outside the five, such as "There's nothing here", marks none of them.
          transform: at < 0 ? undefined : `translateX(${100 * at}%)`,
          opacity: at < 0 ? 0 : 1,
        }}
      />
      {PLACES.map((p) => (
        <Link
          key={p.id}
          href={p.href}
          aria-current={p.id === active ? "page" : undefined}
          className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] ${p.id === active ? "font-semibold text-foreground" : "font-medium text-muted"}`}
        >
          <Icon id={p.id} />
          {p.label}
        </Link>
      ))}
    </nav>
  );
}

/** Computers: the same places at the side, with More's links spelled out. */
export function SideMenu() {
  const pathname = usePathname();
  if (hidesMenu(pathname)) return null;
  const active = activePlace(pathname);
  // The side menu also lists what a phone keeps under More: only one line is ever marked.
  const listed = MORE.some((g) => g.links.some((l) => pathname === l.href || pathname.startsWith(`${l.href}/`)));
  const item = (on: boolean) => `flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${on ? "bg-surface font-semibold text-foreground" : "font-medium text-muted hover:bg-surface hover:text-foreground"}`;
  return (
    <aside className="sticky top-0 hidden h-dvh w-[calc(15rem+env(safe-area-inset-left))] shrink-0 overflow-y-auto border-r border-border bg-card py-6 pr-3 pl-[calc(0.75rem+env(safe-area-inset-left))] md:block">
      <Link href="/" className="block px-3 pb-5 text-lg font-bold tracking-tight">
        Orion
      </Link>
      <nav aria-label="Main" className="flex flex-col gap-0.5">
        {PLACES.filter((p) => p.id !== "more").map((p) => (
          <Link key={p.id} href={p.href} aria-current={p.id === active && !listed ? "page" : undefined} className={item(p.id === active && !listed)}>
            <Icon id={p.id} />
            {p.label}
          </Link>
        ))}
        {MORE.map((g) => (
          <div key={g.title} role="group" aria-label={g.title} className="mt-5 flex flex-col gap-0.5">
            <span aria-hidden className="px-3 pb-1 text-xs text-muted">
              {g.title}
            </span>
            {g.links.map((l) => {
              const on = pathname === l.href || pathname.startsWith(`${l.href}/`);
              return (
                <Link key={l.href} href={l.href} aria-current={on ? "page" : undefined} className={item(on)}>
                  {l.label}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
    </aside>
  );
}
