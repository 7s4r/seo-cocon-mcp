import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { analyze } from "../dist/crawl/analyze.js";
import { crawlSite } from "../dist/crawl/crawl.js";
import { createFetcher, isPublicAddress } from "../dist/crawl/net.js";
import { parseRobots } from "../dist/crawl/robots.js";
import { createServer } from "../dist/server.js";

const html = (title, links = [], head = "") => ({
  body: `<html><head><title>${title}</title>${head}</head><body><h1>${title}</h1>${links
    .map((href) => `<a href="${href}">x</a>`)
    .join("")}</body></html>`,
});
const sitemap = (...paths) => ({
  type: "application/xml",
  body: `<urlset>${paths.map((p) => `<url><loc>https://example.com${p}</loc></url>`).join("")}</urlset>`,
});
const redirect = (location, status = 301) => ({ status, headers: { location } });

/** A fake site: a path or a full URL gives its response. */
function site(routes) {
  const visited = [];
  const fetcher = async (url) => {
    visited.push(url.href);
    const route = routes[url.href] ?? routes[url.pathname + url.search] ?? { status: 404 };
    if (route.error) throw new Error(route.error);
    return {
      status: route.status ?? 200,
      headers: { "content-type": route.type ?? "text/html; charset=utf-8", ...route.headers },
      body: route.body ?? "",
      truncated: false,
    };
  };
  return { fetcher, visited };
}
async function audit(routes, options = {}) {
  const { fetcher, visited } = site(routes);
  const crawl = await crawlSite("https://example.com/", { fetcher, maxPages: 100, ...options });
  return { crawl, visited, ...analyze(crawl) };
}
const urls = (orphans) => orphans.map(({ page }) => new URL(page.url).pathname);

test("finds orphans, cut off pages and broken links", async () => {
  const result = await audit({
    "/": html("Home", ["/guides", "/gone", "https://other.com/x", "mailto:a@b.c", "/file.pdf"]),
    "/guides": html("Tax guides", ["/", "/guides/dates?utm_source=x#top"]),
    "/guides/dates": html("Tax filing dates"),
    "/orphan": html("Tax filing penalties", ["/island"]),
    "/island": html("Island"),
    "/sitemap.xml": sitemap("/", "/guides", "/guides/dates", "/orphan", "/island"),
  });
  assert.equal(result.complete, true);
  assert.deepEqual(urls(result.orphans), ["/orphan"]);
  assert.deepEqual(urls(result.unreachable), ["/island"]);
  assert.deepEqual(result.broken, [
    { url: "https://example.com/gone", status: 404, sources: ["https://example.com/"] },
  ]);
  assert.equal(new URL(result.orphans[0].suggestions[0].url).pathname, "/guides/dates");
  assert.ok(!result.visited.some((url) => url.includes("other.com") || url.endsWith(".pdf")));
});

test("a link to a redirect or to a canonical variant is a link to the final page", async () => {
  const result = await audit({
    "/": html("Home", ["/old", "/b?sort=1"]),
    "/old": redirect("/a"),
    "/a": html("A"),
    "/b?sort=1": html("B", [], '<link rel="canonical" href="/b">'),
    "/b": html("B"),
    "/sitemap.xml": sitemap("/a", "/b"),
  });
  assert.deepEqual(urls(result.orphans), []);
  assert.deepEqual(urls(result.unreachable), []);
});

test("reports sitemap URLs that should not be there instead of calling them orphans", async () => {
  const result = await audit({
    "/": html("Home"),
    "/moved": redirect("/"),
    "/hidden": html("Hidden", [], '<meta name="robots" content="noindex, follow">'),
    "/header": { ...html("Header"), headers: { "x-robots-tag": "noindex" } },
    "/private": html("Private"),
    "/robots.txt": { type: "text/plain", body: "User-agent: *\nDisallow: /private" },
    "/sitemap.xml": sitemap("/moved", "/hidden", "/header", "/private", "/missing"),
  });
  assert.deepEqual(result.orphans, []);
  assert.deepEqual(
    result.sitemapIssues.map(({ reason }) => reason),
    ["redirects to https://example.com/", "noindex", "noindex", "blocked by robots.txt", "HTTP 404"]
  );
  assert.ok(!result.visited.includes("https://example.com/private"));
});

test("a crawl cut short is not complete", async () => {
  const routes = {
    "/": html("Home", ["/a", "/b"]),
    "/a": html("A"),
    "/b": html("B", ["/c"]),
    "/c": html("C"),
    "/sitemap.xml": sitemap("/c"),
  };
  assert.equal((await audit(routes, { maxPages: 2 })).complete, false);
  assert.equal((await audit(routes)).complete, true);
  assert.equal((await audit({ ...routes, "/b": { error: "Timed out" } })).complete, false);
});

