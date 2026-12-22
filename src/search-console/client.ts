import { createSign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const API = "https://www.googleapis.com/webmasters/v3";
export const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
/** Written by the login command. */
export const DEFAULT_CREDENTIALS = join(homedir(), ".config", "seo-topic-clusters", "google.json");
const TIMEOUT_MS = 20_000;
const PAGE_ROWS = 25_000;
const MAX_ROWS = 50_000;
const DAY_MS = 86_400_000;

export interface Site {
  siteUrl: string;
  permissionLevel: string;
}

export interface Row {
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  position: number;
}

export interface Performance {
  startDate: string;
  endDate: string;
  rows: Row[];
  totals: { clicks: number; impressions: number };
  /** Google had more rows than were read. */
  truncated: boolean;
  pageContains?: string;
}

export interface SearchConsole {
  listSites(): Promise<Site[]>;
  readPerformance(siteUrl: string, days: number, pageContains?: string): Promise<Performance>;
}

interface Credentials {
  type?: string;
  client_email?: string;
  private_key?: string;
  private_key_id?: string;
  client_id?: string;
  client_secret?: string;
  refresh_token?: string;
  quota_project_id?: string;
}

interface ApiRow {
  keys?: string[];
  clicks: number;
  impressions: number;
  position: number;
}

export async function createSearchConsole({
  path = process.env.GOOGLE_APPLICATION_CREDENTIALS || DEFAULT_CREDENTIALS,
  request = fetch,
  now = Date.now,
}: { path?: string; request?: typeof fetch; now?: () => number } = {}): Promise<SearchConsole> {
  const credentials = await readCredentials(path);
  const token = await getToken(credentials, request, now);

  const call = async <T>(url: string, body?: unknown): Promise<T> => {
    const response = await request(url, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(credentials.quota_project_id ? { "x-goog-user-project": credentials.quota_project_id } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = (await response.json().catch(() => ({}))) as T & { error?: { message?: string } };
    if (!response.ok) throw new Error(`Google answered HTTP ${response.status}: ${data.error?.message ?? "no details"}`);
    return data;
  };

  return {
    async listSites() {
      const { siteEntry = [] } = await call<{ siteEntry?: Site[] }>(`${API}/sites`);
      return siteEntry.filter(({ permissionLevel }) => permissionLevel !== "siteUnverifiedUser");
    },

    async readPerformance(siteUrl, days, pageContains) {
      // Final data is usually ready after 2 to 3 days.
      const end = now() - 3 * DAY_MS;
      const date = (time: number) => new Date(time).toISOString().slice(0, 10);
      const period = { startDate: date(end - (days - 1) * DAY_MS), endDate: date(end) };
      const filter = pageContains
        ? { dimensionFilterGroups: [{ filters: [{ dimension: "page", operator: "contains", expression: pageContains }] }] }
        : {};
      const query = (body: object) =>
        call<{ rows?: ApiRow[] }>(`${API}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
          ...period,
          ...filter,
          type: "web",
          ...body,
        }).then(({ rows = [] }) => rows);

      const [total] = await query({});
      const rows: Row[] = [];
      let truncated = false;
      while (true) {
        const batch = await query({ dimensions: ["query", "page"], rowLimit: PAGE_ROWS, startRow: rows.length });
        for (const { keys = [], clicks, impressions, position } of batch) {
          rows.push({ query: keys[0], page: keys[1], clicks, impressions, position });
        }
        if (batch.length < PAGE_ROWS) break;
        if (rows.length >= MAX_ROWS) {
          truncated = true;
          break;
        }
      }
      const totals = { clicks: total?.clicks ?? 0, impressions: total?.impressions ?? 0 };
      return { ...period, rows, totals, truncated, pageContains };
    },
  };
}

/** Find the property for a domain, a URL or an exact property name. */
export function resolveSite(input: string | undefined, sites: Site[]): string {
  const names = sites.map(({ siteUrl }) => siteUrl);
  if (names.length === 0) throw new Error("these credentials have access to no property. Add their email address as a user of the property.");
  const choices = `Available properties: ${names.join(", ")}.`;
  if (!input) {
    if (names.length === 1) return names[0];
    throw new Error(`choose a site. ${choices}`);
  }
  if (names.includes(input)) return input;

  const host = (name: string) => {
    try {
      const url = name.startsWith("sc-domain:") ? name.slice("sc-domain:".length) : name;
      return new URL(url.includes("://") ? url : `https://${url}`).hostname.replace(/^www\./, "");
    } catch {
      return undefined;
    }
  };
  const matches = names.filter((name) => host(name) !== undefined && host(name) === host(input));
  // A domain property covers every protocol and subdomain.
  const match = matches.find((name) => name.startsWith("sc-domain:")) ?? (matches.length === 1 ? matches[0] : undefined);
  if (match) return match;
  throw new Error(`${matches.length > 1 ? "several properties match" : "no property matches"} "${input}". ${choices}`);
}

async function readCredentials(path: string): Promise<Credentials> {
  let content: string;
  try {
    content = await readFile(path, "utf8");
  } catch {
    throw new Error(`no Google credentials at ${path}. Setup steps: https://github.com/7s4r/seo-topic-clusters#google-search-console`);
  }
  try {
    return JSON.parse(content) as Credentials;
  } catch {
    // The original error may quote the file, so it is left out.
    throw new Error("the Google credentials file is not valid JSON.");
  }
}

async function getToken(credentials: Credentials, request: typeof fetch, now: () => number): Promise<string> {
  let body: Record<string, string>;
  if (credentials.type === "service_account" && credentials.client_email && credentials.private_key) {
    body = { grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signJwt(credentials, now) };
  } else if (credentials.type === "authorized_user" && credentials.client_id && credentials.client_secret && credentials.refresh_token) {
    const { client_id, client_secret, refresh_token } = credentials;
    body = { grant_type: "refresh_token", client_id, client_secret, refresh_token };
  } else {
    throw new Error("the credentials file must be a service account key or an authorized user file.");
  }
  const response = await request(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = (await response.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
  if (!response.ok || !data.access_token) {
    throw new Error(`Google refused the credentials: ${data.error_description ?? data.error ?? `HTTP ${response.status}`}`);
  }
  return data.access_token;
}

function signJwt({ client_email, private_key, private_key_id }: Credentials, now: () => number): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const iat = Math.floor(now() / 1000);
  const unsigned = `${encode({ alg: "RS256", typ: "JWT", kid: private_key_id })}.${encode({
    iss: client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat,
    exp: iat + 3600,
  })}`;
  let signature: string;
  try {
    signature = createSign("RSA-SHA256").update(unsigned).sign(private_key!, "base64url");
  } catch {
    throw new Error("the private key in the credentials file is not valid.");
  }
  return `${unsigned}.${signature}`;
}
