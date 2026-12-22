import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname } from "node:path";
import { DEFAULT_CREDENTIALS, SCOPE, TOKEN_URL } from "./client.js";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const WAIT_MS = 5 * 60_000;

/**
 * Sign in with the user's own Google account, read-only, and keep the result on this computer.
 * `clientPath` is the file of an OAuth client of type "Desktop app".
 */
export async function login(
  clientPath: string | undefined,
  {
    output = DEFAULT_CREDENTIALS,
    request = fetch,
    show = (url: string) => console.error(`Open this address in your browser to sign in:\n\n${url}\n`),
  }: { output?: string; request?: typeof fetch; show?: (url: string) => void } = {}
): Promise<string> {
  const { client_id, client_secret } = await readClient(clientPath);
  const state = randomBytes(16).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");

  const { code, redirectUri } = await waitForCode(state, (redirect_uri) => {
    const url = new URL(AUTH_URL);
    url.search = new URLSearchParams({
      client_id,
      redirect_uri,
      response_type: "code",
      scope: SCOPE,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      access_type: "offline",
      prompt: "consent",
    }).toString();
    show(url.href);
  });

  const response = await request(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id,
      client_secret,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await response.json().catch(() => ({}))) as { refresh_token?: string; error?: string; error_description?: string };
  if (!response.ok || !data.refresh_token) {
    throw new Error(`Google refused the sign-in: ${data.error_description ?? data.error ?? "no refresh token"}`);
  }

  await mkdir(dirname(output), { recursive: true, mode: 0o700 });
  // The mode only applies to a new file, so replace an older one.
  await rm(output, { force: true });
  await writeFile(output, JSON.stringify({ type: "authorized_user", client_id, client_secret, refresh_token: data.refresh_token }), {
    mode: 0o600,
  });
  return output;
}

async function readClient(path: string | undefined): Promise<{ client_id: string; client_secret: string }> {
  if (!path) throw new Error("give the path of your OAuth client file: seo-topic-clusters login /path/to/client.json");
  let installed: { client_id?: string; client_secret?: string } | undefined;
  try {
    installed = JSON.parse(await readFile(path, "utf8")).installed;
  } catch {
    // The original error may quote the file, so it is left out.
    throw new Error("the OAuth client file could not be read as JSON.");
  }
  if (!installed?.client_id || !installed.client_secret) {
    throw new Error('this is not the file of an OAuth client of type "Desktop app".');
  }
  return { client_id: installed.client_id, client_secret: installed.client_secret };
}

/** Listen on this computer only, until Google sends the browser back. */
function waitForCode(state: string, ready: (redirectUri: string) => void): Promise<{ code: string; redirectUri: string }> {
  return new Promise((resolve, reject) => {
    let redirectUri = "";
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      // Anything without the secret state does not come from this sign-in.
      if (url.pathname !== "/" || url.searchParams.get("state") !== state) {
        res.writeHead(404).end();
        return;
      }
      const code = url.searchParams.get("code");
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
      res.end(code ? "Almost done. You can close this tab and go back to the terminal." : "Sign-in cancelled. You can close this tab.");
      stop();
      if (code) resolve({ code, redirectUri });
      else reject(new Error("the sign-in was cancelled."));
    });
    const timer = setTimeout(() => {
      stop();
      reject(new Error("no answer after 5 minutes. Run the command again."));
    }, WAIT_MS);
    const stop = () => {
      clearTimeout(timer);
      server.close();
    };
    server.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    server.listen(0, "127.0.0.1", () => {
      redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      ready(redirectUri);
    });
  });
}
