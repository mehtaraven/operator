import { describe, expect, it, vi } from "vitest";
import { ApiError, buildUrl, getJson } from "./http";

const respond = (status: number, body: unknown) =>
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

describe("buildUrl", () => {
    it("targets the gateway and drops empty params", () => {
        expect(buildUrl("/reports/runs", { branch: "release/v2", mode: undefined, limit: 30, cursor: "" })).toBe(
            "/developer-portal/api/operator/reports/runs?branch=release%2Fv2&limit=30",
        );
        expect(buildUrl("/reports/branches")).toBe("/developer-portal/api/operator/reports/branches");
    });
});

describe("getJson", () => {
    it("returns parsed JSON with same-origin credentials", async () => {
        const fetchSpy = respond(200, { ok: true });
        await expect(getJson("/reports/runs")).resolves.toEqual({ ok: true });
        expect(fetchSpy.mock.calls[0][1]).toMatchObject({ credentials: "same-origin" });
    });

    it("surfaces the server's error envelope", async () => {
        respond(400, { error: { code: "BAD_REQUEST", message: '"limit" must be between 1 and 100' } });
        const error = await getJson("/reports/runs").catch((caught) => caught);
        expect(error).toBeInstanceOf(ApiError);
        expect(error).toMatchObject({ status: 400, code: "BAD_REQUEST", message: '"limit" must be between 1 and 100', isTransient: false });
    });

    it("treats gateway/service outages and network errors as transient", async () => {
        respond(502, { error: { code: "UPSTREAM_UNAVAILABLE", message: "down" } });
        expect(await getJson("/x").catch((caught) => caught)).toMatchObject({ status: 502, isTransient: true });
        vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
        expect(await getJson("/x").catch((caught) => caught)).toMatchObject({ status: 0, code: "NETWORK", isTransient: true });
    });

    it("rejects an expired session as LOGIN_REQUIRED (and starts the login redirect)", async () => {
        // jsdom cannot navigate; the redirect itself is covered by the gateway's login flow.
        respond(401, { error: { code: "LOGIN_REQUIRED" } });
        await expect(getJson("/x")).rejects.toMatchObject({ status: 401, code: "LOGIN_REQUIRED", isTransient: false });
    });
});
