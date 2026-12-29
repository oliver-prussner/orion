import type { CompanyPickPrice } from "@/core/research/pick-price";
import { datesInWords, fullDate } from "@/lib/ui/dates";

/** What the share price would have to do for this company to become one of Orion's picks. */
export function PickPriceLine({ pick }: { pick: CompanyPickPrice }) {
  const { result, currency } = pick;
  if (result.kind === "now") return <p>Good enough to be one of Orion&apos;s picks at today&apos;s price.</p>;
  if (result.kind === "at") {
    return (
      <p>
        <span className="font-medium">
          Becomes one of Orion&apos;s picks at about {result.price.toFixed(2)} {currency}
        </span>
        <span className="text-muted">
          {" "}
          · {result.fall.times(100).toFixed(0)}% below the price of {pick.price.toFixed(2)} on {fullDate(pick.priceDate)}, if nothing else changes.
        </span>
      </p>
    );
  }
  return (
    <p className="text-muted">
      A lower price alone would not make this one of Orion&apos;s picks{result.bestScore ? `: the best it scores, down to half today's price, is ${result.bestScore.toFixed(0)} out of 100` : ""}.
      {result.reasons.length > 0 ? ` ${datesInWords(result.reasons.join(" "), pick.priceDate)}` : ""}
    </p>
  );
}
