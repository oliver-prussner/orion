import Link from "next/link";
import type { ReactNode } from "react";
import type { PortfolioSnapshot } from "@/core/portfolio";
import { Empty } from "@/lib/ui/kit";

/** True until the first trade is in: there is nothing to work a portfolio screen out from. */
export const nothingTraded = ({ accounts }: Pick<PortfolioSnapshot, "accounts">) => accounts.every((a) => a.transactionCount === 0);

/** A portfolio screen before there are trades: what it will show, and the one step that starts it. */
export function NoTrades({ hasAccount = false, children }: { hasAccount?: boolean; children: ReactNode }) {
  return (
    <div className="mt-6">
      <Empty
        action={
          <Link className="btn-primary" href="/portfolio/trades">
            {hasAccount ? "Add your trades" : "Add your account"}
          </Link>
        }
      >
        {children}
      </Empty>
    </div>
  );
}
