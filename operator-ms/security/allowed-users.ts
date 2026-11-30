/**
 * The email allow-list and the function that validates it.
 *
 * To add or remove someone: edit OPERATOR_ALLOWED_EMAILS below.
 * Rules: lowercase, one @paymentus.com address per line, no duplicates, sorted A–Z.
 *
 * Being on this list is not enough — the user must also have a verified email
 * and an active Auth0 session (see access.ts).
 */

import { ConfigError } from "../shared/errors";

/** Who may open the operator dashboard. Frozen so nothing can add to it at runtime. */
export const OPERATOR_ALLOWED_EMAILS = Object.freeze([
    "anasingh@paymentus.com",
    "egelernter@paymentus.com",
    "ramehta@paymentus.com",
    "ugarg@paymentus.com",
] as const);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validates and normalises the email list at startup into a Set for O(1) lookups.
 * Throws if any entry is malformed — silently skipping would hide a typo that locks someone out.
 */
export function parseAllowedEmails(emails: readonly string[]): ReadonlySet<string> {
    const invalid = emails.filter((email) => typeof email !== "string" || !EMAIL_PATTERN.test(email.trim()));
    if (invalid.length > 0) {
        throw new ConfigError(`Invalid allowed emails: ${invalid.length} invalid entries`);
    }
    return new Set(emails.map((email) => email.trim().toLowerCase()));
}
