# seo-cocon-mcp

[![npm version](https://img.shields.io/npm/v/seo-cocon-mcp.svg)](https://www.npmjs.com/package/seo-cocon-mcp)
[![license](https://img.shields.io/npm/l/seo-cocon-mcp.svg)](./LICENSE)

MCP server for product-led SEO: funnel mapping, internal linking matrix and JSON-LD bundles.

Built for the **SEO Optimizer** workflow on [vectalabs.io](https://vectalabs.io/tools/ai-seo-optimization-tool). It gives any Model Context Protocol client (Claude, Cursor, VS Code, Windsurf...) tools to structure a site around one pillar topic.

The repository also holds the **Claude skill** `seo-cocon-product-led` (`SKILL.md`): the full method behind the tools, usable on its own in any AI assistant.

## Claude Code plugin (MCP server + skill)

This repository is also a Claude Code plugin marketplace. Install both the MCP server and the `seo-cocon-product-led` skill in one step:

```
/plugin marketplace add 7s4r/seo-cocon-mcp
/plugin install seo-cocon-mcp@seo-cocon-mcp
```

The plugin declares the local MCP server in `.mcp.json` (pinned to the npm release) and loads `SKILL.md` at the repository root as a skill. In Claude Code, the tools appear as `plugin:seo-cocon-mcp:seo-cocon-mcp`.

## Install in your MCP client

Add this entry to your MCP configuration, then restart the client:

```json
{
  "mcpServers": {
    "seo-cocon-product-led": {
      "command": "npx",
      "args": ["-y", "seo-cocon-mcp"]
    }
  }
}
```

Where to put it:

- **Claude Desktop**: `claude_desktop_config.json`
- **Claude Code**: `claude mcp add seo-cocon-mcp -- npx -y seo-cocon-mcp`
- **Cursor**: `.cursor/mcp.json`

Or install it globally:

```bash
npm install -g seo-cocon-mcp
seo-cocon-mcp
```

## Tools

- `map_seo_funnel`: builds a funnel cartography for a domain and pillar topic (informational, transactional, urgency stages; national or local scope; output language `fr`, `en` or `fr+en`).
- `build_linking_matrix`: builds a hub to satellite internal linking matrix with varied anchors, sibling links and the forbidden anchors for the output language.
- `generate_jsonld_bundle`: generates ready-to-paste JSON-LD blocks for an `Article`, a `BreadcrumbList` and an `FAQPage`.
- `find_orphan_pages`: crawls a public site and compares its sitemap with its real internal links. Reports orphan pages with suggested pages to link from, pages cut off from the home page, broken internal links and sitemap errors.

The npm package runs the server locally over stdio and needs no API key. Only `find_orphan_pages` makes network calls, and only to the site you give it.

### How `find_orphan_pages` crawls

- It identifies itself as `SeoCoconBot`, follows `robots.txt` (including `Crawl-delay`) and visits up to 150 pages by default, 500 at most, within 45 seconds.
- It reads HTML links only and does not run JavaScript, so links added by scripts are not seen.
- When the crawl stops before every known URL is visited, orphan pages are marked "to confirm".
- It connects only to public addresses on the default ports, never to a private network.

## Hosted server (Vercel)

The same tools can run as a remote MCP server over Streamable HTTP, for clients that only connect to a public URL. `api/mcp.ts` serves them at `/mcp`.

- **Deploy**: import this repository in Vercel. `vercel.json` holds the settings and no environment variable is needed.
- **Site crawl**: `find_orphan_pages` is off on the hosted server, because the endpoint is public and anyone could use it to crawl other sites. Set `ENABLE_SITE_CRAWL=true` to turn it on, with a rate limit in the Vercel firewall.
- **Connect**: add `https://<your-domain>/mcp` as a custom connector in Claude, or run `claude mcp add --transport http seo-cocon https://<your-domain>/mcp`.
- **Data**: the endpoint has no sign-in and no session. It processes each request in memory, and its code neither stores nor logs tool inputs. The hosting provider may keep request metadata such as IP addresses.

Check a deployment with `npm run build`, then `MCP_URL=https://<your-domain>/mcp node --test test/http.test.mjs`.

## Claude skill: `seo-cocon-product-led`

`SKILL.md` contains the complete method: keyword mapping by funnel, product-led article template, hub and spoke internal linking matrix with anchor governance, JSON-LD rules and a QA checklist. Market-agnostic and multilingual (FR/EN).

- **Claude Code plugin**: see the section above, which installs the skill and the MCP server together.
- **Claude Code manual**:

```bash
git clone https://github.com/7s4r/seo-cocon-mcp.git .claude/skills/seo-cocon-product-led
```

Or copy only `SKILL.md` into `.claude/skills/seo-cocon-product-led/SKILL.md`.

- **Cursor**: copy `SKILL.md` into `.cursor/rules/seo-cocon-product-led.mdc` and set the frontmatter to `description: ...` and `alwaysApply: false`.
- **ChatGPT (Custom GPT)**: paste `SKILL.md` into Instructions or upload it under Knowledge.
- **Claude.ai / Grok**: paste `SKILL.md` as the first message, then send your project brief.

The MCP tools above cover the same workflow step by step.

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

Releases are published to npm from GitHub Actions using npm Trusted Publishing (OIDC), no token stored. Create a GitHub release with a tag like `v1.0.2`; the workflow builds, tests the package and publishes it.

For a manual publish:

```bash
npm publish --access public
```

The `prepublishOnly` script builds and makes the entry point executable before publishing.

## License

MIT, see [LICENSE](./LICENSE).
