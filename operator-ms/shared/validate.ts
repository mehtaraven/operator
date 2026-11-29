import { badRequest } from "./errors";

/**
 * Query-string readers for route handlers. Each returns a typed value or throws a 400, so handlers never see
 * raw, unchecked input. Repeated params (`?a=1&a=2`) are rejected rather than guessed at.
 */
type Query = Record<string, unknown>;

function single(query: Query, name: string): string | undefined {
    const value = query[name];
    if (value === undefined || value === "") return undefined;
    if (typeof value !== "string") throw badRequest(`"${name}" must be given once`);
    return value;
}

export function optionalString(query: Query, name: string, pattern: RegExp, maxLength: number): string | undefined {
    const value = single(query, name);
    if (value === undefined) return undefined;
    if (value.length > maxLength || !pattern.test(value)) throw badRequest(`"${name}" is not valid`);
    return value;
}

export function optionalEnum<T extends string>(query: Query, name: string, allowed: readonly T[]): T | undefined {
    const value = single(query, name);
    if (value === undefined) return undefined;
    if (!(allowed as readonly string[]).includes(value)) throw badRequest(`"${name}" must be one of: ${allowed.join(", ")}`);
    return value as T;
}

export function intInRange(query: Query, name: string, { min, max, fallback }: { min: number; max: number; fallback: number }): number {
    const value = single(query, name);
    if (value === undefined) return fallback;
    if (!/^\d{1,6}$/.test(value)) throw badRequest(`"${name}" must be a whole number`);
    const parsed = Number(value);
    if (parsed < min || parsed > max) throw badRequest(`"${name}" must be between ${min} and ${max}`);
    return parsed;
}
