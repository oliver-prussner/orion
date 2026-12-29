/**
 * Company names as people write them. The ASX and SEC lists give many in
 * capitals only ("STEP ONE CLOTHING LIMITED"), which is slow to read on a
 * phone. Only a name with no small letters is changed, and only its capitals:
 * matching names between sources ignores capitals, so nothing else depends on
 * it. Pure.
 */

const SMALL = new Set(["and", "of", "the", "for", "in", "de", "to", "on"]);
/** Kept in capitals although they have a vowel. */
const CAPITALS = new Set(["USA", "US", "UK", "NZ", "AI", "ASX", "ETF", "REIT", "SPDR", "PLC", "LLC", "LP", "LLP", "NV", "SA", "AG", "SE", "II", "III", "IV", "NEXTDC", "IDP", "AMP", "ANZ", "IAG", "AGL", "APA", "ALS", "IGO", "ARB"]);
/** Written with one capital although they have no vowel. */
const NO_VOWEL = new Set(["LTD", "MT", "ST", "DR", "MR", "BROS", "SYD"]);
/** Short first words that are words, not initials. */
const SHORT_WORDS = new Set(["AIR", "ONE", "NEW", "OIL", "BIG", "ACE", "RED", "SKY", "BAY", "SUN", "KEY", "ICE", "ART", "TOP", "OLD", "PET", "CAR", "ORE", "ION", "SEA", "BUY", "EGG", "ECO", "BIO", "GEO", "NEO", "PRO", "THE", "LA", "LE", "EL", "DE", "SAN", "LOS"]);

function word(w: string, first: boolean): string {
  if (!/[A-Z]/.test(w) || /\d/.test(w) || CAPITALS.has(w)) return w;
  if (!first && SMALL.has(w.toLowerCase())) return w.toLowerCase();
  if (!NO_VOWEL.has(w) && (w.length === 1 || !/[AEIOUY]/.test(w))) return w;
  if (first && w.length <= 3 && !SHORT_WORDS.has(w) && !NO_VOWEL.has(w)) return w;
  const lower = w.toLowerCase();
  if (/^mc[a-z]{3,}/.test(lower)) return `Mc${lower[2]!.toUpperCase()}${lower.slice(3)}`;
  return `${w[0]}${lower.slice(1)}`;
}

/** "STEP ONE CLOTHING LIMITED" becomes "Step One Clothing Limited"; a name with any small letter is left alone. */
export function readableCompanyName(name: string): string {
  if (/[a-z]/.test(name) || !/[A-Z]/.test(name)) return name;
  let first = true;
  // An apostrophe stays inside its word: "DOMINO'S" is "Domino's".
  return name.replace(/[A-Z0-9][A-Z0-9'’]*/g, (w) => {
    const out = word(w, first);
    first = false;
    return out;
  });
}
