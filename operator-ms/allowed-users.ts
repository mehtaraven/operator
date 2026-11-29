import { ConfigError } from "./shared/errors";

// One "@", no whitespace, a dotted domain. Deliberately simple: this guards against typos in the list, not against exotic addresses.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Normalises the list once (trim, lower-case, de-duplicate) into a set, so each request is a single O(1) lookup. A malformed or
 * blank entry throws instead of being skipped: silently dropping it would hide a typo that locks someone out.
 */
export function parseAllowedEmails(emails: readonly string[]): ReadonlySet<string> {
    const invalid = emails.filter((email) => typeof email !== "string" || !EMAIL_PATTERN.test(email.trim()));
    if (invalid.length > 0) {
        throw new ConfigError(`Invalid operator allowed emails (${invalid.length} entr${invalid.length === 1 ? "y" : "ies"} are not email addresses)`);
    }
    return new Set(emails.map((email) => email.trim().toLowerCase()));
}
