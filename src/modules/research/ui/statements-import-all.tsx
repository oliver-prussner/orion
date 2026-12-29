"use client";

import { useState, type ReactNode } from "react";
import { Approval, type ApprovalResult } from "@/lib/ui/approval";

/** One yes for every set of accounts that passed the checks. The separate cards under it fold away once all are in. */
export function ImportAll({
  ids,
  action,
  list,
  children,
}: {
  ids: readonly string[];
  action: (previous: ApprovalResult, form: FormData) => Promise<ApprovalResult>;
  list: ReactNode;
  children: ReactNode;
}) {
  const [allIn, setAllIn] = useState(false);
  return (
    <>
      <div role="group" aria-label="Import all accounts">
        <Approval
          tag="Import"
          title={`${ids.length} sets of accounts pass Orion's checks`}
          label={`Import all ${ids.length}`}
          doneLabel="Imported"
          doneText={`${ids.length} sets of accounts imported. Ratios and valuations now use them.`}
          action={async (previous, form) => {
            const result = await action(previous, form);
            if (result.status === "done") setAllIn(true);
            return result;
          }}
          fields={{ id: ids }}
        >
          {list}
        </Approval>
      </div>
      <div className="folds" data-open={!allIn || undefined}>
        <div>{children}</div>
      </div>
    </>
  );
}
