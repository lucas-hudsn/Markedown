import { NextResponse } from "next/server";
import { loadSession } from "./store";
import type { Session } from "./types";

export const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
export const bad = (message: string, status = 400) => json({ error: message }, status);

export async function sessionFrom(id: unknown): Promise<Session | null> {
  if (typeof id !== "string") return null;
  try {
    return await loadSession(id);
  } catch {
    return null;
  }
}
