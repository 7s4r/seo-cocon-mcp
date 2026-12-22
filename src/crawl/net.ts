import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";

export const USER_AGENT = "SeoTopicClustersBot/1.0 (+https://github.com/7s4r/seo-topic-clusters)";

export interface FetchResult {
  status: number;
  headers: Record<string, string | undefined>;
  body: string;
  /** The body was longer than the limit and was cut. */
  truncated: boolean;
}

export type Fetcher = (url: URL, options: { maxBytes: number; timeoutMs: number }) => Promise<FetchResult>;

const privateV4 = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  privateV4.addSubnet(address, prefix, "ipv4");
}

// Only 2000::/3 is global unicast. Inside it, these ranges are special or embed an IPv4 address.
const globalV6 = new net.BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const specialV6 = new net.BlockList();
specialV6.addSubnet("2001::", 23, "ipv6");
specialV6.addSubnet("2001:db8::", 32, "ipv6");
specialV6.addSubnet("2002::", 16, "ipv6");
specialV6.addSubnet("3fff::", 20, "ipv6");

export function isPublicAddress(address: string): boolean {
  switch (net.isIP(address)) {
    case 4:
      return !privateV4.check(address, "ipv4");
    case 6:
      return globalV6.check(address, "ipv6") && !specialV6.check(address, "ipv6");
    default:
      return false;
  }
}

/** Throw unless the URL is plain http(s) on a default port, with no credentials. */
export function assertPublicUrl(url: URL): void {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http and https URLs are supported");
  if (url.username || url.password) throw new Error("URLs with credentials are not supported");
  if (url.port) throw new Error("Only the default ports are supported");
}

export function createFetcher({
  isAllowedAddress = isPublicAddress,
  checkUrl = assertPublicUrl,
}: { isAllowedAddress?: (address: string) => boolean; checkUrl?: (url: URL) => void } = {}): Fetcher {
  // Checked on the address the socket really connects to, so a DNS answer that changes cannot get past it.
  const lookup: net.LookupFunction = (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error, "", 0);
      if (addresses.length === 0 || !addresses.every(({ address }) => isAllowedAddress(address))) {
        return callback(new Error("The host does not resolve to a public address"), "", 0);
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  };

  return (url, { maxBytes, timeoutMs }) =>
    new Promise((resolve, reject) => {
      checkUrl(url);
      // No lookup happens for an IP literal.
      const host = url.hostname.replace(/^\[|\]$/g, "");
      if (net.isIP(host) && !isAllowedAddress(host)) throw new Error("The host is not a public address");

      const request = (url.protocol === "https:" ? https : http).get(
        url,
        { lookup, headers: { "User-Agent": USER_AGENT, "Accept-Encoding": "gzip", Accept: "text/html,application/xml;q=0.9,*/*;q=0.5" } },
        (response) => {
          const chunks: Buffer[] = [];
          let size = 0;
          let settled = false;
          const finish = (truncated: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            request.destroy();
            const headers = response.headers as Record<string, string | undefined>;
            resolve({
              status: response.statusCode ?? 0,
              headers,
              body: decode(Buffer.concat(chunks), headers["content-type"]),
              truncated,
            });
          };
          const gzipped = response.headers["content-encoding"] === "gzip" || url.pathname.endsWith(".gz");
          const stream = gzipped ? response.pipe(zlib.createGunzip()) : response;
          stream.on("data", (chunk: Buffer) => {
            if (settled) return;
            const room = maxBytes - size;
            chunks.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
            size += chunk.length;
            if (size > maxBytes) finish(true);
          });
          stream.on("end", () => finish(false));
          stream.on("error", fail);
          response.on("error", fail);
        }
      );
      const timer = setTimeout(() => fail(new Error("Timed out")), timeoutMs);
      function fail(error: Error) {
        clearTimeout(timer);
        request.destroy();
        reject(error);
      }
      request.on("error", fail);
    });
}

function decode(body: Buffer, contentType = ""): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}
