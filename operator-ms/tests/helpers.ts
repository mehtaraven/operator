import { ReportRepository, compareNewestFirst } from "../reports/repository";
import { encodeRunId } from "../reports/run-id";
import { RunKey, RunRef, RunReport } from "../reports/types";

/** A valid report; override only what a test cares about. */
export function makeReport(overrides: { meta?: Partial<RunReport["meta"]> } & Partial<Omit<RunReport, "meta">> = {}): RunReport {
    const { meta, ...rest } = overrides;
    return {
        meta: {
            finishedAt: "2026-10-01T00:00:00.000Z",
            status: "passed",
            environment: "test",
            hostPage: "http://localhost:3000",
            cluster: "test",
            tla: "TEST",
            durationMs: 1000,
            mode: "mock",
            branch: "dev",
            commit: null,
            buildNumber: "1",
            buildLink: null,
            ...meta,
        },
        totals: { total: 10, passed: 10, failed: 0, skipped: 0, flaky: 0 },
        areas: [],
        failures: [],
        flaky: [],
        ...rest,
    };
}

export interface StoredRun {
    key: RunKey;
    storedAt: number;
    report?: RunReport;
}

/** In-memory repository that counts reads, for service and cache tests. */
export class MemoryRepository implements ReportRepository {
    readonly name = "memory";
    listCalls = 0;
    reads: string[] = [];
    failListing = false;
    failReads = false;
    pings = 0;
    failPing: Error | undefined;

    constructor(private runs: StoredRun[]) {}

    setRuns(runs: StoredRun[]): void {
        this.runs = runs;
    }

    async listRuns(): Promise<RunRef[]> {
        this.listCalls += 1;
        if (this.failListing) throw new Error("listing down");
        return this.runs.map(({ key, storedAt }) => ({ ...key, id: encodeRunId(key), storedAt })).sort(compareNewestFirst);
    }

    async ping(): Promise<void> {
        this.pings += 1;
        if (this.failPing) throw this.failPing;
    }

    async getReport(key: RunKey): Promise<RunReport | undefined> {
        this.reads.push(`${key.branch}/${key.build}`);
        if (this.failReads) throw new Error("read down");
        return this.runs.find((run) => run.key.branch === key.branch && run.key.build === key.build)?.report;
    }
}

/** `count` runs on `branch`, build numbers 1..count, newer builds stored later. */
export function makeRuns(count: number, branch = "dev", reportFor?: (build: number) => RunReport | undefined): StoredRun[] {
    return Array.from({ length: count }, (_, i) => {
        const build = i + 1;
        const report = reportFor
            ? reportFor(build)
            : makeReport({ meta: { branch, buildNumber: String(build), finishedAt: new Date(build * 60_000).toISOString() } });
        return { key: { branch, build: String(build) }, storedAt: build * 60_000, report };
    });
}
