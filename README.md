# seo-cocon-mcp

[![npm version](https://img.shields.io/npm/v/seo-cocon-mcp.svg)](https://www.npmjs.com/package/seo-cocon-mcp)
[![license](https://img.shields.io/npm/l/seo-cocon-mcp.svg)](./LICENSE)

MCP server for product-led SEO: funnel mapping, internal linking matrix and JSON-LD bundles.

Built for the **SEO Optimizer** workflow on [vectalabs.io](https://vectalabs.io/tools/ai-seo-optimization-tool). It gives any Model Context Protocol client (Claude, Cursor, VS Code, Windsurf...) three tools to structure a site around one pillar topic.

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

The server speaks stdio only. It needs no API key and makes no network call.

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

## Claude directory plugin

`directory-plugin/` holds `seo-topic-clusters` (SEO Topic Clusters), the skill-only plugin submitted to Claude's plugin directory, which accepts local MCP servers only from Verified organizations. Submit it with `directory-plugin` as the plugin path.

Its `SKILL.md` is a copy of the one at the repository root, except for the `name` line: when you edit one, make the same change in the other and raise the version in `directory-plugin/.claude-plugin/plugin.json`.

## Development

```bash
npm install
npm run build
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
