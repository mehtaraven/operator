/**
 * Controls which environments the operator dashboard is allowed to run in.
 *
 * The dashboard is an internal tool for SIT and local development only. It must not run on any other host.
 * This is enforced in code (not deployment config) by checking the host's own public URL.
 * If the hostname is not on this list, the module registers nothing and stays silent.
 *
 * To allow a new host: add it to OPERATOR_ALLOWED_HOSTS in a reviewed commit.
 */

/** The only hostnames where the dashboard is enabled. Exact matches only — no subdomains, no suffixes. */
const OPERATOR_ALLOWED_HOSTS: readonly string[] = ["devportal-sit.paymentus.io", "localhost", "127.0.0.1"];

/** Extracts the lowercase hostname from a URL string. Returns undefined if the value is missing or not a valid URL. */
function hostnameOf(url: string | null | undefined): string | undefined {
    if (typeof url !== "string" || url.trim() === "") return undefined;
    try {
        return new URL(url.trim()).hostname.toLowerCase();
    } catch {
        return undefined;
    }
}

/** Returns true only when the URL's hostname exactly matches one of the allowed hosts. */
export function isOperatorEnvironment(auth0BaseUrl: string | null | undefined): boolean {
    const host = hostnameOf(auth0BaseUrl);
    return host !== undefined && OPERATOR_ALLOWED_HOSTS.includes(host);
}
