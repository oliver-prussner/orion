import type { ReactNode } from "react";

/**
 * Something went wrong: what happened in plain words, and a way on. For "nothing
 * here yet" use Empty in kit.tsx, for "still loading" LoadingScreen.
 */
export function Problem({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div role="alert" className="card flex flex-col items-start gap-3 p-5 text-[0.9375rem]">
      <svg aria-hidden viewBox="0 0 24 24" className="size-7 text-negative" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5M12 16.5h.01" />
      </svg>
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        <div className="mt-1 text-muted">{children}</div>
      </div>
      {action && <div className="mt-1 flex flex-wrap items-center gap-3">{action}</div>}
    </div>
  );
}
