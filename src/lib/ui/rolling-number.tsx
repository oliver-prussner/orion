"use client";

const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

/**
 * A figure whose digits turn once from the old value to the new one (D-072).
 * `text` is the finished, formatted figure ("$48,210", "−2.3%"): it is right from
 * the first moment, does not move when the screen opens, and screen readers only
 * ever hear the finished one. Use it where ollie changes a period or a scenario;
 * pass `still` while a finger drags along a chart, so figures change at once.
 */
export function RollingNumber({ text, still = false, className = "" }: { text: string; still?: boolean; className?: string }) {
  const characters = [...text];
  return (
    <span className={`figure ${className}`}>
      <span className="sr-only">{text}</span>
      <span aria-hidden className="inline-flex whitespace-pre" data-still={still || undefined}>
        {characters.map((c, i) => {
          // Counted from the right, so the cents stay the cents when a digit is added in front.
          const place = characters.length - i;
          return /\d/.test(c) ? (
            <span key={`d${place}`} className="digit" style={{ "--digit": c } as React.CSSProperties}>
              <span>
                {DIGITS.map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </span>
            </span>
          ) : (
            <span key={`c${place}`} className={c === "," ? "-mx-[0.13em]" : undefined}>
              {c}
            </span>
          );
        })}
      </span>
    </span>
  );
}
