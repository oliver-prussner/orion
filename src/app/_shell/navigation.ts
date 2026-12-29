import { findActiveModule } from "./modules";

/**
 * How the screens are reached (D-069). The nine modules are how Orion is built;
 * these five places are how ollie moves around it: a bar at the bottom of a
 * phone, a side menu on a computer. Everything else is listed on More.
 */
export interface Place {
  id: "today" | "portfolio" | "companies" | "watchlist" | "more";
  label: string;
  href: string;
}

export const PLACES: readonly Place[] = [
  { id: "today", label: "Today", href: "/" },
  { id: "portfolio", label: "Portfolio", href: "/portfolio" },
  { id: "companies", label: "Companies", href: "/research" },
  { id: "watchlist", label: "Watchlist", href: "/watchlists" },
  { id: "more", label: "More", href: "/more" },
];

export interface MoreGroup {
  title: string;
  links: readonly { label: string; hint: string; href: string }[];
}

export const MORE: readonly MoreGroup[] = [
  {
    title: "Find ideas",
    links: [
      { label: "Discover", hint: "Companies Orion has found, and screens you can run", href: "/research/discover" },
      { label: "Compare", hint: "Two or more companies side by side", href: "/comparisons" },
      { label: "What companies are worth", hint: "Your valuations, and a new one", href: "/valuation" },
    ],
  },
  {
    title: "Keep up",
    links: [
      { label: "Waiting for you", hint: "What Claude prepared, one press for each", href: "/research/waiting" },
      { label: "Weekly briefing", hint: "The last seven days on one page", href: "/briefing" },
      { label: "Alerts", hint: "What Orion watches for, and what it found", href: "/automations" },
      { label: "How good are Orion's calls?", hint: "How past predictions turned out", href: "/research/scorecard" },
    ],
  },
  {
    title: "Your account",
    links: [
      { label: "Settings", hint: "Sign-in, CommSec emails and data sources", href: "/settings" },
      { label: "Ask Claude", hint: "Use Orion from a Claude chat", href: "/chat" },
    ],
  },
];

const within = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

/** The place a screen belongs to, or undefined where there is no menu (sign-in). */
export function activePlace(pathname: string): Place["id"] | undefined {
  if (pathname === "/" || within(pathname, "/digest")) return "today";
  // Reached from More too, but these screens lead back to Companies.
  if (within(pathname, "/research")) return "companies";
  if (within(pathname, "/more") || MORE.some((g) => g.links.some((l) => within(pathname, l.href)))) return "more";
  switch (findActiveModule(pathname)?.slug) {
    case "portfolio":
      return "portfolio";
    case "watchlists":
      return "watchlist";
    default:
      return undefined;
  }
}

/** Sign-in and connector consent stand alone: no menu leads anywhere useful from there. */
export function hidesMenu(pathname: string): boolean {
  return within(pathname, "/login") || within(pathname, "/oauth");
}