test("stops at the time budget", async () => {
  const { fetcher } = site({ "/": html("Home", ["/a"]), "/robots.txt": { body: "User-agent: *\nCrawl-delay: 60" } });
  const started = Date.now();
  const crawl = await crawlSite("https://example.com/", { fetcher, maxPages: 10, timeBudgetMs: 200 });
  assert.ok(Date.now() - started < 2000);
  assert.equal(crawl.pages.size, 1);
  assert.equal(crawl.remaining, 1);
});

test("follows http to https to www, and refuses another site", async () => {
  const { fetcher } = site({
    "http://example.com/": redirect("https://www.example.com/"),
    "https://www.example.com/": html("Home", ["http://example.com/a"]),
    "https://www.example.com/a": html("A"),
  });
  const crawl = await crawlSite("http://example.com/page", { fetcher, maxPages: 10 });
  assert.deepEqual([...crawl.pages.keys()], ["https://www.example.com/", "https://www.example.com/a"]);
  await assert.rejects(audit({ "/": redirect("https://other.com/") }), /another site/);
  await assert.rejects(audit({ "/": html("Home"), "/robots.txt": { status: 503 } }), /must not be crawled/);
});

test("reads robots.txt rules", () => {
  const robots = parseRobots(
    "User-agent: SeoTopicClustersBot\nUser-agent: Other\nDisallow: /a\nAllow: /a/ok\nDisallow: /*.php$\nDisallow: /x*y*z\n\nUser-agent: *\nDisallow: /\nSitemap: https://example.com/s.xml",
    "SeoTopicClustersBot"
  );
  const allowed = (path) => robots.isAllowed(new URL(path, "https://example.com"));
  assert.deepEqual(["/", "/a", "/a/ok", "/i.php", "/i.php?q", "/x1y2z3", "/x1z"].map(allowed), [true, false, true, false, true, false, true]);
  assert.deepEqual(robots.sitemaps, ["https://example.com/s.xml"]);
  assert.equal(parseRobots("User-agent: *\nDisallow: /", "SeoTopicClustersBot").isAllowed(new URL("https://example.com/")), false);
  assert.equal(parseRobots("User-agent: *\nDisallow:", "SeoTopicClustersBot").isAllowed(new URL("https://example.com/")), true);
});

test("tells public addresses from private ones", () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "fd00::1", "fe80::1", "64:ff9b::7f00:1", "2002:7f00:1::", "not an address"]) {
    assert.equal(isPublicAddress(address), false, address);
  }
  for (const address of ["8.8.8.8", "93.184.216.34", "2606:4700::1111"]) assert.equal(isPublicAddress(address), true, address);
});

test("refuses private hosts, other ports and other protocols", async () => {
  const options = { maxBytes: 1000, timeoutMs: 2000 };
  const fetcher = createFetcher();
  for (const url of ["http://127.0.0.1/", "http://2130706433/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://169.254.169.254/latest", "http://localhost/"]) {
    await assert.rejects(fetcher(new URL(url), options), /public address/, url);
  }
  await assert.rejects(fetcher(new URL("http://example.com:8080/"), options), /default ports/);
  await assert.rejects(fetcher(new URL("file:///etc/passwd"), options), /http and https/);
});

test("reads, unzips, cuts and times out over a real socket", async () => {
  const server = http.createServer((request, response) => {
    if (request.url === "/slow") return;
    if (request.url === "/gzip") {
      response.setHeader("content-encoding", "gzip");
      return response.end(gzipSync("x".repeat(5000)));
    }
    response.setHeader("content-type", "text/html; charset=iso-8859-1");
    response.end(Buffer.from("é", "latin1"));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://localhost:${server.address().port}`;
  const fetcher = createFetcher({ isAllowedAddress: () => true, checkUrl: () => {} });
  try {
    assert.equal((await fetcher(new URL(`${base}/`), { maxBytes: 100, timeoutMs: 2000 })).body, "é");
    const cut = await fetcher(new URL(`${base}/gzip`), { maxBytes: 100, timeoutMs: 2000 });
    assert.deepEqual([cut.body.length, cut.truncated], [100, true]);
    await assert.rejects(fetcher(new URL(`${base}/slow`), { maxBytes: 100, timeoutMs: 100 }), /Timed out/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("the tool returns a report that site text cannot break", async () => {
  const { fetcher } = site({
    "/": html("Home", ["/a"]),
    "/a": html("A"),
    "/orphan": html("Bad | title\n\n## Injected `heading`"),
    "/sitemap.xml": sitemap("/orphan"),
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([createServer({ fetcher }).connect(serverSide), client.connect(clientSide)]);
  const ok = await client.callTool({ name: "find_orphan_pages", arguments: { url: "https://example.com/" } });
  assert.match(ok.content[0].text, /Orphan pages: 1\n/);
  assert.match(ok.content[0].text, /\| https:\/\/example\.com\/orphan \| Bad title ## Injected heading \|/);
  const refused = await client.callTool({ name: "find_orphan_pages", arguments: { url: "https://user:pw@example.com/" } });
  assert.equal(refused.isError, true);
  await client.close();
});
