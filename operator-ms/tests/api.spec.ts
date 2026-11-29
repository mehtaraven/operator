import chai from "chai";
import chaiHttp from "chai-http";
import express, { Router } from "express";
import { OPERATOR_API_PATH, createApiRouter } from "../api";
import { encodeRunId } from "../reports/run-id";
import { resolveSettings } from "../settings";
import { asyncHandler } from "../shared/async-handler";
import { errorHandler, requestContext } from "../shared/http";
import { silentLogger } from "../shared/logger";

chai.use(chaiHttp);

const API = `${OPERATOR_API_PATH}/reports`;
const app = express().use(
    OPERATOR_API_PATH,
    createApiRouter(resolveSettings({ operatorReportSource: "local" }, { development: true }), silentLogger),
);

describe("operator reports API (local sample reports)", () => {
    it("lists runs newest first, sets security + cache headers, and pages with a stable cursor", async () => {
        const response = await chai.request(app).get(`${API}/runs`);
        expect(response.status).toBe(200);
        expect(response.body.runs.map((run: { meta: { buildNumber: string } }) => run.meta.buildNumber)).toEqual(["103", "102", "101"]);
        expect(response.body).toMatchObject({ nextCursor: null, skipped: 0 });
        expect(response.headers["cache-control"]).toBe("private, max-age=30");
        expect(response.headers["x-content-type-options"]).toBe("nosniff");
        expect(response.headers["x-request-id"]).toBeDefined();

        const first = await chai.request(app).get(`${API}/runs?branch=dev&limit=1`);
        expect(first.body.runs).toHaveLength(1);
        const next = await chai.request(app).get(`${API}/runs?branch=dev&limit=1&cursor=${first.body.nextCursor}`);
        expect(next.body.runs[0].meta.buildNumber).toBe("101");
    });

    it("returns a run with its analysis, and 404 (via the async error path) or 400 for bad ids", async () => {
        const id = encodeRunId({ branch: "dev", build: "102" });
        const detail = await chai.request(app).get(`${API}/runs/${id}`);
        expect(detail.status).toBe(200);
        expect(detail.body).toMatchObject({ id, meta: { buildNumber: "102" }, passRate: 81.3 });
        expect(detail.body.analysis.tests[0].status).toBe("failed");
        expect(detail.headers["cache-control"]).toContain("immutable");

        const missing = await chai.request(app).get(`${API}/runs/${encodeRunId({ branch: "dev", build: "9" })}`);
        expect(missing.status).toBe(404);
        expect(missing.body.error).toMatchObject({ code: "NOT_FOUND", requestId: expect.any(String) });
        expect((await chai.request(app).get(`${API}/runs/..%2F..%2Fetc`)).status).toBe(400);
    });

    it("serves trends, branches and the storage status", async () => {
        const trends = await chai.request(app).get(`${API}/trends?limit=2`);
        expect(trends.body.points.map((point: { buildNumber: string }) => point.buildNumber)).toEqual(["102", "103"]);
        expect(trends.body.stats.runs).toBe(2);
        expect(trends.body.mostFailing.length).toBeGreaterThan(0);

        const branches = await chai.request(app).get(`${API}/branches`);
        expect(branches.body.branches.map((branch: { branch: string }) => branch.branch)).toEqual([
            "feature/PSDK-917-build-genai-playwright-based-e2e-test-suite",
            "dev",
        ]);

        const status = await chai.request(app).get(`${API}/status`);
        expect(status.status).toBe(200);
        expect(status.body).toEqual({ source: "local", reachable: true });
    });

    it.each([
        `${API}/runs?limit=0`,
        `${API}/runs?limit=101`,
        `${API}/runs?mode=other`,
        `${API}/runs?branch=../x`,
        `${API}/runs?branch=a&branch=b`,
        `${API}/runs?branch[x]=y`,
        `${API}/runs?cursor=%3Cscript%3E`,
        `${API}/trends?status=FAILED`,
    ])("rejects invalid input: %s", async (url) => {
        const response = await chai.request(app).get(url);
        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe("BAD_REQUEST");
    });

    it("has only GET routes and answers unknown paths with the error envelope", async () => {
        expect((await chai.request(app).post(`${API}/runs`)).status).toBe(404);
        const response = await chai.request(app).get(`${OPERATOR_API_PATH}/nope`);
        expect(response.status).toBe(404);
        expect(response.body.error.code).toBe("NOT_FOUND");
    });

    it("reuses a well-formed incoming request id and replaces a malformed one", async () => {
        const reused = await chai.request(app).get(`${API}/status`).set("x-request-id", "abcdef12-3456");
        expect(reused.headers["x-request-id"]).toBe("abcdef12-3456");
        const replaced = await chai.request(app).get(`${API}/status`).set("x-request-id", "bad id!");
        expect(replaced.headers["x-request-id"]).not.toBe("bad id!");
    });
});

describe("error handling", () => {
    const router = Router();
    router.use(requestContext(silentLogger));
    router.get(
        "/boom",
        asyncHandler(async () => {
            throw new Error("secret internals");
        }),
    );
    router.get("/client", (_req, _res, next) => next(Object.assign(new Error("too large"), { status: 413 })));
    router.use(errorHandler);
    const errorApp = express().use("/t", router);

    it("turns an unexpected failure in an async route into a 500 without leaking details", async () => {
        const response = await chai.request(errorApp).get("/t/boom");
        expect(response.status).toBe(500);
        expect(response.body.error).toMatchObject({ code: "INTERNAL", message: "Internal error" });
        expect(JSON.stringify(response.body)).not.toContain("secret");
    });

    it("keeps 4xx statuses raised by Express itself", async () => {
        const response = await chai.request(errorApp).get("/t/client");
        expect(response.status).toBe(413);
        expect(response.body.error.code).toBe("BAD_REQUEST");
    });
});
