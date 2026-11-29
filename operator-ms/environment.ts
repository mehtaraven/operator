/**
 * The operator dashboard is an internal Web SDK team tool. It is hosted only in developer-portal SIT (and on a developer's
 * machine), never in production. developer-portal-ms is one image used by every environment, so the environment is
 * decided here, in code, from the one value every environment already has to get right: the service's own public base URL
 * (`--auth0-base-url`, which Auth0 login depends on).
 *
 * Fail closed: anything not on this list (production, look-alike domains, missing or malformed value) is not allowed.
 * To change where the tool may run, change this list in a reviewed commit, not a deployment setting.
 */
export const OPERATOR_ALLOWED_HOSTS: readonly string[] = ["devportal-sit.paymentus.io", "localhost", "127.0.0.1"];

/** Lower-cased hostname of a URL, or undefined when the value is missing or not a URL. */
export function hostnameOf(url: string | null | undefined): string | undefined {
    if (typeof url !== "string" || url.trim() === "") return undefined;
    try {
        return new URL(url.trim()).hostname.toLowerCase();
    } catch {
        return undefined;
    }
}

/** True only when `auth0BaseUrl`'s hostname exactly matches an allowed host (no suffix or substring matching). */
export function isOperatorEnvironment(auth0BaseUrl: string | null | undefined): boolean {
    const host = hostnameOf(auth0BaseUrl);
    return host !== undefined && OPERATOR_ALLOWED_HOSTS.includes(host);
}
