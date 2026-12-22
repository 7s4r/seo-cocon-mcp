#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createSearchConsole } from "./search-console/client.js";
import { createServer } from "./server.js";

async function main() {
  const transport = new StdioServerTransport();
  await createServer({ searchConsole: createSearchConsole }).connect(transport);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
