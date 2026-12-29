/**
 * Approximate GICS sector for a US SIC industry code (issue #187).
 *
 * SIC (the SEC's 1987 industry codes) and GICS (the sectors Orion uses) do not
 * line up exactly, so this is a best guess, recorded with its SIC code as the
 * source. A sector set by hand always wins and is never overwritten. Known
 * misfits: internet companies filed under 7370-7379 (for example search or
 * social media) land in Information Technology, where GICS puts them in
 * Communication Services; set those by hand. 7389, "business services not
 * elsewhere classified", holds card networks beside call centres, so it says
 * nothing about the sector and gives none.
 */

export type GicsSector =
  | "Communication Services"
  | "Consumer Discretionary"
  | "Consumer Staples"
  | "Energy"
  | "Financials"
  | "Health Care"
  | "Industrials"
  | "Information Technology"
  | "Materials"
  | "Real Estate"
  | "Utilities";

/** Inclusive SIC ranges, most specific first: the first range that holds the code wins. */
const RANGES: readonly (readonly [from: number, to: number, sector: GicsSector])[] = [
  // Specific carve-outs inside wider groups.
  [2830, 2836, "Health Care"], // drugs, biological products
  [2840, 2844, "Consumer Staples"], // soap, detergents, cosmetics
  [3570, 3579, "Information Technology"], // computers and office equipment
  [3630, 3639, "Consumer Discretionary"], // household appliances
  [3650, 3652, "Consumer Discretionary"], // household audio and video
  [3710, 3716, "Consumer Discretionary"], // motor vehicles
  [3750, 3751, "Consumer Discretionary"], // motorcycles and bicycles
  [3840, 3851, "Health Care"], // medical instruments and supplies
  [4950, 4959, "Industrials"], // waste management
  [5120, 5122, "Health Care"], // drug wholesale
  [5140, 5149, "Consumer Staples"], // grocery wholesale
  [5400, 5499, "Consumer Staples"], // food stores
  [5912, 5912, "Consumer Staples"], // drug stores
  [6798, 6798, "Real Estate"], // real estate investment trusts
  [7310, 7319, "Communication Services"], // advertising
  [7370, 7379, "Information Technology"], // computer programming, software, data processing
  [8731, 8731, "Health Care"], // commercial biological research
  // Wide groups.
  [100, 999, "Consumer Staples"], // agriculture, forestry, fishing
  [1000, 1099, "Materials"], // metal mining
  [1200, 1399, "Energy"], // coal, oil and gas
  [1400, 1499, "Materials"], // non-metallic minerals
  [1500, 1799, "Industrials"], // construction
  [2000, 2199, "Consumer Staples"], // food, beverages, tobacco
  [2200, 2399, "Consumer Discretionary"], // textiles and apparel
  [2400, 2499, "Materials"], // lumber and wood
  [2500, 2599, "Consumer Discretionary"], // furniture
  [2600, 2699, "Materials"], // paper
  [2700, 2799, "Communication Services"], // printing and publishing
  [2800, 2899, "Materials"], // chemicals
  [2900, 2999, "Energy"], // petroleum refining
  [3000, 3099, "Materials"], // rubber and plastics
  [3100, 3199, "Consumer Discretionary"], // leather goods
  [3200, 3399, "Materials"], // stone, glass, primary metals
  [3400, 3599, "Industrials"], // fabricated metal, industrial machinery
  [3600, 3629, "Industrials"], // electrical industrial equipment
  [3640, 3649, "Industrials"], // lighting and wiring
  [3660, 3699, "Information Technology"], // communications equipment, semiconductors, electronics
  [3700, 3799, "Industrials"], // aircraft, ships, rail and other transport equipment
  [3800, 3899, "Information Technology"], // measuring and photographic instruments
  [3900, 3999, "Consumer Discretionary"], // jewellery, toys, sporting goods
  [4000, 4799, "Industrials"], // transport and logistics
  [4800, 4899, "Communication Services"], // telecommunications and broadcasting
  [4900, 4999, "Utilities"], // electricity, gas, water
  [5000, 5199, "Industrials"], // wholesale distribution
  [5200, 5999, "Consumer Discretionary"], // retail
  [6000, 6499, "Financials"], // banks, credit, brokers, insurance
  [6500, 6599, "Real Estate"], // real estate
  [6700, 6799, "Financials"], // holding and investment offices
  [7000, 7299, "Consumer Discretionary"], // hotels, personal services
  [7300, 7399, "Industrials"], // business services
  [7500, 7599, "Consumer Discretionary"], // car repair and rental
  [7800, 7899, "Communication Services"], // film and television
  [7900, 7999, "Consumer Discretionary"], // amusement and recreation
  [8000, 8099, "Health Care"], // health services
  [8100, 8199, "Industrials"], // legal services
  [8200, 8299, "Consumer Discretionary"], // education
  [8700, 8799, "Industrials"], // engineering, research, management services
];

/** The leftovers code: companies of any sector file under it. */
const CATCH_ALL = 7389;

/** The sector for a SIC code, or null when there is no sensible match (for example 9995, blank-cheque companies). */
export function sectorForSic(sic: string): GicsSector | null {
  if (!/^\d{3,4}$/.test(sic)) return null;
  const code = Number(sic);
  if (code === CATCH_ALL) return null;
  for (const [from, to, sector] of RANGES) if (code >= from && code <= to) return sector;
  return null;
}
