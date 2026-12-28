import type { ReactNode } from "react";
import { PageTitle } from "@/lib/ui/kit";

/** The page can't be shown as asked: says why, under the usual title. */
export function Problem({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <PageTitle title="Valuation" back={{ href: "/valuation", label: "Valuations" }} />
      <p className="card p-4 text-[0.9375rem]">{children}</p>
      {action}
    </div>
  );
}
