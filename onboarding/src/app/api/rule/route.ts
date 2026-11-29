import { decideRules } from "@/lib/engine";
import { bad, json, sessionFrom, withSessionLock, withStore } from "@/lib/http";
import { RULE_ACTIONS, type RuleAction } from "@/lib/rule-decisions";

/**
 * The owner's decision on rules the guide proposed from a brand guide's own text.
 * `action`: confirm, unsure (kept for review, not used as a rule), drop, or reopen (undecided again).
 * `ids`: rule ids, or "all" for every rule nobody has decided yet.
 */
async function run(body: { sessionId?: unknown; [k: string]: any }) {
  const session = await sessionFrom(body.sessionId);
  if (!session) return bad("session not found", 404);
  if (!RULE_ACTIONS.includes(body.action)) return bad("action must be confirm, unsure, drop or reopen");
  const action = body.action as RuleAction;
  const ids = body.ids === "all" ? "all" : Array.isArray(body.ids) ? body.ids.map(String).slice(0, 200) : null;
  if (!ids) return bad("ids must be a list of rule ids, or \"all\"");
  // "all" stands for the undecided rules, and those are open already
  if (ids === "all" && action === "reopen") return bad("reopen needs a list of rule ids");
  return json(await decideRules(session, ids, action));
}

async function post(req: Request) {
  const body = await req.json().catch(() => ({}));
  return withSessionLock(body.sessionId, () => run(body));
}

export const POST = withStore(post);
