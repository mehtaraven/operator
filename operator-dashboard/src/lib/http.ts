/**
 * The only way the dashboard talks to the server.
 *
 * All requests go to the developer-portal-ms gateway on the same origin.
 * This means the browser's Auth0 session cookie is sent automatically with every request —
 * no token management needed in the frontend.
 *
 * API_BASE is the path prefix where operator-ms mounts its routes on the portal server.
 * Every API hook in features/reports/api.ts calls getJson() with a path relative to this base.
 */
const API_BASE = "/developer-portal/api/operator";

/** Error with the server's `{ error: { code, message } }` envelope, or a synthesized one. */
export class ApiError extends Error {
    constructor(
        readonly status: number,
        readonly code: string,
        message: string,
    ) {
        super(message);
        this.name = "ApiError";
    }

    /** Worth retrying: the service or network had a moment, not the request itself. */
    get isTransient(): boolean {
        return this.status === 0 || this.status === 502 || this.status === 503 || this.status === 504;
    }
}

type QueryParams = Record<string, string | number | undefined>;

function buildUrl(path: string, params: QueryParams = {}): string {
    const search = new URLSearchParams();
    for (const [name, value] of Object.entries(params)) {
        if (value !== undefined && value !== "") search.set(name, String(value));
    }
    const query = search.toString();
    return `${API_BASE}${path}${query ? `?${query}` : ""}`;
}

/** Session expired: send the browser through login and back to where it was. */
function redirectToLogin(): void {
    const here = window.location.pathname + window.location.search;
    window.location.assign(`/login?fromUrl=${encodeURIComponent(here)}`);
}

export async function getJson<T>(path: string, params?: QueryParams, signal?: AbortSignal): Promise<T> {
    let response: Response;
    try {
        response = await fetch(buildUrl(path, params), { credentials: "same-origin", headers: { Accept: "application/json" }, signal });
    } catch (error) {
        if ((error as Error).name === "AbortError") throw error;
        throw new ApiError(0, "NETWORK", "Could not reach the server. Check your connection.");
    }
    if (response.status === 401) {
        redirectToLogin();
        throw new ApiError(401, "LOGIN_REQUIRED", "Your session has expired. Redirecting to sign in…");
    }
    if (!response.ok) {
        const body = (await response.json().catch(() => undefined)) as { error?: { code?: string; message?: string } } | undefined;
        throw new ApiError(response.status, body?.error?.code ?? "HTTP_ERROR", body?.error?.message ?? `Request failed (${response.status})`);
    }
    return (await response.json()) as T;
}
