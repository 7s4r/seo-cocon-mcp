import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { handleMcpRequest } from "../dist/http.js";

const url = new URL(process.env.MCP_URL ?? "https://example.test/mcp");

async function withClient(run) {
  const client = new Client({ name: "test", version: "1.0.0" });
  const options = process.env.MCP_URL
    ? {}
    : { fetch: (input, init) => handleMcpRequest(new Request(input, init)) };
  await client.connect(new StreamableHTTPClientTransport(url, options));
  try {
    return await run(client);
  } finally {
    await client.close();
  }
}

test("lists the three tools with a title and a read-only hint", async () => {
  const { tools } = await withClient((c) => c.listTools());
  assert.deepEqual(
    tools.map((t) => t.name),
    ["map_seo_funnel", "build_linking_matrix", "generate_jsonld_bundle"]
  );
  for (const { annotations } of tools) {
    assert.ok(annotations.title);
    assert.equal(annotations.readOnlyHint, true);
  }
});

test("runs every tool", async () => {
  await withClient(async (c) => {
    const call = async (name, args) => {
      const result = await c.callTool({ name, arguments: args });
      assert.ok(!result.isError, JSON.stringify(result));
      return result.content[0].text;
    };
    const funnel = await call("map_seo_funnel", {
      domain: "example.com",
      pillarTopic: "tax filing",
      valueProp: "prepare a file",
      language: "en",
    });
    assert.match(funnel, /Domain: example\.com/);

    const matrix = await call("build_linking_matrix", {
      hubSlug: "/guides/tax",
      articles: [{ id: "A1", slug: "/guides/tax/dates", cluster: "Dates", primaryKeyword: "tax dates" }],
      language: "en",
    });
    assert.match(matrix, /\| A1 \(`\/guides\/tax\/dates`\)/);

    const jsonld = await call("generate_jsonld_bundle", {
      baseUrl: "https://example.com",
      slug: "guides/tax",
      headline: "Tax guide",
      description: "A guide",
      inLanguage: "en",
      publisherName: "Example",
      faqs: [{ question: "When?", answer: "In spring." }],
    });
    assert.equal(jsonld.match(/application\/ld\+json/g).length, 3);
  });
});

test("rejects invalid arguments", async () => {
  const result = await withClient((c) =>
    c.callTool({ name: "build_linking_matrix", arguments: { hubSlug: "/x", articles: [] } })
  );
  assert.equal(result.isError, true);
});

test("answers GET and DELETE with 405", async () => {
  for (const method of ["GET", "DELETE"]) {
    const response = await handleMcpRequest(new Request(url, { method }));
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "POST");
  }
});

test("offers the site crawl over HTTP only when it is enabled", async () => {
  const names = async () => (await withClient((c) => c.listTools())).tools.map((t) => t.name);
  assert.ok(!(await names()).includes("find_orphan_pages"));
  process.env.ENABLE_SITE_CRAWL = "true";
  try {
    assert.ok((await names()).includes("find_orphan_pages"));
  } finally {
    delete process.env.ENABLE_SITE_CRAWL;
  }
});
