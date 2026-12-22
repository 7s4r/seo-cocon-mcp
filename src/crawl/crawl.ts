import { type Fetcher, type FetchResult, assertPublicUrl } from "./net.js";
import { isNoindex, parseHtml, parseSitemap } from "./html.js";
import { parseRobots, type Robots } from "./robots.js";

const PAGE_BYTES = 2_000_000;
const SITEMAP_BYTES = 10_000_000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_SITEMAPS = 20;
const MAX_SITEMAP_URLS = 5000;
const MAX_KNOWN_URLS = 20_000;
const CONCURRENCY = 4;
const NOT_A_PAGE =
  /\.(?:avif|bmp|css|csv|docx?|gif|gz|ico|jpe?g|js|json|mp[34]|mov|pdf|png|pptx?|rss|svg|tiff?|txt|wav|webm|webp|woff2?|xlsx?|xml|zip)$/i;
const TRACKING = /^(?:utm_.*|gclid|fbclid|msclkid|mc_cid|mc_eid)$/i;

export interface Page {
  url: string;
  status: number;
  isHtml: boolean;
  title: string;
  heading: string;
  noindex: boolean;
  /** Where the page sends search engines: a redirect or another canonical URL. */
  pointsTo?: string;
  links: string[];
}

export interface CrawlResult {
  home: string;
  pages: Map<string, Page>;
  sitemapUrls: Set<string>;
  blocked: Set<string>;
  failed: Map<string, string>;
  /** Known URLs that were not visited because a limit was reached. */
  remaining: number;
  warnings: string[];
}

export interface CrawlOptions {
  fetcher: Fetcher;
  maxPages: number;
  sitemapUrl?: string;
  timeBudgetMs?: number;
  checkUrl?: (url: URL) => void;
}

const siteName = (url: URL) => url.hostname.replace(/^www\./, "");

