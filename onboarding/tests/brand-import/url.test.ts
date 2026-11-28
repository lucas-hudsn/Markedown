import assert from "node:assert/strict";
import { test } from "node:test";
import { BrandImportError } from "@/lib/brandImport/types";
import { normalizeUrl } from "@/lib/brandImport/url";

const rejects = (input: unknown) =>
  assert.throws(
    () => normalizeUrl(input),
    (err: unknown) => err instanceof BrandImportError && err.code === "INVALID_URL",
    `expected ${JSON.stringify(input)} to be refused`,
  );

test("adds https when the scheme is missing", () => {
  assert.deepEqual(normalizeUrl("example.com"), { url: "https://example.com/", domain: "example.com" });
  assert.equal(normalizeUrl("  www.Example.COM/Brand  ").url, "https://www.example.com/Brand");
  assert.equal(normalizeUrl("//example.com").url, "https://example.com/");
});

test("keeps an explicit http or https scheme", () => {
  assert.equal(normalizeUrl("http://example.com").url, "http://example.com/");
  assert.equal(normalizeUrl("HTTPS://example.com/a?b=1").url, "https://example.com/a?b=1");
});

test("the cache key is the host without www, plus a non-default port", () => {
  assert.equal(normalizeUrl("https://www.telli.com/brand").domain, "telli.com");
  assert.equal(normalizeUrl("brand.telli.com").domain, "brand.telli.com");
  assert.equal(normalizeUrl("example.com:8443/x").domain, "example.com:8443");
  assert.equal(normalizeUrl("https://example.com:443/").domain, "example.com");
});

test("strips tracking parameters and the fragment, keeps real parameters", () => {
  const { url } = normalizeUrl("https://example.com/p?utm_source=x&utm_medium=y&id=7&fbclid=abc&gclid=1&lang=de#top");
  assert.equal(url, "https://example.com/p?id=7&lang=de");
  assert.equal(normalizeUrl("example.com/?UTM_Campaign=a&mc_eid=1").url, "https://example.com/");
});

test("refuses anything that is not http(s)", () => {
  for (const input of ["ftp://example.com", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi", "mailto:a@example.com", "http:example.com"]) rejects(input);
});

test("refuses empty, malformed and non-string input", () => {
  for (const input of ["", "   ", "not a url", "https://", "exa mple.com", "x".repeat(2100) + ".com", null, undefined, 42, {}]) rejects(input);
});

test("refuses addresses that carry credentials", () => {
  rejects("https://user:secret@example.com");
  rejects("someone@example.com");
});

test("SSRF guard: localhost and names that only resolve inside a network", () => {
  for (const input of ["localhost", "http://localhost:3100", "app.localhost", "printer.local", "db.internal", "nas.lan", "router.home.arpa", "intranet", "http://spark"]) rejects(input);
});

test("SSRF guard: private, loopback, link-local and reserved IPv4 ranges", () => {
  for (const ip of ["127.0.0.1", "127.8.9.1", "10.0.0.5", "172.16.0.1", "172.31.255.254", "192.168.1.10", "169.254.169.254", "100.64.0.1", "100.100.100.100", "0.0.0.0", "192.0.0.8", "198.18.0.1", "224.0.0.1", "255.255.255.255"])
    rejects(`http://${ip}/`);
});

test("SSRF guard: numeric tricks that mean a private address", () => {
  rejects("http://2130706433/"); // 127.0.0.1 as one decimal number
  rejects("http://0x7f.0.0.1/");
  rejects("http://017700000001/");
  rejects("http://127.1/");
});

test("SSRF guard: IPv6 literals", () => {
  for (const input of ["http://[::1]/", "http://[fe80::1]/", "http://[::ffff:127.0.0.1]/", "http://[2001:db8::1]/"]) rejects(input);
});

test("public IPv4 addresses and ordinary names pass", () => {
  assert.equal(normalizeUrl("http://93.184.216.34/").domain, "93.184.216.34");
  assert.equal(normalizeUrl("172.32.0.1").domain, "172.32.0.1"); // just outside 172.16/12
  assert.equal(normalizeUrl("bücher.example").domain, "xn--bcher-kva.example");
  assert.equal(normalizeUrl("example.co.uk").domain, "example.co.uk");
});
