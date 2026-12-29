import type { ReactNode } from "react";

/** Screens outside the app's menu: sign-in and connector consent. One card in the middle, nothing else to press. */
export function StandAlone({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-[calc(100dvh-7rem)] w-full max-w-[26rem] flex-col justify-center px-[1.125rem] py-8">
      <p className="mb-4 text-lg font-bold tracking-tight">Orion</p>
      <div className="card p-5 sm:p-7">
        <h1 className="text-[1.6875rem] leading-tight font-bold tracking-tight">{title}</h1>
        {intro && <p className="mt-1.5 text-[0.9375rem] text-muted">{intro}</p>}
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}
