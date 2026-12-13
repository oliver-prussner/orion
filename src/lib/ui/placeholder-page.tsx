import type { ModuleInfo } from "@/lib/module-info";

/** Temporary screen for a module that has not been built yet. */
export function PlaceholderPage({ module }: { module: ModuleInfo }) {
  return (
    <section className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{module.label}</h1>
      <p className="mt-2 text-muted">{module.summary}</p>
      <p className="mt-8 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">
        Not built yet. Planned for roadmap milestone {module.plannedMilestone}.
      </p>
    </section>
  );
}
