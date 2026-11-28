// Web research on the company name through Tavily.
// With TAVILY_API_KEY it uses the key; without, Tavily's keyless mode (small shared daily cap).
// Everything that comes back is untrusted text: it is only ever handed to a model
// that has no tools and must answer inside a fixed schema.

import { config } from "./config";
import type { Company } from "./types";

type TavilySearch = {
  answer?: string;
  results?: { title?: string; url?: string; content?: string }[];
  error?: unknown;
};

function headers(): Record<string, string> {
  return config.tavily.apiKey
    ? { "Content-Type": "application/json", Authorization: `Bearer ${config.tavily.apiKey}` }
    : { "Content-Type": "application/json", "X-Tavily-Access-Mode": "keyless" };
}

function errorText(status: number, body: unknown): string {
  const e = (body as { error?: { code?: string; message?: string } | string; detail?: { error?: string } })?.error;
  const code = typeof e === "object" && e ? e.code : undefined;
  if (code === "daily_cap_reached") return "Tavily's keyless daily limit is used up on this network. Add TAVILY_API_KEY to .env.local.";
  if (status === 401) return "Tavily rejected the API key.";
  const msg = typeof e === "string" ? e : typeof e === "object" && e ? e.message : undefined;
  return `Tavily answered HTTP ${status}${msg ? ": " + String(msg).slice(0, 140) : ""}`;
}

export async function researchCompany(name: string, website?: string): Promise<Company["research"]> {
  const mode: "key" | "keyless" = config.tavily.apiKey ? "key" : "keyless";
  const query = `${name} company: what it does, products or services, industry, customers`;
  try {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        query,
        search_depth: "basic",
        max_results: 5,
        include_answer: true,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as TavilySearch;
    if (!res.ok) return { provider: "tavily", mode: "unavailable", query, sources: [], error: errorText(res.status, body) };

    const sources = (body.results ?? [])
      .filter((r) => r.url)
      .map((r) => ({ title: (r.title ?? r.url ?? "").slice(0, 120), url: r.url as string, snippet: (r.content ?? "").replace(/\s+/g, " ").slice(0, 400) }));

    // If the user gave a website, read its front page too (1 credit per 5 URLs).
    if (website) {
      const page = await extractPage(website).catch(() => null);
      if (page) sources.unshift({ title: `${website} (company website)`, url: website, snippet: page.slice(0, 900) });
    }
    // one entry per page: the website's own front page may also be a search result
    const norm = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "").toLowerCase();
    const unique = sources.filter((x, i) => sources.findIndex((y) => norm(y.url) === norm(x.url)) === i);
    return { provider: "tavily", mode, query, answer: body.answer?.slice(0, 600), sources: unique };
  } catch (err) {
    return {
      provider: "tavily",
      mode: "unavailable",
      query,
      sources: [],
      error: err instanceof Error ? `Tavily could not be reached (${err.message}).` : "Tavily could not be reached.",
    };
  }
}

async function extractPage(url: string): Promise<string | null> {
  const full = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  const res = await fetch("https://api.tavily.com/extract", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ urls: [full], format: "text" }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { results?: { raw_content?: string }[] };
  return body.results?.[0]?.raw_content?.replace(/\s+/g, " ") ?? null;
}
