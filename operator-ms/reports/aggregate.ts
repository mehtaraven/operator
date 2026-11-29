import { topK } from "../shared/top-k";
import {
    CauseGroup,
    FailureEntry,
    ReportTotals,
    RunAnalysis,
    RunCounts,
    RunReport,
    TestHistoryEntry,
    TestRow,
    TestStatus,
    TrendPoint,
    TrendStats,
} from "./types";

/** How many tests the "most failing" / "most flaky" tables show. */
export const TOP_TESTS = 10;

/** Percentage of tests that ran (skipped excluded) and passed, one decimal. An empty run counts as 100. */
export function passRate(totals: Pick<ReportTotals, "total" | "skipped" | "passed">): number {
    const ran = totals.total - totals.skipped;
    return ran > 0 ? Math.round((totals.passed / ran) * 1000) / 10 : 100;
}

export interface IdentifiedReport {
    id: string;
    report: RunReport;
}

export interface TrendsAggregate {
    points: TrendPoint[];
    stats: TrendStats;
    mostFailing: TestHistoryEntry[];
    mostFlaky: TestHistoryEntry[];
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

function trendStats(points: readonly TrendPoint[]): TrendStats {
    if (points.length === 0) return { runs: 0, avgPassRate: 100, avgDurationMs: 0, latest: null };
    let passRateSum = 0;
    let durationSum = 0;
    for (const point of points) {
        passRateSum += point.passRate;
        durationSum += point.durationMs;
    }
    return {
        runs: points.length,
        avgPassRate: round1(passRateSum / points.length),
        avgDurationMs: Math.round(durationSum / points.length),
        latest: points[points.length - 1],
    };
}

/**
 * Trend points (oldest -> newest) and the most failing / flaky tests across the given runs.
 * One pass to count per test (Map, keyed by area + title), then top-K selection: O(n + t log K) for n test results
 * over t distinct tests, instead of sorting every test.
 */
export function buildTrends(runs: readonly IdentifiedReport[]): TrendsAggregate {
    const points: TrendPoint[] = runs
        .map(({ id, report: { meta, totals } }) => ({
            id,
            finishedAt: meta.finishedAt,
            branch: meta.branch,
            buildNumber: meta.buildNumber,
            passRate: passRate(totals),
            failed: totals.failed,
            flaky: totals.flaky,
            durationMs: meta.durationMs,
        }))
        .sort((a, b) => Date.parse(a.finishedAt) - Date.parse(b.finishedAt));

    const history = new Map<string, TestHistoryEntry>();
    const entryFor = (area: string, title: string): TestHistoryEntry => {
        const key = `${area}\u0000${title}`;
        let entry = history.get(key);
        if (!entry) {
            entry = { title, area, failures: 0, flakes: 0, runs: 0 };
            history.set(key, entry);
        }
        return entry;
    };

    for (const { report } of runs) {
        if (report.tests) {
            for (const test of report.tests) {
                const entry = entryFor(test.area, test.title);
                entry.runs += 1;
                if (test.status === "failed") entry.failures += 1;
                else if (test.status === "flaky") entry.flakes += 1;
            }
            continue;
        }
        // Reports from reporters older than `tests[]`: only failures and flaky titles are known.
        for (const failure of report.failures) {
            const entry = entryFor(failure.file, failure.title);
            entry.runs += 1;
            entry.failures += 1;
        }
        for (const title of report.flaky) {
            const entry = entryFor("", title);
            entry.runs += 1;
            entry.flakes += 1;
        }
    }

    const rankBy =
        (field: "failures" | "flakes") =>
        (a: TestHistoryEntry, b: TestHistoryEntry): number =>
            a[field] - b[field] || b.title.localeCompare(a.title);
    const withAny = (field: "failures" | "flakes"): TestHistoryEntry[] => [...history.values()].filter((entry) => entry[field] > 0);

    return {
        points,
        stats: trendStats(points),
        mostFailing: topK(withAny("failures"), TOP_TESTS, rankBy("failures")),
        mostFlaky: topK(withAny("flakes"), TOP_TESTS, rankBy("flakes")),
    };
}

const rowKey = (file: string, title: string): string => `${file}::${title}`;

/** Problems first; `sort` is stable, so ties keep the reporter's order. */
const STATUS_ORDER: Record<TestStatus, number> = { failed: 0, flaky: 1, passed: 2, skipped: 3 };

/** Merges tests[] with failures[]; reports without tests[] only know their failures and flaky titles. */
function testRows({ tests, failures, flaky }: RunReport): TestRow[] {
    const failureByKey = new Map(failures.map((failure) => [rowKey(failure.file, failure.title), failure]));
    if (tests) {
        return tests.map((test) => {
            const key = rowKey(test.file, test.title);
            const failure = failureByKey.get(key);
            // Statuses from a future reporter we don't know yet degrade to failed/skipped instead of breaking counts.
            const status: TestStatus = Object.hasOwn(STATUS_ORDER, test.status) ? test.status : failure ? "failed" : "skipped";
            return { ...test, key, status, failure };
        });
    }
    return [
        ...failures.map(
            (failure): TestRow => ({
                key: rowKey(failure.file, failure.title),
                title: failure.title,
                area: failure.file,
                file: failure.file,
                line: failure.line,
                status: "failed",
                retries: failure.retries,
                failure,
            }),
        ),
        ...flaky.map((title): TestRow => ({ key: rowKey("", title), title, area: "", file: "", line: 0, status: "flaky", retries: 1 })),
    ];
}

function causeGroups(failures: readonly FailureEntry[]): CauseGroup[] {
    const groups = new Map<string, CauseGroup>();
    for (const failure of failures) {
        let group = groups.get(failure.cause);
        if (!group) {
            group = { cause: failure.cause, category: failure.category, reason: failure.reason, tests: [] };
            groups.set(failure.cause, group);
        }
        group.tests.push({ title: failure.title, file: failure.file, line: failure.line, retries: failure.retries });
    }
    return [...groups.values()].sort((a, b) => b.tests.length - a.tests.length || a.cause.localeCompare(b.cause));
}

/** Everything the run page renders, in one O(n log n) pass over the report. */
export function analyzeRun(report: RunReport): RunAnalysis {
    const tests = testRows(report).sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
    const counts: RunCounts = { passed: 0, failed: 0, flaky: 0, skipped: 0, environment: 0, regression: 0 };
    for (const test of tests) counts[test.status] += 1;
    for (const failure of report.failures) {
        if (failure.category === "environment" || failure.category === "regression") counts[failure.category] += 1;
    }
    return {
        tests,
        counts,
        causes: causeGroups(report.failures),
        areas: [...report.areas].sort((a, b) => b.failed - a.failed || a.area.localeCompare(b.area)),
    };
}
