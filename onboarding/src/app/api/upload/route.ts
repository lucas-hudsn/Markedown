import { ingest, ingestExample, ingestUrl, ingestUrls } from "@/lib/engine";
import { bad, json, sessionFrom, withSessionLock, withStore } from "@/lib/http";
import { instagramUrl, normalizeHandle } from "@/lib/social/handle";

export const maxDuration = 300;
const MAX_BYTES = 40 * 1024 * 1024;

async function post(req: Request) {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = await req.json().catch(() => ({}));
    return withSessionLock(body.sessionId, () => postJson(body));
  }
  const form = await req.formData().catch(() => null);
  if (!form) return bad("expected multipart form data");
  return withSessionLock(form.get("sessionId"), () => postFile(form));
}

async function postJson(body: { sessionId?: unknown; [k: string]: any }) {
  {
    const session = await sessionFrom(body.sessionId);
    if (!session) return bad("session not found", 404);
    if (typeof body.url === "string" && body.url.trim()) return json(await ingestUrl(session, body.url.trim().slice(0, 500)));
    // { urls } reads a list of pages. The page sends one address per request with `more`, so each row can show
    // how it went, and closes with { urls: [], earlier: [what was read], failed: how many were not, have: how
    // many the session held already }: that request compares and speaks.
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((u): u is string => typeof u === "string" && !!u.trim()).map((u) => u.trim().slice(0, 500)) : []);
    // { instagram: "@name" } reads one public Instagram profile through Apify (or a recording of it). It is one
    // more source, so it travels the same way as a page: alone it is read and reported at once; with `more`, or
    // next to { urls }, it is part of a batch and gets its own line in `pages`. An address on instagram.com
    // inside { urls } is taken for a profile too.
    const named = typeof body.instagram === "string" && body.instagram.trim() ? body.instagram.trim().slice(0, 200) : null;
    const profile = named ? normalizeHandle(named) : null;
    if (named && !profile) return bad("instagram must be a profile name such as @yourcompany, or its address on instagram.com");
    const batch = Array.isArray(body.urls) || body.more === true;
    if (profile && !batch) return json(await ingestUrl(session, instagramUrl(profile)));
    const urls = [...strings(body.urls), ...(profile ? [instagramUrl(profile)] : [])];
    const closing = Array.isArray(body.urls) && Array.isArray(body.earlier);
    if (urls.length || closing)
      return json(await ingestUrls(session, urls, { more: body.more === true, earlier: strings(body.earlier).slice(0, 40), failedEarlier: Number(body.failed) || 0, haveEarlier: Number(body.have) || 0 }));
    if (!body.example) return bad("send a file, { url }, { urls }, { instagram }, or { example: true }");
    // { example: true } is the default set; { example: "zalando" } names one. `file` is one file of the set,
    // by its path in example.json: nothing else on the disk can be asked for this way.
    return json(
      await ingestExample(session, {
        set: typeof body.example === "string" ? body.example.slice(0, 40) : undefined,
        only: body.only === "files" || body.only === "web" ? body.only : undefined,
        file: typeof body.file === "string" ? body.file.slice(0, 200) : undefined,
        more: body.more === true,
        summary: body.summary === true,
      }),
    );
  }
}

async function postFile(form: FormData) {
  const session = await sessionFrom(form.get("sessionId"));
  if (!session) return bad("session not found", 404);
  const file = form.get("file");
  if (!(file instanceof File)) return bad("file is required");
  if (file.size > MAX_BYTES) return bad("file is larger than 40 MB", 413);
  const data = new Uint8Array(await file.arrayBuffer());
  return json(await ingest(session, { name: file.name, data }));
}

export const POST = withStore(post);
