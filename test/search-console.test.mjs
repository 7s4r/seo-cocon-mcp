import assert from "node:assert/strict";
import { createHash, createVerify, generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { findOpportunities } from "../dist/search-console/analyze.js";
import { createSearchConsole, resolveSite } from "../dist/search-console/client.js";
import { login } from "../dist/search-console/login.js";
import { createServer } from "../dist/server.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const now = () => Date.parse("2026-06-30T12:00:00Z");
let folder;
before(async () => (folder = await mkdtemp(join(tmpdir(), "gsc-"))));
after(() => rm(folder, { recursive: true }));

async function credentials(content) {
  const path = join(folder, `${Math.random()}.json`);
  await writeFile(path, typeof content === "string" ? content : JSON.stringify(content));
  return path;
}
const serviceAccount = { type: "service_account", client_email: "bot@example.test", private_key: privateKey, private_key_id: "k1" };

/** A fake Google: `respond` gives the answer to a call, and every call is recorded. */
function google(respond) {
  const calls = [];
  const request = async (url, init) => {
    calls.push({ url: String(url), ...init });
    if (String(url).endsWith("/token")) return Response.json({ access_token: "t0ken" });
    const { status = 200, ...body } = respond(String(url), init.body && JSON.parse(init.body));
    return Response.json(body, { status });
  };
  return { calls, request };
}
const row = (query, page, impressions, position, clicks = 0) => ({ query, page, impressions, position, clicks });

test("signs in with a service account, read-only", async () => {
  const { calls, request } = google(() => ({
    siteEntry: [
      { siteUrl: "sc-domain:example.com", permissionLevel: "siteRestrictedUser" },
      { siteUrl: "https://other.com/", permissionLevel: "siteUnverifiedUser" },
    ],
  }));
  const api = await createSearchConsole({ path: await credentials(serviceAccount), request, now });
  assert.deepEqual((await api.listSites()).map((s) => s.siteUrl), ["sc-domain:example.com"]);

  const [header, claims, signature] = calls[0].body.get("assertion").split(".");
  assert.ok(createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, signature, "base64url"));
  const decoded = JSON.parse(Buffer.from(claims, "base64url"));
  assert.equal(decoded.scope, "https://www.googleapis.com/auth/webmasters.readonly");
  assert.equal(decoded.exp - decoded.iat, 3600);
  assert.equal(calls[1].headers.Authorization, "Bearer t0ken");
});

test("signs in with an authorized user file", async () => {
  const { calls, request } = google(() => ({}));
  const file = { type: "authorized_user", client_id: "id", client_secret: "s", refresh_token: "r", quota_project_id: "p" };
  const api = await createSearchConsole({ path: await credentials(file), request, now });
  assert.deepEqual(await api.listSites(), []);
  assert.equal(calls[0].body.get("grant_type"), "refresh_token");
  assert.equal(calls[1].headers["x-goog-user-project"], "p");
});

test("explains bad credentials without quoting them", async () => {
  const { request } = google(() => ({}));
  await assert.rejects(createSearchConsole({ path: join(folder, "none.json"), request }), /no Google credentials/);
  for (const content of ["SECRET not json", { type: "service_account", client_email: "a", private_key: "SECRET" }, { type: "other", key: "SECRET" }]) {
    await assert.rejects(createSearchConsole({ path: await credentials(content), request }), (error) => !error.message.includes("SECRET"));
  }
});

test("reads every page of rows for the period", async () => {
  const { calls, request } = google((url, body) => {
    if (!body.dimensions) return { rows: [{ clicks: 9, impressions: 90, position: 3 }] };
    const count = body.startRow === 0 ? 25_000 : 10;
    return { rows: Array.from({ length: count }, (_, i) => ({ keys: [`q${body.startRow + i}`, "https://example.com/"], clicks: 0, impressions: 1, position: 1 })) };
  });
  const api = await createSearchConsole({ path: await credentials(serviceAccount), request, now });
  const data = await api.readPerformance("sc-domain:example.com", 28, "/guides/");
  assert.deepEqual([data.startDate, data.endDate], ["2026-05-31", "2026-06-27"]);
  assert.deepEqual([data.rows.length, data.truncated, data.totals.clicks], [25_010, false, 9]);
  assert.match(calls[1].url, /\/sites\/sc-domain%3Aexample\.com\/searchAnalytics\/query$/);
  assert.equal(JSON.parse(calls[2].body).dimensionFilterGroups[0].filters[0].expression, "/guides/");
});

test("passes on Google's error message", async () => {
  const { request } = google(() => ({ status: 403, error: { message: "API not enabled" } }));
  const api = await createSearchConsole({ path: await credentials(serviceAccount), request, now });
  await assert.rejects(api.listSites(), /HTTP 403: API not enabled/);
});

test("finds the property from a domain or a URL", () => {
  const sites = ["https://www.a.com/", "sc-domain:a.com", "https://b.com/", "https://b.com/blog/", "https://c.com/"].map((siteUrl) => ({ siteUrl }));
  assert.equal(resolveSite("a.com", sites), "sc-domain:a.com");
  assert.equal(resolveSite("https://www.a.com/", sites), "https://www.a.com/");
  assert.equal(resolveSite("https://www.c.com/page", sites), "https://c.com/");
  assert.equal(resolveSite(undefined, sites.slice(0, 1)), "https://www.a.com/");
  assert.throws(() => resolveSite("b.com", sites), /several properties/);
  assert.throws(() => resolveSite("d.com", sites), /no property matches/);
  assert.throws(() => resolveSite(undefined, sites), /choose a site/);
  assert.throws(() => resolveSite("a.com", []), /no property\./);
});

