import { analyzeRun, buildTrends, passRate } from "../reports/aggregate";
import { decodeRunId, encodeRunId } from "../reports/run-id";
import { HttpError, upstreamUnavailable } from "../shared/errors";
import { ReportsService } from "../reports/service";
import { MemoryRepository, makeReport, makeRuns } from "./helpers";

describe("aggregate", () => {
    it("computes pass rate over tests that ran", () => {
        expect(passRate({ total: 10, skipped: 2, passed: 6 })).toBe(75);
        expect(passRate({ total: 3, skipped: 0, passed: 2 })).toBe(66.7);
        expect(passRate({ total: 0, skipped: 0, passed: 0 })).toBe(100);
    });

    it("orders points oldest first and ranks tests from tests[] and legacy lists", () => {
        const withTests = makeReport({
            meta: { finishedAt: "2026-10-02T00:00:00.000Z" },
            tests: [
                { title: "a", area: "x", file: "f", line: 1, status: "failed", durationMs: 1, retries: 0 },
                { title: "b", area: "x", file: "f", line: 2, status: "flaky", durationMs: 1, retries: 1 },
                { title: "c", area: "x", file: "f", line: 3, status: "passed", durationMs: 1, retries: 0 },
            ],
        });
        const legacy = makeReport({
            meta: { finishedAt: "2026-10-01T00:00:00.000Z" },
            failures: [{ title: "old", file: "spec.ts", line: 1, reason: "r", retries: 0, category: "regression", cause: "c" }],
            flaky: ["shaky"],
        });
        const trends = buildTrends([
            { id: "new", report: withTests },
            { id: "old", report: legacy },
        ]);
        expect(trends.points.map((point) => point.id)).toEqual(["old", "new"]);
        expect(trends.mostFailing.map((entry) => entry.title)).toEqual(["a", "old"]); // tie on 1 failure: by title
        expect(trends.mostFlaky.map((entry) => entry.title)).toEqual(["b", "shaky"]);
        expect(trends.mostFailing.find((entry) => entry.title === "c")).toBeUndefined();
    });

    it("computes trend stats, including for no runs", () => {
        const runs = [
            {
                id: "a",
                report: makeReport({
                    meta: { durationMs: 1000, finishedAt: "2026-10-01T00:00:00.000Z" },
                    totals: { total: 4, passed: 2, failed: 2, skipped: 0, flaky: 0 },
                }),
            },
            { id: "b", report: makeReport({ meta: { durationMs: 3000, finishedAt: "2026-10-02T00:00:00.000Z" } }) },
        ];
        expect(buildTrends(runs).stats).toMatchObject({ runs: 2, avgPassRate: 75, avgDurationMs: 2000, latest: { id: "b" } });
        expect(buildTrends([]).stats).toEqual({ runs: 0, avgPassRate: 100, avgDurationMs: 0, latest: null });
    });

    it("analyzes a run: merged rows (problems first), counts, cause groups and sorted areas", () => {
        const failure = (title: string, cause: string, category: "environment" | "regression") => ({
            title,
            file: "spec.ts",
            line: 1,
            reason: `${cause}!`,
            retries: 1,
            category,
            cause,
        });
        const report = makeReport({
            tests: [
                { title: "ok", area: "a", file: "spec.ts", line: 1, status: "passed", durationMs: 5, retries: 0 },
                { title: "boom", area: "a", file: "spec.ts", line: 2, status: "failed", durationMs: 5, retries: 1 },
                { title: "shaky", area: "b", file: "spec.ts", line: 3, status: "flaky", durationMs: 5, retries: 1 },
                { title: "odd", area: "b", file: "spec.ts", line: 4, status: "weird" as never, durationMs: 5, retries: 0 },
                { title: "bang", area: "b", file: "spec.ts", line: 5, status: "failed", durationMs: 5, retries: 1 },
            ],
            failures: [
                failure("boom", "timeout", "environment"),
                failure("bang", "timeout", "environment"),
                failure("other", "assert", "regression"),
            ],
            areas: [
                { area: "z", total: 1, passed: 1, failed: 0 },
                { area: "b", total: 3, passed: 1, failed: 2 },
                { area: "a", total: 2, passed: 1, failed: 1 },
            ],
        });
        const analysis = analyzeRun(report);
        expect(analysis.tests.map((row) => `${row.title}:${row.status}`)).toEqual([
            "boom:failed",
            "bang:failed",
            "shaky:flaky",
            "ok:passed",
            "odd:skipped",
        ]);
        expect(analysis.tests[0].failure?.cause).toBe("timeout");
        expect(analysis.counts).toEqual({ passed: 1, failed: 2, flaky: 1, skipped: 1, environment: 2, regression: 1 });
        expect(analysis.causes.map((group) => [group.cause, group.tests.length, group.reason])).toEqual([
            ["timeout", 2, "timeout!"],
            ["assert", 1, "assert!"],
        ]);
        expect(analysis.areas.map((area) => area.area)).toEqual(["b", "a", "z"]);
    });

    it("analyzes legacy reports from failures and flaky lists", () => {
        const legacy = makeReport({
            failures: [{ title: "old", file: "spec.ts", line: 1, reason: "r", retries: 0, category: "unknown", cause: "c" }],
            flaky: ["shaky"],
        });
        const analysis = analyzeRun(legacy);
        expect(analysis.tests.map((row) => row.status)).toEqual(["failed", "flaky"]);
        expect(analysis.counts).toMatchObject({ failed: 1, flaky: 1, environment: 0, regression: 0 });
    });

    it("keeps only the top 10 by count", () => {
        const tests = Array.from({ length: 15 }, (_, i) => ({
            title: `t${String(i).padStart(2, "0")}`,
            area: "x",
            file: "f",
            line: i,
            status: "failed" as const,
            durationMs: 1,
            retries: 0,
        }));
        const runs = Array.from({ length: 3 }, (_, run) => ({
            id: String(run),
            report: makeReport({ tests: tests.slice(0, 5 + run * 5) }),
        }));
        const { mostFailing } = buildTrends(runs);
        expect(mostFailing).toHaveLength(10);
        expect(mostFailing.slice(0, 5).every((entry) => entry.failures === 3)).toBe(true);
        expect(mostFailing[0].title).toBe("t00");
    });
});

