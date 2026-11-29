import { GetObjectCommand, ListObjectsV2Command, NoSuchKey, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import * as path from "node:path";
import { silentLogger } from "../shared/logger";
import { CachedReportRepository } from "../reports/cached-repository";
import { LOCAL_BRANCH, LocalReportRepository } from "../reports/local-repository";
import { compareNewestFirst, parseReport } from "../reports/repository";
import { S3ReportRepository } from "../reports/s3-repository";
import { MemoryRepository, makeReport, makeRuns } from "./helpers";

const SAMPLES = path.resolve(__dirname, "..", "dev", "samples");

describe("parseReport", () => {
    it("accepts a report and defaults missing lists", () => {
        const { areas, failures, flaky, ...rest } = makeReport();
        const parsed = parseReport(JSON.stringify(rest));
        expect(parsed).toMatchObject({ areas: [], failures: [], flaky: [] });
    });

    it.each([
        "not json",
        "null",
        "[]",
        JSON.stringify({ meta: {}, totals: {} }),
        JSON.stringify({ ...makeReport(), meta: { ...makeReport().meta, finishedAt: "yesterday" } }),
        JSON.stringify({ ...makeReport(), totals: { total: 1, passed: -1, failed: 0, skipped: 0, flaky: 0 } }),
    ])("rejects unusable input %#", (text) => {
        expect(parseReport(text)).toBeUndefined();
    });
});

describe("compareNewestFirst", () => {
    it("orders by time desc, then id asc", () => {
        const items = [
            { storedAt: 1, id: "b" },
            { storedAt: 2, id: "z" },
            { storedAt: 1, id: "a" },
        ];
        expect(items.sort(compareNewestFirst).map((item) => item.id)).toEqual(["z", "a", "b"]);
    });
});

describe("S3ReportRepository", () => {
    const options = { bucket: "bucket", prefix: "e2e/", maxReportBytes: 1024 * 1024 };
    const body = (text: string) => ({ transformToString: async () => text, destroy: jest.fn() });
    const repositoryWith = (send: jest.Mock) => new S3ReportRepository({ send } as unknown as S3Client, options, silentLogger);

    it("pages through the listing, parses keys and ignores foreign objects", async () => {
        const send = jest
            .fn()
            .mockResolvedValueOnce({
                IsTruncated: true,
                NextContinuationToken: "t1",
                Contents: [
                    { Key: "e2e/dev/1/report.json", LastModified: new Date(1000) },
                    { Key: "e2e/dev/1/other.json", LastModified: new Date(1000) },
                    { Key: "e2e/no-build/report.json", LastModified: new Date(1000) },
                ],
            })
            .mockResolvedValueOnce({
                IsTruncated: false,
                Contents: [
                    { Key: "e2e/feature/PSDK-917-x/2/report.json", LastModified: new Date(3000) },
                    { Key: "e2e/bad branch/3/report.json", LastModified: new Date(2000) },
                ],
            });
        const runs = await repositoryWith(send).listRuns();
        expect(runs.map(({ branch, build, storedAt }) => ({ branch, build, storedAt }))).toEqual([
            { branch: "feature/PSDK-917-x", build: "2", storedAt: 3000 },
            { branch: "dev", build: "1", storedAt: 1000 },
        ]);
        expect(send).toHaveBeenCalledTimes(2);
        const secondCall = send.mock.calls[1][0] as ListObjectsV2Command;
        expect(secondCall.input).toMatchObject({ Bucket: "bucket", Prefix: "e2e/", ContinuationToken: "t1" });
    });

    it("reads a report from the key rebuilt from the run key", async () => {
        const send = jest.fn().mockResolvedValue({ ContentLength: 10, Body: body(JSON.stringify(makeReport())) });
        expect(await repositoryWith(send).getReport({ branch: "release/v2", build: "9" })).toBeDefined();
        expect((send.mock.calls[0][0] as GetObjectCommand).input).toEqual({ Bucket: "bucket", Key: "e2e/release/v2/9/report.json" });
    });

    it("never calls S3 for an invalid key", async () => {
        const send = jest.fn();
        expect(await repositoryWith(send).getReport({ branch: "../secrets", build: "1" })).toBeUndefined();
        expect(send).not.toHaveBeenCalled();
    });

    it("returns undefined for missing, oversized and corrupt reports", async () => {
        const missing = new NoSuchKey({ message: "missing", $metadata: { httpStatusCode: 404 } });
        const tooBig = body("{}");
        const send = jest
            .fn()
            .mockRejectedValueOnce(missing)
            .mockResolvedValueOnce({ ContentLength: 2 * 1024 * 1024, Body: tooBig })
            .mockResolvedValueOnce({ ContentLength: 5, Body: body("nope") });
        const repository = repositoryWith(send);
        expect(await repository.getReport({ branch: "dev", build: "1" })).toBeUndefined();
        expect(await repository.getReport({ branch: "dev", build: "2" })).toBeUndefined();
        expect(tooBig.destroy).toHaveBeenCalled();
        expect(await repository.getReport({ branch: "dev", build: "3" })).toBeUndefined();
    });

    it("maps storage failures to 503", async () => {
        const denied = new S3ServiceException({ name: "AccessDenied", $fault: "client", $metadata: { httpStatusCode: 403 } });
        const repository = repositoryWith(jest.fn().mockRejectedValue(denied));
        await expect(repository.listRuns()).rejects.toMatchObject({ status: 503, reason: "AccessDenied" });
        await expect(repository.getReport({ branch: "dev", build: "1" })).rejects.toMatchObject({ status: 503, reason: "AccessDenied" });
    });

    it("keeps only a plain identifier as the failure reason (no message text can leak)", async () => {
        const odd = Object.assign(new Error("arn:aws:iam::123456789012:role/secret denied"), { name: "Access Denied: arn:aws:iam::1" });
        await expect(repositoryWith(jest.fn().mockRejectedValue(odd)).listRuns()).rejects.toMatchObject({ reason: "Error" });
        await expect(repositoryWith(jest.fn().mockRejectedValue("not an error object")).listRuns()).rejects.toMatchObject({
            reason: "Error",
        });
    });

    it("ping asks for one key to prove credentials, bucket and prefix, and reports why it fails", async () => {
        const ok = jest.fn().mockResolvedValue({});
        await expect(repositoryWith(ok).ping()).resolves.toBeUndefined();
        expect((ok.mock.calls[0][0] as ListObjectsV2Command).input).toEqual({ Bucket: "bucket", Prefix: "e2e/", MaxKeys: 1 });

        const denied = new S3ServiceException({ name: "AccessDenied", $fault: "client", $metadata: { httpStatusCode: 403 } });
        await expect(repositoryWith(jest.fn().mockRejectedValue(denied)).ping()).rejects.toMatchObject({
            status: 503,
            reason: "AccessDenied",
        });
    });
});

describe("LocalReportRepository", () => {
    it("lists the sample runs newest first and skips missing paths", async () => {
        const repository = new LocalReportRepository([SAMPLES, path.join(SAMPLES, "missing.json")], silentLogger);
        const runs = await repository.listRuns();
        expect(runs.map((run) => run.build)).toEqual(["103", "102", "101"]);
        expect(await repository.getReport(runs[0])).toMatchObject({ meta: { buildNumber: "103" } });
        expect(await repository.getReport({ branch: "dev", build: "999" })).toBeUndefined();
    });

    it("keys reports without Drone metadata as local runs and ignores unreadable/duplicate files", async () => {
        const fs = await import("node:fs/promises");
        const os = await import("node:os");
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "operator-"));
        try {
            const report = makeReport({ meta: { branch: null, buildNumber: null, finishedAt: "2026-01-02T03:04:05.000Z" } });
            await fs.writeFile(path.join(dir, "a.json"), JSON.stringify(report));
            await fs.writeFile(path.join(dir, "b.json"), JSON.stringify(report));
            await fs.writeFile(path.join(dir, "c.json"), "corrupt");
            const runs = await new LocalReportRepository([dir], silentLogger).listRuns();
            expect(runs).toHaveLength(1);
            expect(runs[0]).toMatchObject({ branch: LOCAL_BRANCH, build: String(Date.parse("2026-01-02T03:04:05.000Z")) });
        } finally {
            await fs.rm(dir, { recursive: true, force: true });
        }
    });
});