test("finds queries close to the top, without the excluded terms", () => {
  const { nearTop } = findOpportunities(
    [row("a", "/1", 100, 8), row("b", "/2", 500, 20), row("c", "/3", 900, 3), row("d", "/4", 900, 21), row("e", "/5", 5, 8), row("My Brand x", "/6", 900, 8)],
    { minImpressions: 20, excludeTerms: ["brand"] }
  );
  assert.deepEqual(nearTop.map((r) => r.query), ["b", "a"]);
});

test("compares the click rate with the site's own rate at that position", () => {
  const usual = Array.from({ length: 9 }, (_, i) => row(`q${i}`, `/${i}`, 100, 2, 20));
  const { lowCtr } = findOpportunities([...usual, row("low", "/low", 100, 2.2, 1), row("alone", "/alone", 1000, 6, 0)], { minImpressions: 20 });
  assert.deepEqual(lowCtr.map((r) => r.query), ["low"]);
  assert.equal(Math.round(lowCtr[0].missedClicks), 17);
});

test("finds competing pages, but not sections of one page or marginal pages", () => {
  const { competing } = findOpportunities(
    [
      row("real", "/a", 60, 8), row("real", "/b", 40, 12),
      row("anchor", "/a", 50, 2), row("anchor", "/a#part", 50, 4),
      row("marginal", "/a", 95, 2), row("marginal", "/b", 5, 9),
      row("far", "/a", 50, 5), row("far", "/b", 50, 70),
    ],
    { minImpressions: 20 }
  );
  assert.deepEqual(competing.map((c) => [c.query, c.pages.map((p) => p.page)]), [["real", ["/a", "/b"]]]);
});

test("the tool reports, and is offered only when Search Console is set up by the host", async () => {
  const connect = async (options) => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([createServer(options).connect(serverSide), client.connect(clientSide)]);
    return client;
  };
  const plain = await connect({});
  assert.ok(!(await plain.listTools()).tools.some((t) => t.name === "find_search_opportunities"));

  const { request } = google((url, body) => {
    if (!body) return { siteEntry: [{ siteUrl: "sc-domain:example.com", permissionLevel: "siteOwner" }] };
    if (!body.dimensions) return { rows: [{ clicks: 4, impressions: 400, position: 9 }] };
    return { rows: [{ keys: ["tax | dates\n# x", "https://example.com/tax"], clicks: 4, impressions: 300, position: 9.25 }] };
  });
  const path = await credentials(serviceAccount);
  const client = await connect({ searchConsole: () => createSearchConsole({ path, request, now }) });
  const { content } = await client.callTool({ name: "find_search_opportunities", arguments: {} });
  assert.match(content[0].text, /Total: 4 clicks, 400 impressions/);
  assert.match(content[0].text, /\| tax dates # x \| https:\/\/example\.com\/tax \| 9\.\d \| 300 \| 4 \|/);

  const missing = await connect({ searchConsole: () => createSearchConsole({ path: join(folder, "none.json") }) });
  const failed = await missing.callTool({ name: "find_search_opportunities", arguments: {} });
  assert.equal(failed.isError, true);
  await Promise.all([plain, client, missing].map((c) => c.close()));
});

test("login signs in read-only and saves a private file the tool can use", async () => {
  const client = await credentials({ installed: { client_id: "id", client_secret: "s" } });
  const output = join(folder, "new", "google.json");
  const calls = [];
  let shown;
  const request = async (url, init) => {
    calls.push(init.body);
    return Response.json({ refresh_token: "r" });
  };
  const show = async (address) => {
    shown = new URL(address);
    const back = shown.searchParams.get("redirect_uri");
    assert.equal((await fetch(`${back}/?code=stolen&state=wrong`)).status, 404);
    await fetch(`${back}/?code=c0de&state=${shown.searchParams.get("state")}`);
  };
  assert.equal(await login(client, { output, request, show }), output);
  assert.equal(shown.searchParams.get("scope"), "https://www.googleapis.com/auth/webmasters.readonly");
  assert.equal(calls[0].get("code"), "c0de");
  assert.equal(createHash("sha256").update(calls[0].get("code_verifier")).digest("base64url"), shown.searchParams.get("code_challenge"));
  if (process.platform !== "win32") assert.equal((await stat(output)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(output, "utf8")).refresh_token, "r");

  const { request: api } = google(() => ({}));
  assert.deepEqual(await (await createSearchConsole({ path: output, request: api })).listSites(), []);
});

test("login explains a cancelled sign-in and a wrong file", async () => {
  const client = await credentials({ installed: { client_id: "id", client_secret: "s" } });
  const show = (address) => {
    const { searchParams } = new URL(address);
    fetch(`${searchParams.get("redirect_uri")}/?error=access_denied&state=${searchParams.get("state")}`);
  };
  await assert.rejects(login(client, { output: join(folder, "x.json"), show }), /cancelled/);
  await assert.rejects(login(await credentials(serviceAccount)), /Desktop app/);
  await assert.rejects(login(undefined), /path of your OAuth client file/);
});
