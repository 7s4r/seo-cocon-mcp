#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createSearchConsole } from "./search-console/client.js";
import { login } from "./search-console/login.js";
import { createServer } from "./server.js";

async function main() {
  if (process.argv[2] === "login") {
    try {
      console.error(`Signed in. Saved in ${await login(process.argv[3])}`);
    } catch (error) {
      console.error(`Sign-in failed: ${(error as Error).message}`);
      process.exitCode = 1;
    }
    return;
  }
  const transport = new StdioServerTransport();
  await createServer({ searchConsole: createSearchConsole }).connect(transport);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
