/**
 * Company names as people write them. The ASX and SEC lists give many in
 * capitals only ("STEP ONE CLOTHING LIMITED"), which is slow to read on a
 * phone. Some arrive half done ("Ishares S&p 500 Etf", "Air Change Limited.."),
 * so known words and stray full stops at the end are put right in any name.
 * Matching names between sources ignores capitals and full stops, so nothing
 * else depends on it. Pure.
 */

const SMALL = new Set(["and", "of", "the", "for", "in", "de", "to", "on"]);
/** Kept in capitals although they have a vowel. */
const CAPITALS = new Set(["USA", "US", "UK", "NZ", "AI", "ASX", "ETF", "REIT", "SPDR", "ADR", "ADS", "PLC", "LLC", "LP", "LLP", "NV", "SA", "AG", "SE", "II", "III", "IV", "NEXTDC", "IDP", "AMP", "ANZ", "IAG", "AGL", "APA", "ALS", "IGO", "ARB"]);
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

/** Words the rules above, or the lists themselves, get wrong, as their owners write them. Each is changed only when written exactly like the key. */
const OWN_SPELLING: Readonly<Record<string, string>> = {
  CORP: "Corp", INC: "Inc", LTD: "Ltd", CO: "Co", Etf: "ETF", Etfs: "ETFs", Msci: "MSCI", Eafe: "EAFE", Ai: "AI", Hpa: "HPA", Ivf: "IVF", Edi: "EDI", Saas: "SaaS", Eto: "ETO", Cdi: "CDI", Rqi: "RQI",
  Ishares: "iShares", Vaneck: "VanEck", Jpmorgan: "JPMorgan", Wisetech: "WiseTech", Resmed: "ResMed", Iperionx: "IperionX", Nzme: "NZME", Pexa: "PEXA", Naos: "NAOS", Ebos: "EBOS", Pmet: "PMET", Seek: "SEEK", KFW: "KfW",
  RIO: "Rio", ZIP: "Zip", ROX: "Rox", HOT: "Hot", PAN: "Pan", WAY: "Way", PO: "Po", FAT: "Fat", CUE: "Cue", ELK: "Elk", ORA: "Ora",
};
/** SEC marks where some companies are incorporated: "WOLVERINE WORLD WIDE INC /DE/", "AMARIN CORP PLC\\UK", "Idexx Laboratories Inc /de". */
const STATE_MARK = /(\s*\/[A-Z]{2,3}\/|\s+\/[A-Za-z]{2,3}|\s*\\[A-Za-z]{2,3}\\?)$/;
/** Legal endings, which the lists sometimes write differently from the rest of the name: "BOSTON OMAHA Corp". */
const LEGAL_ENDING = /[\s,]+(Inc|Corp|Corporation|Ltd|Limited|Co|plc|Holdings)\.?$/;
const ROMAN = /^(X{0,3})(IX|IV|V?I{0,3})$/;

function ownSpelling(w: string): string {
  const known = Object.hasOwn(OWN_SPELLING, w) ? OWN_SPELLING[w]! : w;
  // Series numbers: "Turquoise Vii Trust". Two letters or fewer could be a word ("Xi", "Vi").
  return known === w && w.length > 2 && /^[XVI][xvi]+$/.test(w) && ROMAN.test(w.toUpperCase()) ? w.toUpperCase() : known;
}

/** Full stops at the end that belong to no short form: "Limited." and "Limited..", but not "Inc.", "Ltd." or "N.L.". */
function withoutStrayStop(name: string): string {
  const [, body, stops] = /^(.*?)(\.+)$/.exec(name.trim()) ?? [];
  if (!body || !stops) return name.trim();
  const last = body.split(/\s+/).at(-1)!;
  return /^(Inc|Corp|Ltd|Co)$/i.test(last) || last.includes(".") ? `${body}.` : body;
}

/** "STEP ONE LIMITED" becomes "Step One Clothing Limited". A name with small letters keeps them, apart from known words and stray full stops. */
export function readableCompanyName(name: string): string {
  return withoutStrayStop(capitalsOnly(name.replace(STATE_MARK, "")).replace(/S&p\b/g, "S&P").replace(/ And (?=\S)/g, " and ").replace(/[A-Za-z]+/g, ownSpelling));
}

/** Rewrites a name written in capitals only; any other is returned as it is. */
function capitalsOnly(name: string): string {
  if (!/[A-Z]/.test(name)) return name;
  if (/[a-z]/.test(name)) {
    // One word in capitals before the ending is how the company writes itself: "NVIDIA Corp".
    const ending = LEGAL_ENDING.exec(name);
    const rest = ending ? name.slice(0, ending.index) : "";
    return /^[^a-z]*[A-Z]{4,}[^a-z]*$/.test(rest) && /\s/.test(rest) ? capitalsOnly(rest) + name.slice(rest.length) : name;
  }
  let first = true;
  // An apostrophe stays inside its word: "DOMINO'S" is "Domino's".
  return name.replace(/[A-Z0-9][A-Z0-9'’]*/g, (w) => {
    const out = word(w, first);
    first = false;
    return out;
  });
}
