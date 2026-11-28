// Website address in, one canonical public http(s) URL out.
// A basic SSRF guard: the address is handed to a scraper, so it must not point at this machine or a private network.
// (webpage.ts has checkPublicUrl for the headless browser; this one also strips tracking and throws a typed error.)

import { BrandImportError } from "./types";

export type NormalizedUrl = {
  /** canonical address: scheme, host, path, query without tracking, no fragment */
  url: string;
  /** cache key: host without "www.", plus the port when it is not the default */
  domain: string;
};

const TRACKING = /^(utm_[a-z0-9_]+|gclid|gclsrc|dclid|gbraid|wbraid|fbclid|msclkid|yclid|twclid|ttclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|hsctatracking|_ga|_gl|mkt_tok|vero_id|oly_anon_id|oly_enc_id)$/i;

const invalid = (why: string) => new BrandImportError("INVALID_URL", why);

function isPrivateIPv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 0 || // "this" network
    a === 10 ||
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT (Tailscale lives here)
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224 // multicast and reserved
  );
}

export function normalizeUrl(input: unknown): NormalizedUrl {
  if (typeof input !== "string") throw invalid("not a string");
  let text = input.trim();
  if (!text || text.length > 2000 || /\s/.test(text)) throw invalid("empty, too long or contains spaces");

  // "example.com:8080" is a host with a port, "mailto:x" and "javascript:x" are schemes
  const scheme = /^([a-z][a-z0-9+.-]*):(?!\d)/i.exec(text);
  if (scheme) {
    if (!/^https?$/i.test(scheme[1])) throw invalid(`scheme ${scheme[1]} is not http(s)`);
    if (!/^https?:\/\//i.test(text)) throw invalid("missing // after the scheme");
  } else {
    text = `https://${text.replace(/^\/\//, "")}`;
  }

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw invalid("could not be parsed");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw invalid("not http(s)");
  if (url.username || url.password) throw invalid("carries credentials");

  // new URL() has already turned "2130706433" and "0x7f.1" into 127.0.0.1
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan") ||
    host.endsWith(".home.arpa") ||
    host.includes(":") || // IPv6 literal (URL keeps the brackets off .hostname on some runtimes)
    host.startsWith("[") ||
    !host.includes(".") || // single label: an intranet name
    isPrivateIPv4(host)
  )
    throw invalid("points at a local or private address");
  if (/^[\d.]+$/.test(host) && !/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) throw invalid("malformed IP address");
  // the last label of a public name is letters (or punycode), never only digits
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(host) && !/\.(xn--[a-z0-9-]+|[a-z]{2,})$/.test(host)) throw invalid("no public top-level domain");

  url.hostname = host;
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);

  const defaultPort = !url.port;
  return { url: url.toString(), domain: host.replace(/^www\./, "") + (defaultPort ? "" : `:${url.port}`) };
}
