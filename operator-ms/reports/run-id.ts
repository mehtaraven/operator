/**
 * Run ID encoding/decoding and input validation.
 *
 * A run ID is "branch~build" (e.g. "feature/my-branch~42").
 * Tilde is used as separator because it never appears in Drone branch names or build numbers.
 * IDs are human-readable and appear in URLs, so they must also be safe as S3 key fragments.
 */

import { RunKey } from "./types";

// Valid Drone branch: starts with alphanumeric, allows dots/underscores/hyphens,
// slashes allowed for sub-paths but no empty/leading/trailing segments.
const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9._-]+)*$/;
const BRANCH_MAX_LENGTH = 200;

// Build numbers are numeric only (1–15 digits). Local runs use epoch-ms as build number.
const BUILD_PATTERN = /^\d{1,15}$/;

/** Returns true if the branch name is safe to use in an S3 storage path. */
export function isValidBranch(branch: string): boolean {
    return branch.length <= BRANCH_MAX_LENGTH && BRANCH_PATTERN.test(branch);
}

/** Returns true if both branch and build are valid. */
export const isValidRunKey = ({ branch, build }: RunKey): boolean =>
    isValidBranch(branch) && BUILD_PATTERN.test(build);

/** Encodes a run key as "branch~build". Example: { branch: "dev", build: "42" } → "dev~42" */
export function encodeRunId({ branch, build }: RunKey): string {
    return `${branch}~${build}`;
}

/**
 * Decodes a run ID back to a RunKey, or returns undefined if invalid.
 * Strict on purpose — decoded keys are used to build S3 paths.
 */
export function decodeRunId(id: string): RunKey | undefined {
    const tilde = id.lastIndexOf("~");
    if (tilde <= 0) return undefined;
    const key: RunKey = { branch: id.slice(0, tilde), build: id.slice(tilde + 1) };
    return isValidRunKey(key) ? key : undefined;
}
