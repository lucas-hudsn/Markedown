import { DesignChoiceError, assignArchetypes, buildDesignSystems, buildDesignSystemsWithPicker } from "@/lib/design-system";
import { chooseDesign } from "@/lib/engine";
import { bad, json, sessionFrom, withSessionLock, withStore } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * One design system per planned document.
 *   ?sessionId=…                 the index: which documents, which format, which file
 *   ?sessionId=…&doc=<id>        one document's design system
 *   ?sessionId=…&all=1           everything in one JSON: { index, documents }
 *   add &download=1 for a file
 *
 * For card 6, which lets the owner pick another value for a part of a document:
 *   ?sessionId=…&all=1&picker=1          { index, documents, picker }: per document, what can be picked for each part
 *   ?sessionId=…&doc=<id>&alternatives=1 that list for one document
 * The lists are for the page. They are never part of a downloaded file.
 */
async function get(req: Request) {
  const url = new URL(req.url);
  return withSessionLock(url.searchParams.get("sessionId"), () => read(req, url));
}

async function read(req: Request, url: URL) {
  const session = await sessionFrom(url.searchParams.get("sessionId"));
  if (!session) return bad("session not found", 404);
  await assignArchetypes(session);
  const doc = url.searchParams.get("doc");
  const download = !!url.searchParams.get("download");
  const wantPicker = !download && !!(doc ? url.searchParams.get("alternatives") : url.searchParams.get("all") && url.searchParams.get("picker"));
  const built = wantPicker ? await buildDesignSystemsWithPicker(session) : { ...(await buildDesignSystems(session)), picker: null };
  const { index, documents, picker } = built;
  if (doc && !documents[doc]) return bad("no design system for that document", 404);
  const body = doc ? (picker ? picker[doc] : documents[doc]) : url.searchParams.get("all") ? (picker ? { index, documents, picker } : { index, documents }) : index;
  const name = doc ? `${index.brand_id}.${doc}.design-system.json` : url.searchParams.get("all") ? `${index.brand_id}.design-systems.json` : `${index.brand_id}.design-systems.index.json`;
  const headers: Record<string, string> = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  if (download) headers["Content-Disposition"] = `attachment; filename="${name}"`;
  return new Response(JSON.stringify(body, null, 2) + "\n", { headers });
}

/**
 * Card 6: pick another value for one part of a document's design, or take a pick back.
 *   { sessionId, doc, slot, value }        doc: a plan item id, or "*" for every document
 *                                          slot: color.primary | color.secondary | color.accent | color.text | color.background |
 *                                                color.surface | font.heading | font.body | logo.on_light | logo.on_dark
 *                                          value: a colour or typeface the sources show for that part; for a logo the id of its source file
 *   { sessionId, doc, slot, value: null }  back to the measured value for that part
 *   { sessionId, doc, reset: true }        back to the measured values for the whole document ("*": the picks made for all documents)
 * Answers with the session, like every other step. 400 for a value the sources do not show: nothing can be typed in.
 */
async function run(body: { sessionId?: unknown; [k: string]: any }) {
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  if (typeof body.doc !== "string" || !body.doc) return bad("doc must be a document id from the plan, or \"*\" for every document");
  if (!body.reset && !("value" in body)) return bad("give a value, value: null to take a pick back, or reset: true");
  try {
    return json(await chooseDesign(session, { doc: body.doc, slot: body.slot, value: body.value, reset: body.reset === true }));
  } catch (err) {
    if (err instanceof DesignChoiceError) return bad(err.message);
    throw err;
  }
}

export const GET = withStore(get);
async function post(req: Request) {
  const body = await req.json().catch(() => ({}));
  return withSessionLock(body.sessionId, () => run(body));
}

export const POST = withStore(post);
