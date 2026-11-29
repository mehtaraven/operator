/**
 * Who may open the operator dashboard: the people on this list, and only them. This file is data only (no logic) so that a change
 * to it is a one-line, easy-to-review diff. To add or remove someone, edit it in a reviewed commit (it ships with the next
 * deploy); there is no deployment setting for it.
 *
 * Rules, enforced by `tests/allowed-users.spec.ts` so a typo fails CI instead of silently locking someone out or letting the wrong
 * person in: lower-case, one `@paymentus.com` address per line, no duplicates, sorted A to Z.
 *
 * Emails only, no secrets. An empty list lets nobody in (fail closed). Being on the list is not enough on its own: the signed-in
 * user must also have a verified email on the company domain (see `access.ts`).
 *
 * The list is frozen, so nothing can add to it at run time.
 */
export const OPERATOR_ALLOWED_EMAILS = Object.freeze([
    "anasingh@paymentus.com",
    "egelernter@paymentus.com",
    "ramehta@paymentus.com",
    "ugarg@paymentus.com",
] as const);
