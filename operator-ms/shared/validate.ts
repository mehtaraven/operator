/**
 * Query-string readers for route handlers.
 * Each function returns a typed value or throws a 400 HttpError, so route handlers
 * never touch raw, unvalidated input.
 * Repeated params (e.g. ?a=1&a=2) are rejected rather than silently picked.
 */

import { badRequest } from "./errors";

type Query = Record<string, unknown>;

// Returns the string value for a param, undefined if absent/empty, throws 400 if repeated.
function readParam(query: Query, name: string): string | undefined {
    const value = query[name];
    if (value === undefined || value === "") return undefined;
    if (typeof value !== "string") throw badRequest(`"${name}" must be given once`);
    return value;
}

/** Returns the string value if present and it matches the pattern + length, undefined if absent. */
export function optionalString(query: Query, name: string, pattern: RegExp, maxLength: number): string | undefined {
    const value = readParam(query, name);
    if (value === undefined) return undefined;
    if (value.length > maxLength || !pattern.test(value)) throw badRequest(`"${name}" is not valid`);
    return value;
}

/** Returns the value if it is one of the allowed strings, undefined if absent. */
export function optionalEnum<T extends string>(query: Query, name: string, allowed: readonly T[]): T | undefined {
    const value = readParam(query, name);
    if (value === undefined) return undefined;
    if (!(allowed as readonly string[]).includes(value)) throw badRequest(`"${name}" must be one of: ${allowed.join(", ")}`);
    return value as T;
}

/** Returns the integer value within [min, max], or the fallback if the param is absent. */
export function intInRange(query: Query, name: string, { min, max, fallback }: { min: number; max: number; fallback: number }): number {
    const value = readParam(query, name);
    if (value === undefined) return fallback;
    if (!/^\d{1,6}$/.test(value)) throw badRequest(`"${name}" must be a whole number`);
    const parsed = Number(value);
    if (parsed < min || parsed > max) throw badRequest(`"${name}" must be between ${min} and ${max}`);
    return parsed;
}
