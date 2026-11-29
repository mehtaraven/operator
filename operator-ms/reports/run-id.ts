import { RunKey } from "./types";

/**
 * Run ids and cursors are opaque to clients but strictly parsed here. An id is `<base64url(branch)>.<build>`:
 * URL-safe, reversible, unambiguous for branches containing `/`. Decoding validates every part and rejects
 * non-canonical encodings, so a storage key rebuilt from a decoded id can never escape the reports prefix.
 */

/** Drone branch names: path-like, no empty/`.`/`..` segments, no leading or trailing slash. */
const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9._-]+)*$/;
const BRANCH_MAX_LENGTH = 200;
/** Drone build numbers (and epoch-ms stand-ins for local runs). */
const BUILD_PATTERN = /^\d{1,15}$/;
const ID_PATTERN = /^([A-Za-z0-9_-]{1,300})\.(\d{1,15})$/;
const CURSOR_PATTERN = /^(\d{1,15})~([A-Za-z0-9_-]{1,300}\.\d{1,15})$/;

export function isValidBranch(branch: string): boolean {
    return (
        branch.length <= BRANCH_MAX_LENGTH &&
        BRANCH_PATTERN.test(branch) &&
        branch.split("/").every((segment) => segment !== "." && segment !== "..")
    );
}

export const isValidRunKey = ({ branch, build }: RunKey): boolean => isValidBranch(branch) && BUILD_PATTERN.test(build);

export function encodeRunId({ branch, build }: RunKey): string {
    return `${Buffer.from(branch, "utf8").toString("base64url")}.${build}`;
}

export function decodeRunId(id: string): RunKey | undefined {
    const match = ID_PATTERN.exec(id);
    if (!match) return undefined;
    const key: RunKey = { branch: Buffer.from(match[1], "base64url").toString("utf8"), build: match[2] };
    if (!isValidRunKey(key) || encodeRunId(key) !== id) return undefined;
    return key;
}

/** Position in the newest-first listing: `<storedAt>~<id>`. Stable when new runs are added on top. */
export interface CursorPosition {
    storedAt: number;
    id: string;
}

export const encodeCursor = ({ storedAt, id }: CursorPosition): string => `${storedAt}~${id}`;

export function decodeCursor(cursor: string): CursorPosition | undefined {
    const match = CURSOR_PATTERN.exec(cursor);
    if (!match || !decodeRunId(match[2])) return undefined;
    return { storedAt: Number(match[1]), id: match[2] };
}
