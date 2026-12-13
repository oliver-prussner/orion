/** Describes one of Orion's nine modules for navigation and placeholder screens. */
export type ModuleInfo = {
  slug: string;
  label: string;
  href: string;
  summary: string;
  /** Roadmap milestone (docs/ROADMAP.md) where the module's first real version is built. */
  plannedMilestone: string;
};
