/**
 * Response shapes of the operator API, /developer-portal/api/operator/reports (see developer-portal-ms
 * modules/operator-ms/reports/types.ts). Mirrored by hand; the API only ever adds fields.
 */
export type RunMode = "mock" | "real";
export type TestStatus = "passed" | "failed" | "skipped" | "flaky";
type FailureCategory = "environment" | "regression" | "unknown";

interface ReportMeta {
    finishedAt: string;
    status: string;
    environment: string;
    hostPage: string;
    cluster: string;
    tla: string;
    durationMs: number;
    mode: RunMode;
    branch: string | null;
    commit: string | null;
    buildNumber: string | null;
    buildLink: string | null;
}

interface ReportTotals {
    total: number;
    passed: number;
    failed: number;
    skipped: number;
    flaky: number;
}

export interface RunSummary {
    id: string;
    meta: ReportMeta;
    totals: ReportTotals;
    passRate: number;
}

export interface RunPage {
    runs: RunSummary[];
    /** The offset to pass as `?offset=` to get the next page; null when there are no more runs. */
    nextOffset: number | null;
    skipped: number;
}

interface AttemptEntry {
    attempt: number;
    status: string;
    durationMs: number;
    error?: string;
}

interface FailureEntry {
    title: string;
    file: string;
    line: number;
    reason: string;
    retries: number;
    category: FailureCategory;
    cause: string;
    errorLocation?: { file: string; line: number; column: number };
    snippet?: string;
    stack?: string;
    expected?: string;
    received?: string;
    failedStep?: string;
    attempts?: AttemptEntry[];
}

interface AreaEntry {
    area: string;
    total: number;
    passed: number;
    failed: number;
}

export interface TestRow {
    key: string;
    title: string;
    area: string;
    file: string;
    line: number;
    status: TestStatus;
    durationMs?: number;
    retries: number;
    failure?: FailureEntry;
}

export interface CauseGroup {
    cause: string;
    category: FailureCategory;
    reason: string;
    tests: Array<Pick<FailureEntry, "title" | "file" | "line" | "retries">>;
}

export type RunCounts = Record<TestStatus, number> & { environment: number; regression: number };

export interface RunDetail {
    id: string;
    meta: ReportMeta;
    totals: ReportTotals;
    passRate: number;
    analysis: {
        tests: TestRow[];
        counts: RunCounts;
        causes: CauseGroup[];
        areas: AreaEntry[];
    };
}

interface TrendPoint {
    id: string;
    finishedAt: string;
    branch: string | null;
    buildNumber: string | null;
    passRate: number;
    failed: number;
    flaky: number;
    durationMs: number;
}

export interface TestHistoryEntry {
    title: string;
    area: string;
    failures: number;
    flakes: number;
    runs: number;
}

export interface Trends {
    points: TrendPoint[];
    stats: { runs: number; avgPassRate: number; avgDurationMs: number; latest: TrendPoint | null };
    mostFailing: TestHistoryEntry[];
    mostFlaky: TestHistoryEntry[];
    skipped: number;
}

/** Answer of GET /reports/status. `reason` is a short error name such as AccessDenied, never a message. */
export interface StorageStatus {
    source: string;
    reachable: boolean;
    reason?: string;
    bucket?: string;
    prefix?: string;
}

export interface BranchSummary {
    branch: string;
    runs: number;
    latestStoredAt: string;
}

/** Filters shared by the runs and trends pages; kept in the URL so views are shareable. */
export interface RunFilter {
    branch?: string;
    mode?: RunMode;
}
