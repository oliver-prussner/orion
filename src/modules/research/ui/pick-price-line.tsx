import type { CompanyPickPrice } from "@/core/research/pick-price";
import { priceText } from "@/core/finance";
import { datesInWords, fullDate } from "@/lib/ui/dates";

/** What the share price would have to do for this company to become one of Orion's picks. `said` are reasons the page already gives just above. */
export function PickPriceLine({ pick, said = [] }: { pick: CompanyPickPrice; said?: readonly string[] }) {
  const { result, currency } = pick;
  if (result.kind === "now") return <p>Good enough to be one of Orion&apos;s picks at today&apos;s price.</p>;
  if (result.kind === "at") {
    return (
      <p>
        <span className="font-medium">
          Becomes one of Orion&apos;s picks at about {priceText(result.price, currency)}
        </span>
        <span className="text-muted">
          {" "}
          · {result.fall.times(100).toFixed(0)}% below the price of {priceText(pick.price, currency)} on {fullDate(pick.priceDate)}, if nothing else changes.
        </span>
      </p>
    );
  }
  const reasons = result.reasons.filter((r) => !said.includes(r));
  return (
    <p className="text-muted">
      Even at half today&apos;s price this would not be one of Orion&apos;s picks{result.bestScore ? `: the most it would score is ${result.bestScore.toFixed(0)} out of 100` : ""}.
      {reasons.length > 0 ? ` ${datesInWords(reasons.join(" "), pick.priceDate)}` : ""}
    </p>
  );
}
