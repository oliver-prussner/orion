"use client";

import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";

export interface PhoneTableRow {
  readonly id: string;
  /** One per column, the row's name first. */
  readonly cells: readonly ReactNode[];
  /** Shown under the row, as wide as the screen, when it is tapped. */
  readonly detail?: ReactNode;
}

/**
 * A table wider than a phone. The first column stays put while the rest slides
 * under it, the right edge fades until the end is reached, and a row with a
 * `detail` opens when tapped (one at a time). Keep it under about 300 rows.
 */
export function PhoneTable({ label, columns, rows, footer }: { label: string; columns: readonly ReactNode[]; rows: readonly PhoneTableRow[]; footer?: readonly ReactNode[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: true, end: true, width: 0 });
  const [open, setOpen] = useState<string | null>(null);
  const id = useId();

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => {
      const next = { start: el.scrollLeft < 2, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 4, width: el.clientWidth };
      setEdge((was) => (was.start === next.start && was.end === next.end && was.width === next.width ? was : next));
    };
    const size = new ResizeObserver(look);
    size.observe(el);
    if (el.firstElementChild) size.observe(el.firstElementChild);
    el.addEventListener("scroll", look, { passive: true });
    return () => {
      size.disconnect();
      el.removeEventListener("scroll", look);
    };
  }, []);

  const cell = (i: number) => (i === 0 ? "name" : undefined);
  return (
    <div className="phone-table card" data-moved={!edge.start || undefined} data-more={!edge.end || undefined} style={{ "--seen": `${edge.width}px` } as React.CSSProperties}>
      <div ref={box} className="overflow-x-auto overscroll-x-contain" role="region" aria-label={label} tabIndex={edge.start && edge.end ? undefined : 0}>
        <table aria-label={label}>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th key={i} scope="col" className={cell(i)}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const shown = open === r.id;
              return (
                <Fragment key={r.id}>
                  <tr>
                    {r.cells.map((c, i) =>
                      i > 0 ? (
                        <td key={i}>{c}</td>
                      ) : (
                        <th key={i} scope="row" className="name">
                          {r.detail ? (
                            <button type="button" aria-expanded={shown} aria-controls={`${id}-${r.id}`} onClick={() => setOpen(shown ? null : r.id)}>
                              <svg aria-hidden viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
                                <path d="M9 5l7 7-7 7" />
                              </svg>
                              <span>{c}</span>
                            </button>
                          ) : (
                            c
                          )}
                        </th>
                      ),
                    )}
                  </tr>
                  {r.detail && (
                    <tr className="detail">
                      <td colSpan={columns.length}>
                        <div id={`${id}-${r.id}`} className="folds" data-open={shown || undefined}>
                          <div>
                            <div className="seen">{r.detail}</div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          {footer && (
            <tfoot>
              <tr>
                {footer.map((c, i) =>
                  i > 0 ? (
                    <td key={i}>{c}</td>
                  ) : (
                    <th key={i} scope="row" className="name">
                      {c}
                    </th>
                  ),
                )}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
