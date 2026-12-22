import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createServer } from "./server.js";

/**
 * Stateless Streamable HTTP endpoint: each POST gets its own server and
 * transport, so nothing is shared or kept between requests.
 */
export async function handleMcpRequest(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    // No sessions and no server-initiated messages: GET and DELETE have no use.
    return Response.json(
      { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null },
      { status: 405, headers: { Allow: "POST" } }
    );
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await createServer().connect(transport);
  return transport.handleRequest(request);
}
