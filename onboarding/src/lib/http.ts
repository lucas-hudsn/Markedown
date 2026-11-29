import { NextResponse } from "next/server";
import { loadSession } from "./store";
import type { Session } from "./types";

export const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
export const bad = (message: string, status = 400) => json({ error: message }, status);

/** The session store (ClickHouse) did not answer. Different from "no such session". */
export class StoreDownError extends Error {}
export const STORE_DOWN_MESSAGE = "Your work could not be saved or loaded right now. It is not lost. Try again in a minute, or tell the person who runs your Markedown setup.";
export function storeDown(): Response {
  return bad(STORE_DOWN_MESSAGE, 503);
}

/** null: no such session (or not an id). Throws StoreDownError when the store itself fails. */
export async function sessionFrom(id: unknown): Promise<Session | null> {
  if (typeof id !== "string") return null;
  try {
    return await loadSession(id);
  } catch (err) {
    throw new StoreDownError(err instanceof Error ? err.message : "store down");
  }
}

/** Wraps a route handler: a store outage answers 503 with a plain message. Any other error is rethrown. */
export function withStore<A extends unknown[]>(handler: (...args: A) => Promise<Response>): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    try {
      return await handler(...args);
    } catch (err) {
      if (err instanceof StoreDownError) return storeDown();
      throw err;
    }
  };
}

const locks: Map<string, Promise<unknown>> = ((globalThis as { __sessionLocks?: Map<string, Promise<unknown>> }).__sessionLocks ??= new Map());

/**
 * Runs fn after every earlier task for the same session id has finished (whether it worked or not), so two
 * requests for one session never load and save at the same time. Different ids run in parallel.
 */
export function withSessionLock<T>(id: unknown, fn: () => Promise<T>): Promise<T> {
  if (typeof id !== "string") return fn();
  const prev = locks.get(id) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  locks.set(id, tail);
  void tail.then(() => {
    if (locks.get(id) === tail) locks.delete(id);
  });
  return run;
}
