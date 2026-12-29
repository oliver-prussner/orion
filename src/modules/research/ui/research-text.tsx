import { Fragment } from "react";

/**
 * Research text as written, with [C3] markers turned into links to the claim.
 * Rendered as plain paragraphs: no Markdown library is added for this (CLAUDE.md §3.8).
 */
export function ResearchText({ text }: { text: string }) {
  const paragraphs = text.split(/\n\s*\n/);
  return (
    <>
      {paragraphs.map((p, i) => (
        <p key={i} className="whitespace-pre-wrap">
          {p.split(/(\[C\d{1,4}\])/).map((piece, j, pieces) => {
            const ref = /^\[(C\d{1,4})\]$/.exec(piece)?.[1];
            return ref ? (
              <a key={j} href={`#${ref}`} className={`align-super text-xs text-accent underline${pieces[j - 1] === "" && j > 1 ? " ml-1" : ""}`}>
                {ref}
              </a>
            ) : (
              // A marker stays on the line of the word it backs up.
              <Fragment key={j}>{j < pieces.length - 1 ? piece.replace(/ +$/, "\u00a0") : piece}</Fragment>
            );
          })}
        </p>
      ))}
    </>
  );
}
