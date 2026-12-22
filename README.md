# seo-cocon-mcp

[![npm version](https://img.shields.io/npm/v/seo-cocon-mcp.svg)](https://www.npmjs.com/package/seo-cocon-mcp)
[![license](https://img.shields.io/npm/l/seo-cocon-mcp.svg)](./LICENSE)

MCP server for product-led SEO: funnel mapping, internal linking matrix and JSON-LD bundles.

Built for the **SEO Optimizer** workflow on [vectalabs.io](https://vectalabs.io/tools/ai-seo-optimization-tool). It gives any Model Context Protocol client (Claude, Cursor, VS Code, Windsurf...) three tools to structure a site around one pillar topic.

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

Releases are published to npm from GitHub Actions using npm Trusted Publishing (OIDC), no token stored. Create a GitHub release with a tag like `v1.0.1`; the workflow builds, tests the package and publishes it.

For a manual publish:

```bash
npm publish --access public
```

The `prepublishOnly` script builds and makes the entry point executable before publishing.

## License

MIT, see [LICENSE](./LICENSE).