describe("LocalReportRepository.ping", () => {
    it("is always reachable, even when no report exists yet", async () => {
        await expect(new LocalReportRepository([path.join(SAMPLES, "missing")], silentLogger).ping()).resolves.toBeUndefined();
    });
});

describe("CachedReportRepository", () => {
    const setup = (ttl = 1000) => {
        let now = 0;
        const inner = new MemoryRepository(makeRuns(3));
        const cached = new CachedReportRepository(inner, { listingTtlMs: ttl, maxReports: 2, now: () => now }, silentLogger);
        return { inner, cached, advance: (ms: number) => (now += ms) };
    };

    it("reuses the listing within the TTL and collapses concurrent refreshes", async () => {
        const { inner, cached, advance } = setup();
        await Promise.all([cached.listRuns(), cached.listRuns(), cached.listRuns()]);
        expect(inner.listCalls).toBe(1);
        advance(999);
        await cached.listRuns();
        expect(inner.listCalls).toBe(1);
        advance(1);
        await cached.listRuns();
        expect(inner.listCalls).toBe(2);
    });

    it("serves the stale listing when a refresh fails, and fails when there is none", async () => {
        const { inner, cached, advance } = setup();
        const first = await cached.listRuns();
        inner.failListing = true;
        advance(5000);
        expect(await cached.listRuns()).toBe(first);

        const empty = setup();
        empty.inner.failListing = true;
        await expect(empty.cached.listRuns()).rejects.toThrow("listing down");
    });

    it("caches found reports (LRU), not misses", async () => {
        const { inner, cached } = setup();
        await cached.getReport({ branch: "dev", build: "1" });
        await cached.getReport({ branch: "dev", build: "1" });
        expect(inner.reads).toEqual(["dev/1"]);
        await cached.getReport({ branch: "dev", build: "404" });
        await cached.getReport({ branch: "dev", build: "404" });
        expect(inner.reads.filter((read) => read === "dev/404")).toHaveLength(2);
        expect(cached.name).toBe("memory");
    });

    it("ping always asks storage (never served from cache) and passes failures through", async () => {
        const { inner, cached } = setup();
        await cached.listRuns();
        await cached.ping();
        await cached.ping();
        expect(inner.pings).toBe(2);
        inner.failPing = new Error("down");
        await expect(cached.ping()).rejects.toThrow("down");
    });
});
