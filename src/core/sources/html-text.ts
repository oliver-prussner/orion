/**
 * The readable text of a web page: one line a paragraph, list item or table
 * row, with table cells kept apart by " | " so that a figure stays beside its
 * label. Walks the page once, without regular expressions over the whole of
 * it, because anyone can write the page. Pure.
 */

/** Left out with everything inside them. */
const SKIPPED = new Set(["script", "style", "noscript", "template", "svg", "head", "ix:header"]);
const BLOCKS = new Set([
  "address", "article", "aside", "blockquote", "br", "caption", "dd", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "nav", "ol",
  "option", "p", "pre", "section", "table", "tbody", "tfoot", "thead", "tr", "ul",
]);
const NAMED: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", bull: "•", middot: "·", shy: "",
  euro: "€", pound: "£", yen: "¥", cent: "¢", copy: "©", reg: "®", trade: "™", times: "×", minus: "−", frac12: "½", frac14: "¼", frac34: "¾", deg: "°", plusmn: "±", sect: "§",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", kappa: "κ", lambda: "λ", mu: "μ", micro: "µ", omega: "ω", le: "≤", ge: "≥", laquo: "«", raquo: "»", sbquo: "‚", bdquo: "„", dagger: "†", permil: "‰", sup1: "¹", sup2: "²", sup3: "³", frasl: "⁄", zwnj: "", zwj: "",
};
/** Letters whose case the name carries: &AElig; is Æ and &aelig; is æ. */
const LETTERS: Readonly<Record<string, string>> = { aelig: "æ", AElig: "Æ", oslash: "ø", Oslash: "Ø", aring: "å", Aring: "Å", szlig: "ß", oelig: "œ", OElig: "Œ", eth: "ð", ETH: "Ð", thorn: "þ", THORN: "Þ" };
/** The rest are a letter and its accent, such as &Eacute; for É. */
const ACCENTS: Readonly<Record<string, string>> = { acute: "\u0301", grave: "\u0300", circ: "\u0302", uml: "\u0308", tilde: "\u0303", cedil: "\u0327", caron: "\u030c" };

function namedCharacter(name: string): string | undefined {
  const accented = /^([a-z])(acute|grave|circ|uml|tilde|cedil|caron)$/i.exec(name);
  return LETTERS[name] ?? (accented ? `${accented[1]}${ACCENTS[accented[2]!.toLowerCase()]}`.normalize("NFC") : NAMED[name.toLowerCase()]);
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8}\d{0,2});/gi, (whole, name: string) => {
    if (name[0] !== "#") return namedCharacter(name) ?? whole;
    const code = name[1]!.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : " ";
  });
}

export interface PageLink {
  readonly text: string;
  readonly url: string;
}

export interface HtmlText {
  readonly title: string | null;
  readonly lines: readonly string[];
  readonly links: readonly PageLink[];
}

const tidy = (s: string) => decodeEntities(s).replace(/\s+/g, " ").trim();

export function htmlText(html: string, baseUrl: string): HtmlText {
  // Plain letters only: lower-casing some others changes the length, and the two must stay in step.
  const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase());
  const lines: string[] = [];
  const links = new Map<string, string>();
  let row: string[] | null = null;
  let buffer: string[] = [];
  let link: { url: string; from: number } | null = null;
  /** How much was read when the last link closed: a link right behind it is a menu's next item. */
  let linkClosedAt = -1;

  const text = () => {
    const t = tidy(buffer.join(""));
    buffer = [];
    return t;
  };
  const endLine = () => {
    if (link) link.from = 0;
    const t = text();
    if (t !== "") lines.push(t);
  };
  const endCell = () => {
    if (link) link.from = 0;
    const t = text();
    if (t !== "") row!.push(t);
  };
  const endRow = () => {
    if (!row) return;
    endCell();
    if (row.length > 0) lines.push(row.join(" | "));
    row = null;
  };

  const titleStart = lower.indexOf("<title");
  const titleOpen = titleStart === -1 ? -1 : lower.indexOf(">", titleStart);
  const titleEnd = titleOpen === -1 ? -1 : lower.indexOf("</title", titleOpen);
  const title = titleEnd === -1 ? null : tidy(html.slice(titleOpen + 1, titleEnd)) || null;

  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open === -1) {
      buffer.push(html.slice(at));
      break;
    }
    if (open > at) buffer.push(html.slice(at, open));
    if (html.startsWith("<!--", open)) {
      const end = html.indexOf("-->", open + 4);
      if (end === -1) break;
      at = end + 3;
      continue;
    }
    const name = /^<\/?([a-z][a-z0-9:-]*)/.exec(lower.slice(open, open + 40));
    if (!name && html[open + 1] !== "!" && html[open + 1] !== "?") {
      buffer.push("<"); // A plain "less than" sign.
      at = open + 1;
      continue;
    }
    const close = html.indexOf(">", open);
    if (close === -1) break;
    at = close + 1;
    if (!name) continue;
    const tag = name[1]!;
    const ending = html[open + 1] === "/";
    if (SKIPPED.has(tag)) {
      if (ending || html[close - 1] === "/") continue;
      const end = lower.indexOf(`</${tag}`, at);
      if (end === -1) {
        if (tag === "head") continue; // A page that never closes its head: read on.
        break;
      }
      const after = html.indexOf(">", end);
      if (after === -1) break;
      at = after + 1;
    } else if (tag === "a") {
      if (link) {
        const words = tidy(buffer.slice(link.from).join(""));
        if (words !== "" && !links.has(link.url)) links.set(link.url, words.slice(0, 200));
        link = null;
      }
      if (ending) linkClosedAt = buffer.length;
      else if (buffer.length > 0 && linkClosedAt === buffer.length) buffer.push(" ");
      const href = ending ? null : /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(html.slice(open, Math.min(close, open + 4000)));
      if (href) {
        try {
          const url = new URL(decodeEntities(href[1] ?? href[2] ?? href[3] ?? "").trim(), baseUrl);
          url.hash = "";
          if (url.protocol === "https:" && url.toString() !== baseUrl) link = { url: url.toString(), from: buffer.length };
        } catch {
          // Not an address.
        }
      }
    } else if (tag === "tr") {
      endRow();
      endLine();
      if (!ending) row = [];
    } else if ((tag === "td" || tag === "th") && row) {
      endCell();
    } else if (tag === "table") {
      endRow();
      endLine();
    } else if (BLOCKS.has(tag)) {
      if (row) buffer.push(" "); // A paragraph inside a cell stays in its cell.
      else endLine();
    }
  }
  endRow();
  endLine();
  return { title, lines, links: [...links].map(([url, words]) => ({ text: words, url })) };
}
