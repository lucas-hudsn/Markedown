import { NextResponse } from "next/server";
import { loadSession } from "./store";
import type { Session } from "./types";

export const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
export const bad = (message: string, status = 400) => json({ error: message }, status);

/** The session store (ClickHouse) did not answer. Different from "no such session". */
export class StoreDownError extends Error {}
export const STORE_DOWN_MESSAGE = "The session store does not answer. Your work is saved; start ClickHouse and try again.";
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
