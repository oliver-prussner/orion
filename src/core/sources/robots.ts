/**
 * Whether a site's robots.txt lets an automated reader open a path (RFC 9309):
 * the group that names the reader, else the group for everyone; the longest
 * matching rule wins, and "allow" wins a tie. Pure.
 */

interface Group {
  readonly agents: string[];
  readonly rules: { allow: boolean; path: string }[];
}

function groupsOf(text: string): Group[] {
  const groups: Group[] = [];
  let open: Group | null = null;
  let inAgents = false;
  for (const raw of text.split(/\r?\n/)) {
    const match = /^\s*([a-z-]+)\s*:\s*(.*)$/i.exec(raw.replace(/#.*/, ""));
    if (!match) continue;
    const key = match[1]!.toLowerCase();
    const value = match[2]!.trim();
    if (key === "user-agent") {
      if (!open || !inAgents) groups.push((open = { agents: [], rules: [] }));
      open.agents.push(value.toLowerCase());
      inAgents = true;
    } else if (key === "allow" || key === "disallow") {
      inAgents = false;
      if (open && value !== "") open.rules.push({ allow: key === "allow", path: value });
    }
  }
  return groups;
}

/** True when a rule's path, with * and a closing $, matches from the start of the address. No regular expression: a site writes these rules. */
function matches(rule: string, path: string): boolean {
  const toEnd = rule.endsWith("$");
  const parts = (toEnd ? rule.slice(0, -1) : rule).split("*");
  if (!path.startsWith(parts[0]!)) return false;
  let at = parts[0]!.length;
  for (const [i, part] of parts.slice(1).entries()) {
    const last = i === parts.length - 2;
    if (last && toEnd) return path.length - part.length >= at && path.endsWith(part);
    const next = path.indexOf(part, at);
    if (next === -1) return false;
    at = next + part.length;
  }
  return !toEnd || at === path.length;
}

export function robotsAllow(text: string, agent: string, path: string): boolean {
  const groups = groupsOf(text);
  const named = groups.filter((g) => g.agents.includes(agent.toLowerCase()));
  const rules = (named.length > 0 ? named : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  let best: { allow: boolean; path: string } | null = null;
  for (const rule of rules) {
    if (!matches(rule.path, path)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return best?.allow ?? true;
}
