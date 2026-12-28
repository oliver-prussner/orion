import { groupDigits as grouped } from "@/core/finance";

const MARKETS: Record<string, string> = { AU: "Australia", US: "United States" };
export const marketName = (country: string) => MARKETS[country] ?? country;
const TYPES: Record<string, string> = { stock: "Shares", etf: "ETFs" };
export const typeName = (type: string) => TYPES[type] ?? type;

export function Notice({ children }: { children: React.ReactNode }) {
  return <p className="mt-2 card px-4 py-3 text-sm text-muted">{children}</p>;
}

export { grouped };