describe("ReportsService", () => {
    const options = { fetchConcurrency: 4, maxScan: 50 };

    it("pages newest first with a stable cursor, reading only the bodies it returns", async () => {
        const repository = new MemoryRepository(makeRuns(25));
        const service = new ReportsService(repository, options);

        const first = await service.listRuns({}, { limit: 10 });
        expect(first.runs.map((run) => run.meta.buildNumber)).toEqual(["25", "24", "23", "22", "21", "20", "19", "18", "17", "16"]);
        expect(repository.reads).toHaveLength(10);
        expect(first.runs[0].passRate).toBe(100);

        // A new upload between pages must not shift the next page.
        repository.setRuns(makeRuns(26));
        const second = await service.listRuns({}, { limit: 10, cursor: first.nextCursor! });
        expect(second.runs.map((run) => run.meta.buildNumber)).toEqual(["15", "14", "13", "12", "11", "10", "9", "8", "7", "6"]);

        const last = await service.listRuns({}, { limit: 10, cursor: second.nextCursor! });
        expect(last.runs).toHaveLength(5);
        expect(last.nextCursor).toBeNull();
    });

    it("filters by branch from the listing and by mode/status from bodies, within maxScan", async () => {
        const runs = [
            ...makeRuns(6, "dev", (build) =>
                makeReport({
                    meta: {
                        branch: "dev",
                        buildNumber: String(build),
                        mode: build % 2 ? "real" : "mock",
                        status: build === 6 ? "failed" : "passed",
                        finishedAt: new Date(build * 1000).toISOString(),
                    },
                }),
            ),
            ...makeRuns(3, "release/v2").map((run) => ({ ...run, storedAt: run.storedAt + 1 })),
        ];
        const repository = new MemoryRepository(runs);
        const service = new ReportsService(repository, { fetchConcurrency: 2, maxScan: 4 });

        const release = await service.listRuns({ branch: "release/v2" }, { limit: 10 });
        expect(release.runs).toHaveLength(3);

        repository.reads = [];
        const real = await service.listRuns({ branch: "dev", mode: "real" }, { limit: 10 });
        expect(real.runs.map((run) => run.meta.buildNumber)).toEqual(["5", "3"]); // scanned 6,5,4,3 then hit maxScan
        expect(repository.reads).toHaveLength(4);
        expect(real.nextCursor).not.toBeNull();

        const failed = await service.listRuns({ status: "failed" }, { limit: 1 });
        expect(failed.runs.map((run) => run.meta.buildNumber)).toEqual(["6"]);
    });

    it("counts unreadable runs as skipped", async () => {
        const runs = makeRuns(3);
        runs[1].report = undefined;
        const page = await new ReportsService(new MemoryRepository(runs), options).listRuns({}, { limit: 10 });
        expect(page.runs).toHaveLength(2);
        expect(page.skipped).toBe(1);
    });

    it("returns run detail, 400 for a malformed id and 404 for an unknown one", async () => {
        const service = new ReportsService(new MemoryRepository(makeRuns(2)), options);
        const id = encodeRunId({ branch: "dev", build: "2" });
        expect(await service.getRun(id)).toMatchObject({ id, passRate: 100, meta: { buildNumber: "2" } });
        await expect(service.getRun("../../etc")).rejects.toMatchObject({ status: 400 });
        await expect(service.getRun(encodeRunId({ branch: "dev", build: "99" }))).rejects.toMatchObject({ status: 404 });
        await expect(service.listRuns({}, { limit: 1, cursor: "garbage" })).rejects.toMatchObject({ status: 400 });
    });

    it("builds trends over the latest runs and lists branches by recency", async () => {
        const runs = [...makeRuns(5, "dev"), ...makeRuns(2, "feature/x").map((run) => ({ ...run, storedAt: run.storedAt + 10 }))];
        const service = new ReportsService(new MemoryRepository(runs), options);

        const trends = await service.getTrends({ branch: "dev" }, 3);
        expect(trends.points.map((point) => point.buildNumber)).toEqual(["3", "4", "5"]);
        expect(trends.skipped).toBe(0);

        expect(await service.listBranches()).toEqual([
            { branch: "dev", runs: 5, latestStoredAt: new Date(5 * 60_000).toISOString() },
            { branch: "feature/x", runs: 2, latestStoredAt: new Date(2 * 60_000 + 10).toISOString() },
        ]);
        expect(decodeRunId(trends.points[0].id)).toEqual({ branch: "dev", build: "3" });
    });
});

describe("ReportsService.status", () => {
    const options = { fetchConcurrency: 4, maxScan: 50 };

    it("is reachable when storage answers", async () => {
        const repository = new MemoryRepository(makeRuns(1));
        expect(await new ReportsService(repository, options).status()).toEqual({ source: "memory", reachable: true });
        expect(repository.pings).toBe(1);
    });

    it("reports why storage is unreachable using only the short reason, and never throws", async () => {
        const repository = new MemoryRepository(makeRuns(1));
        const service = new ReportsService(repository, options);

        repository.failPing = upstreamUnavailable("Report storage is unavailable", 5, "AccessDenied");
        expect(await service.status()).toEqual({ source: "memory", reachable: false, reason: "AccessDenied" });

        repository.failPing = new HttpError(503, "UPSTREAM_UNAVAILABLE", "no reason given");
        expect(await service.status()).toEqual({ source: "memory", reachable: false, reason: "Unavailable" });

        repository.failPing = new Error("something with secret details");
        expect(await service.status()).toEqual({ source: "memory", reachable: false, reason: "Unavailable" });
    });
});