export async function crawlSite(
  start: string,
  { fetcher, maxPages, sitemapUrl, timeBudgetMs = 45_000, checkUrl = assertPublicUrl }: CrawlOptions
): Promise<CrawlResult> {
  const deadline = Date.now() + timeBudgetMs;
  const get = (url: URL, maxBytes = PAGE_BYTES): Promise<FetchResult> => {
    const timeoutMs = Math.min(REQUEST_TIMEOUT_MS, deadline - Date.now());
    if (timeoutMs <= 0) return Promise.reject(new Error("Out of time"));
    return fetcher(url, { maxBytes, timeoutMs });
  };

  const startUrl = new URL(start);
  checkUrl(startUrl);
  const origin = await findOrigin(new URL("/", startUrl), get);
  const site = siteName(origin);
  const warnings: string[] = [];

  /** Turn a link into the one form used for this site, or undefined when it leaves the site. */
  const normalize = (link: string, base: string | URL = origin): string | undefined => {
    let url: URL;
    try {
      url = new URL(link, base);
    } catch {
      return undefined;
    }
    if (!/^https?:$/.test(url.protocol) || siteName(url) !== site || url.port !== origin.port) return undefined;
    url.protocol = origin.protocol;
    url.hostname = origin.hostname;
    url.username = url.password = url.hash = "";
    for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
    return url.href;
  };

  const robots = await readRobots(origin, get);
  const home = normalize("/")!;
  const sitemapUrls = await readSitemaps();

  const pages = new Map<string, Page>();
  const blocked = new Set<string>();
  const failed = new Map<string, string>();
  const known = new Set<string>();
  const linked: string[] = [];
  const fromSitemap: string[] = [];
  const enqueue = (url: string, queue: string[]) => {
    if (known.has(url) || known.size >= MAX_KNOWN_URLS || NOT_A_PAGE.test(new URL(url).pathname)) return;
    known.add(url);
    if (robots.isAllowed(new URL(url))) queue.push(url);
    else blocked.add(url);
  };

  enqueue(home, linked);
  let started = 0;
  let active = 0;
  let nextStart = 0;
  let sitemapQueued = false;

  await new Promise<void>((resolve) => {
    let waiting: NodeJS.Timeout | undefined;
    const pump = () => {
      for (;;) {
        const full = started >= maxPages || Date.now() >= deadline;
        // Links first, then the sitemap URLs that no link led to.
        if (!full && linked.length === 0 && active === 0 && !sitemapQueued) {
          sitemapQueued = true;
          for (const url of sitemapUrls) enqueue(url, fromSitemap);
        }
        const empty = linked.length + fromSitemap.length === 0;
        if (active === 0 && (full || empty)) return resolve();
        if (full || empty || active >= (robots.crawlDelayMs ? 1 : CONCURRENCY)) return;

        const wait = Math.min(nextStart, deadline) - Date.now();
        if (wait > 0) {
          waiting ??= setTimeout(() => {
            waiting = undefined;
            pump();
          }, wait);
          return;
        }
        nextStart = Date.now() + robots.crawlDelayMs;
        started++;
        active++;
        const url = (linked.shift() ?? fromSitemap.shift())!;
        visit(url)
          .catch((error: Error) => void failed.set(url, error.message))
          .finally(() => {
            active--;
            pump();
          });
      }
    };
    pump();
  });

  if (!sitemapQueued) for (const url of sitemapUrls) enqueue(url, fromSitemap);
  return { home, pages, sitemapUrls, blocked, failed, remaining: linked.length + fromSitemap.length, warnings };

  async function visit(url: string): Promise<void> {
    const response = await get(new URL(url));
    const page: Page = {
      url,
      status: response.status,
      isHtml: /html/i.test(response.headers["content-type"] ?? ""),
      title: "",
      heading: "",
      noindex: isNoindex(response.headers["x-robots-tag"]),
      links: [],
    };
    pages.set(url, page);

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.location;
      const target = location ? normalize(location, url) : undefined;
      page.pointsTo = target ?? location;
      if (target) enqueue(target, linked);
      return;
    }
    if (response.status !== 200 || !page.isHtml) return;

    const parsed = parseHtml(response.body);
    if (response.truncated) warnings.push(`${url} is very large: only its first 2 MB were read.`);
    page.title = parsed.title;
    page.heading = parsed.heading;
    page.noindex ||= parsed.noindex;
    const base = parsed.base ? resolveUrl(parsed.base, url) : url;
    if (parsed.canonical) {
      const canonical = normalize(parsed.canonical, base) ?? resolveUrl(parsed.canonical, base);
      if (canonical !== url) page.pointsTo = canonical;
    }
    const links = new Set<string>();
    for (const link of parsed.links) {
      const target = normalize(link, base);
      if (target && target !== url) links.add(target);
    }
    page.links = [...links];
    for (const link of links) enqueue(link, linked);
  }

  async function readSitemaps(): Promise<Set<string>> {
    const urls = new Set<string>();
    const declared = sitemapUrl ? [sitemapUrl] : robots.sitemaps.length > 0 ? robots.sitemaps : ["/sitemap.xml"];
    const queue = declared.map((url) => normalize(url)).filter((url) => url !== undefined);
    if (queue.length < declared.length) warnings.push("A sitemap hosted on another domain was ignored.");
    const seen = new Set<string>();
    let partial = false;

    while (queue.length > 0) {
      const url = queue.shift()!;
      if (seen.has(url)) continue;
      if (seen.size >= MAX_SITEMAPS || urls.size >= MAX_SITEMAP_URLS) {
        partial = true;
        break;
      }
      seen.add(url);
      try {
        let response = await get(new URL(url), SITEMAP_BYTES);
        const location = response.headers.location;
        if (response.status >= 300 && response.status < 400 && location) {
          const target = normalize(location, url);
          if (!target) throw new Error("it redirects to another domain");
          response = await get(new URL(target), SITEMAP_BYTES);
        }
        if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
        partial ||= response.truncated;
        const { isIndex, locations } = parseSitemap(response.body);
        for (const location of locations) {
          const target = normalize(location, url);
          if (!target) continue;
          if (isIndex) queue.push(target);
          else if (urls.size < MAX_SITEMAP_URLS) urls.add(target);
          else partial = true;
        }
      } catch (error) {
        warnings.push(`The sitemap ${url} could not be read: ${(error as Error).message}.`);
      }
    }
    if (partial) warnings.push("The sitemap is too large: only part of it was read.");
    return urls;
  }
}

/** Follow the redirects of the home page (http to https, apex to www) without leaving the site. */
async function findOrigin(home: URL, get: (url: URL) => Promise<FetchResult>): Promise<URL> {
  let url = home;
  for (let hop = 0; hop < 5; hop++) {
    const { status, headers } = await get(url);
    if (status < 300 || status >= 400 || !headers.location) return new URL("/", url);
    const next = new URL(headers.location, url);
    if (siteName(next) !== siteName(home)) {
      throw new Error(`${home.host} redirects to another site (${next.host}). Run the tool on that site instead`);
    }
    // Same host: a language or landing page redirect, handled by the crawl itself.
    if (next.origin === url.origin) return new URL("/", url);
    url = next;
  }
  throw new Error("The home page redirects too many times");
}

async function readRobots(origin: URL, get: (url: URL) => Promise<FetchResult>): Promise<Robots> {
  let url = new URL("/robots.txt", origin);
  for (let hop = 0; hop < 5; hop++) {
    const { status, headers, body } = await get(url);
    if (status >= 300 && status < 400 && headers.location) {
      const next = new URL(headers.location, url);
      if (siteName(next) !== siteName(origin)) break;
      url = next;
      continue;
    }
    // RFC 9309: a server error means that nothing may be crawled, a missing file that everything may.
    if (status >= 500) throw new Error(`robots.txt answers HTTP ${status}, so the site must not be crawled now`);
    return parseRobots(status === 200 ? body : "", "SeoTopicClustersBot");
  }
  return parseRobots("", "SeoTopicClustersBot");
}

function resolveUrl(link: string, base: string): string {
  try {
    return new URL(link, base).href;
  } catch {
    return base;
  }
}
