# seo-topic-clusters

[![npm version](https://img.shields.io/npm/v/seo-topic-clusters.svg)](https://www.npmjs.com/package/seo-topic-clusters)
[![license](https://img.shields.io/npm/l/seo-topic-clusters.svg)](./LICENSE)

MCP server for product-led SEO: funnel mapping, internal linking matrix, JSON-LD bundles and orphan page detection.

Built for the **SEO Optimizer** workflow on [vectalabs.io](https://vectalabs.io/tools/ai-seo-optimization-tool). It gives any Model Context Protocol client (Claude, Cursor, VS Code, Windsurf...) tools to structure a site around one pillar topic.

The repository also holds the **Claude skill** `seo-topic-clusters-product-led` (`SKILL.md`): the full method behind the tools, usable on its own in any AI assistant.

## Claude Code plugin (MCP server + skill)

This repository is also a Claude Code plugin marketplace. Install both the MCP server and the `seo-topic-clusters-product-led` skill in one step:

```
/plugin marketplace add 7s4r/seo-topic-clusters
/plugin install seo-topic-clusters@seo-topic-clusters
```

The plugin declares the local MCP server in `.mcp.json` (pinned to the npm release) and loads `SKILL.md` at the repository root as a skill. In Claude Code, the tools appear as `plugin:seo-topic-clusters:seo-topic-clusters`.

## Install in your MCP client

Add this entry to your MCP configuration, then restart the client:

```json
{
  "mcpServers": {
    "seo-topic-clusters-product-led": {
      "command": "npx",
      "args": ["-y", "seo-topic-clusters"]
    }
  }
}
```

Where to put it:

- **Claude Desktop**: `claude_desktop_config.json`
- **Claude Code**: `claude mcp add seo-topic-clusters -- npx -y seo-topic-clusters`
- **Cursor**: `.cursor/mcp.json`

Or install it globally:

```bash
npm install -g seo-topic-clusters
seo-topic-clusters
```

This package was published as `seo-cocon-mcp` up to version 1.0.1. If you use the old name, replace it with `seo-topic-clusters` in your configuration.

## Tools

- `map_seo_funnel`: builds a funnel cartography for a domain and pillar topic (informational, transactional, urgency stages; national or local scope; output language `fr`, `en` or `fr+en`).
- `build_linking_matrix`: builds a hub to satellite internal linking matrix with varied anchors, sibling links and the forbidden anchors for the output language.
- `generate_jsonld_bundle`: generates ready-to-paste JSON-LD blocks for an `Article`, a `BreadcrumbList` and an `FAQPage`.
- `find_orphan_pages`: crawls a public site and compares its sitemap with its real internal links. Reports orphan pages with suggested pages to link from, pages cut off from the home page, broken internal links and sitemap errors.
- `find_search_opportunities`: reads your own Google Search Console data. Reports queries close to the first page, results with a low click rate for their position, and queries where several of your pages compete. Local server only, see [Google Search Console](#google-search-console).

The npm package runs the server locally over stdio and needs no API key, except for Search Console. Only two tools make network calls: `find_orphan_pages` to the site you give it, and `find_search_opportunities` to Google.

### How `find_orphan_pages` crawls

- It identifies itself as `SeoTopicClustersBot`, follows `robots.txt` (including `Crawl-delay`) and visits up to 150 pages by default, 500 at most, within 45 seconds.
- It reads HTML links only and does not run JavaScript, so links added by scripts are not seen.
- When the crawl stops before every known URL is visited, orphan pages are marked "to confirm".
- It connects only to public addresses on the default ports, never to a private network.

### Google Search Console

`find_search_opportunities` signs in with your own Google account. It asks only to read Search Console, keeps the sign-in on your computer, and is never offered by the hosted server.

1. In [Google Cloud](https://console.cloud.google.com), create a project and enable the **Google Search Console API**.
2. Set up the OAuth consent screen (**Google Auth Platform**) with the audience **External**, then publish the app. While it stays in testing, Google ends your sign-in after 7 days.
3. Create an OAuth client of type **Desktop app** and download its JSON file. Keep it private and out of any repository.
4. Sign in, then open the address it prints:

```bash
npx -y seo-topic-clusters login /path/to/client.json
```

Google warns that the app is not verified: it is the one you just created. Use the account that has access to your Search Console properties.

The sign-in is saved in `~/.config/seo-topic-clusters/google.json`. To remove it, delete that file and revoke the access in your [Google account](https://myaccount.google.com/connections).

A service account key also works: set `GOOGLE_APPLICATION_CREDENTIALS` to its path. Since April 2026, many people report that Search Console refuses to add new service accounts ("email not found").

The tool reads up to 480 days of final data, which stops 3 days before today. Its results go to the AI assistant you use, like any other tool result.

## Hosted server (Vercel)

The same tools, except Search Console, can run as a remote MCP server over Streamable HTTP, for clients that only connect to a public URL. `api/mcp.ts` serves them at `/mcp`.

- **Deploy**: import this repository in Vercel. `vercel.json` holds the settings and no environment variable is needed.
- **Site crawl**: `find_orphan_pages` is off on the hosted server, because the endpoint is public and anyone could use it to crawl other sites. Set `ENABLE_SITE_CRAWL=true` to turn it on, with a rate limit in the Vercel firewall.
- **Connect**: add `https://<your-domain>/mcp` as a custom connector in Claude, or run `claude mcp add --transport http seo-topic-clusters https://<your-domain>/mcp`.
- **Data**: the endpoint has no sign-in and no session. It processes each request in memory, and its code neither stores nor logs tool inputs. The hosting provider may keep request metadata such as IP addresses.

Check a deployment with `npm run build`, then `MCP_URL=https://<your-domain>/mcp node --test test/http.test.mjs`.

## Claude skill: `seo-topic-clusters-product-led`

`SKILL.md` contains the complete method: keyword mapping by funnel, product-led article template, hub and spoke internal linking matrix with anchor governance, JSON-LD rules and a QA checklist. Market-agnostic and multilingual (FR/EN).

- **Claude Code plugin**: see the section above, which installs the skill and the MCP server together.
- **Claude Code manual**:

```bash
git clone https://github.com/7s4r/seo-topic-clusters.git .claude/skills/seo-topic-clusters-product-led
```

Or copy only `SKILL.md` into `.claude/skills/seo-topic-clusters-product-led/SKILL.md`.

- **Cursor**: copy `SKILL.md` into `.cursor/rules/seo-topic-clusters-product-led.mdc` and set the frontmatter to `description: ...` and `alwaysApply: false`.
- **ChatGPT (Custom GPT)**: paste `SKILL.md` into Instructions or upload it under Knowledge.
- **Claude.ai / Grok**: paste `SKILL.md` as the first message, then send your project brief.

The MCP tools above cover the same workflow step by step.

## Claude directory plugin

`directory-plugin/` holds `seo-topic-clusters` (SEO Topic Clusters), the skill-only plugin submitted to Claude's plugin directory, which accepts local MCP servers only from Verified organizations. Submit it with `directory-plugin` as the plugin path.

The directory refuses install steps, shell commands and package manager names in any file of that folder, even in prose. Web addresses belong only in its README and in the link fields of `plugin.json`. That is why the privacy policy is at the repository root.

Its `SKILL.md` is a copy of the one at the repository root, except for the `name` line: when you edit one, make the same change in the other and raise the version in `directory-plugin/.claude-plugin/plugin.json`.

## Development

```bash
npm install
npm run build
npm test
npm start
```

Try it locally without a client:

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | node dist/index.js
```

## Publishing

Releases are published to npm from GitHub Actions using npm Trusted Publishing (OIDC), no token stored. Create a GitHub release with a tag like `v1.1.0`; the workflow builds, tests the package and publishes it.

For a manual publish:

```bash
npm publish --access public
```

The `prepublishOnly` script builds and makes the entry point executable before publishing.

## License

MIT, see [LICENSE](./LICENSE).
