import type { CrawlResult, Page } from "./crawl.js";

export interface Orphan {
  page: Page;
  suggestions: Page[];
}

export interface Analysis {
  /** Every known URL was visited, so an orphan is certain and not only likely. */
  complete: boolean;
  /** In the sitemap, indexable, and linked from no visited page. */
  orphans: Orphan[];
  /** Linked, but only from pages that cannot be reached from the home page. */
  unreachable: Orphan[];
  broken: { url: string; status: number; sources: string[] }[];
  sitemapIssues: { url: string; reason: string }[];
}

export function analyze(crawl: CrawlResult): Analysis {
  const { pages, home, sitemapUrls } = crawl;

  /** Follow redirects and canonical URLs to the page that search engines keep. */
  const resolve = (url: string): string => {
    const seen = new Set<string>();
    while (!seen.has(url)) {
      seen.add(url);
      const target = pages.get(url)?.pointsTo;
      if (!target || !pages.has(target)) break;
      url = target;
    }
    return url;
  };

  const inbound = new Map<string, Set<string>>();
  const outbound = new Map<string, Set<string>>();
  for (const page of pages.values()) {
    const source = resolve(page.url);
    for (const link of page.links) {
      const target = resolve(link);
      if (target === source) continue;
      add(inbound, target, source);
      add(outbound, source, target);
    }
  }

  const reachable = new Set([resolve(home)]);
  for (const url of reachable) for (const target of outbound.get(url) ?? []) reachable.add(target);

  const indexable = (page: Page) => page.status === 200 && page.isHtml && !page.noindex && !page.pointsTo;
  const sources = [...pages.values()].filter((page) => indexable(page) && reachable.has(page.url));
  const suggest = createSuggester([...pages.values()].filter(indexable));
  const orphans: Orphan[] = [];
  const unreachable: Orphan[] = [];
  const sitemapIssues: Analysis["sitemapIssues"] = [];

  for (const url of sitemapUrls) {
    if (crawl.blocked.has(url)) sitemapIssues.push({ url, reason: "blocked by robots.txt" });
    const failure = crawl.failed.get(url);
    if (failure) sitemapIssues.push({ url, reason: `could not be read (${failure})` });
    const page = pages.get(url);
    if (!page) continue;
    if (page.status >= 300 && page.status < 400) sitemapIssues.push({ url, reason: `redirects to ${page.pointsTo}` });
    else if (page.status !== 200) sitemapIssues.push({ url, reason: `HTTP ${page.status}` });
    else if (page.noindex) sitemapIssues.push({ url, reason: "noindex" });
    else if (page.pointsTo) sitemapIssues.push({ url, reason: `canonical is ${page.pointsTo}` });
    if (!indexable(page) || reachable.has(url)) continue;
    const list = inbound.has(url) ? unreachable : orphans;
    list.push({ page, suggestions: suggest(page, sources) });
  }

  const broken: Analysis["broken"] = [];
  for (const page of pages.values()) {
    if (page.status < 400 || !inbound.has(page.url)) continue;
    broken.push({ url: page.url, status: page.status, sources: [...inbound.get(page.url)!] });
  }

  return {
    complete: crawl.remaining === 0 && crawl.failed.size === 0,
    orphans,
    unreachable,
    broken,
    sitemapIssues,
  };
}

function add(map: Map<string, Set<string>>, key: string, value: string) {
  const set = map.get(key);
  if (set) set.add(value);
  else map.set(key, new Set([value]));
}

const STOPWORDS = new Set(
  ("the and for with from your you our are how what why when who that this into not all can " +
    "les des une aux pour par sur dans avec sans votre vos nos est sont que qui quoi comment pourquoi quand plus son ses")
    .split(" ")
);

function words(page: Page): Set<string> {
  let path = new URL(page.url).pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep the encoded path.
  }
  const text = `${page.title} ${page.heading} ${path}`.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return new Set((text.match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((word) => !STOPWORDS.has(word)));
}

/** Rank pages by the words they share in title, heading and path. Rare words weigh more. */
function createSuggester(pages: Page[]) {
  const index = new Map(pages.map((page) => [page.url, words(page)]));
  const frequency = new Map<string, number>();
  for (const set of index.values()) for (const word of set) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  const weight = (word: string) => Math.log(pages.length / frequency.get(word)!);

  return (orphan: Page, sources: Page[]): Page[] => {
    const own = index.get(orphan.url)!;
    return sources
      .map((page) => {
        const other = index.get(page.url)!;
        let shared = 0;
        for (const word of own) if (other.has(word)) shared += weight(word);
        return { page, score: shared / Math.sqrt(other.size || 1) };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map(({ page }) => page);
  };
}
