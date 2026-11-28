// Types for score-example.mjs, so the tests can use its scoring.
export type PartScore = { part: string; filled: number; of: number; missing: string[] };
export type Check = { check: string; ok: boolean; got: unknown };
export function score(brand: unknown, expected?: unknown): { parts: PartScore[]; waiting: Record<string, number>; checks: Check[]; passed: number };
export function at(obj: unknown, dotted: string): unknown;
export function filled(value: unknown): boolean;
export const PARTS: [string, string[]][];
