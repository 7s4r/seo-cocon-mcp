export interface Robots {
  isAllowed(url: URL): boolean;
  crawlDelayMs: number;
  sitemaps: string[];
}

interface Group {
  agents: string[];
  rules: { allow: boolean; pattern: string }[];
  delay: number;
}

/** Parse a robots.txt file (RFC 9309) for one crawler name. */
export function parseRobots(text: string, agent: string): Robots {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let group: Group | undefined;
  let readingAgents = false;

  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.split("#", 1)[0];
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === "sitemap") {
      if (value) sitemaps.push(value);
      continue;
    }
    if (field === "user-agent") {
      if (!group || !readingAgents) groups.push((group = { agents: [], rules: [], delay: 0 }));
      group.agents.push(value.toLowerCase());
      readingAgents = true;
      continue;
    }
    readingAgents = false;
    if (!group) continue;
    if ((field === "allow" || field === "disallow") && value) {
      group.rules.push({ allow: field === "allow", pattern: value });
    } else if (field === "crawl-delay") {
      group.delay = Math.max(0, Number(value) || 0);
    }
  }

  const own = groups.filter((g) => g.agents.includes(agent.toLowerCase()));
  const applied = own.length > 0 ? own : groups.filter((g) => g.agents.includes("*"));
  const rules = applied.flatMap((g) => g.rules);

  return {
    sitemaps,
    crawlDelayMs: Math.max(0, ...applied.map((g) => g.delay)) * 1000,
    isAllowed(url) {
      const path = url.pathname + url.search;
      let best = { length: -1, allow: true };
      for (const { allow, pattern } of rules) {
        if (!matches(pattern, path)) continue;
        // The longest rule wins, and Allow wins a tie.
        if (pattern.length > best.length || (pattern.length === best.length && allow)) {
          best = { length: pattern.length, allow };
        }
      }
      return best.allow;
    },
  };
}

/** Match `*` and a final `$` without a regular expression, as the pattern comes from the site. */
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$");
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(parts[0])) return false;
  let position = parts[0].length;
  if (parts.length === 1) return !anchored || position === path.length;

  const last = parts.pop()!;
  for (const part of parts.slice(1)) {
    const found = path.indexOf(part, position);
    if (found < 0) return false;
    position = found + part.length;
  }
  if (anchored) return path.length - last.length >= position && path.endsWith(last);
  return path.indexOf(last, position) >= 0;
}
