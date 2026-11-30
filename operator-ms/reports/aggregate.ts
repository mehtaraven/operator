/**
 * Functions that compute derived data from raw report JSON.
 * All the number-crunching lives here so the service layer stays simple.
 *
 * Three exported functions:
 *   passRate    — calculates % passed for a run's totals
 *   buildTrends — builds chart data + top failing/flaky tests across many runs
 *   analyzeRun  — processes one run into the detail page's data structure
 */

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

export interface IdentifiedReport {
    id: string;
    report: RunReport;
}

// ─── passRate ────────────────────────────────────────────────────────────────

/**
 * Percentage of tests that ran (skipped excluded) and passed, to one decimal place.
 * Returns 100 when no tests ran (empty run counts as passing).
 */
export function passRate(totals: Pick<ReportTotals, "total" | "skipped" | "passed">): number {
    const ran = totals.total - totals.skipped;
    if (ran === 0) return 100;
    return Math.round((totals.passed / ran) * 1000) / 10;
}

// ─── buildTrends ─────────────────────────────────────────────────────────────

/**
 * Builds trend chart data and finds the most failing/flaky tests across a set of runs.
 * Returns:
 *   points      — one entry per run, sorted oldest→newest (so the chart draws left to right)
 *   stats       — averages + latest run summary
 *   mostFailing — top 10 tests by failure count
 *   mostFlaky   — top 10 tests by flaky count
 */
export function buildTrends(runs: readonly IdentifiedReport[]) {
    // Step 1: build one chart point per run, sorted oldest first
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

    // Step 2: count failures and flakes per test across all runs.
    // We use a Map keyed by "area + title" so tests with the same name in
    // different areas are counted separately.
    const testHistory = new Map<string, TestHistoryEntry>();

    for (const { report } of runs) {
        if (report.tests) {
            // Modern reports: full tests[] array with per-test status
            for (const test of report.tests) {
                const key = `${test.area}\u0000${test.title}`;
                const entry = testHistory.get(key) ?? { title: test.title, area: test.area, failures: 0, flakes: 0, runs: 0 };
                entry.runs += 1;
                if (test.status === "failed") entry.failures += 1;
                else if (test.status === "flaky") entry.flakes += 1;
                testHistory.set(key, entry);
            }
        } else {
            // Older reports: only failures[] and flaky[] lists, no full test list
            for (const failure of report.failures) {
                const key = `${failure.file}\u0000${failure.title}`;
                const entry = testHistory.get(key) ?? { title: failure.title, area: failure.file, failures: 0, flakes: 0, runs: 0 };
                entry.runs += 1;
                entry.failures += 1;
                testHistory.set(key, entry);
            }
            for (const title of report.flaky) {
                const key = `\u0000${title}`;
                const entry = testHistory.get(key) ?? { title, area: "", failures: 0, flakes: 0, runs: 0 };
                entry.runs += 1;
                entry.flakes += 1;
                testHistory.set(key, entry);
            }
        }
    }

    // Step 3: pick the top 10 from the history map
    const allEntries = [...testHistory.values()];

    const mostFailing = allEntries
        .filter((e) => e.failures > 0)
        .sort((a, b) => b.failures - a.failures || a.title.localeCompare(b.title))
        .slice(0, 10);

    const mostFlaky = allEntries
        .filter((e) => e.flakes > 0)
        .sort((a, b) => b.flakes - a.flakes || a.title.localeCompare(b.title))
        .slice(0, 10);

    return { points, stats: trendStats(points), mostFailing, mostFlaky };
}

// Computes summary statistics from chart points
function trendStats(points: readonly TrendPoint[]): TrendStats {
    if (points.length === 0) return { runs: 0, avgPassRate: 100, avgDurationMs: 0, latest: null };

    let passRateSum = 0;
    let durationSum = 0;
    for (const p of points) {
        passRateSum += p.passRate;
        durationSum += p.durationMs;
    }

    const round1 = (n: number) => Math.round(n * 10) / 10;
    return {
        runs: points.length,
        avgPassRate: round1(passRateSum / points.length),
        avgDurationMs: Math.round(durationSum / points.length),
        latest: points[points.length - 1], // array is oldest→newest so last = most recent
    };
}

// ─── analyzeRun ──────────────────────────────────────────────────────────────

/**
 * Processes a single run's report into the structured data the run detail page needs:
 *   tests   — merged, sorted list (failed first, then flaky, passed, skipped)
 *   counts  — how many tests in each status/category
 *   causes  — failures grouped by root cause, largest group first
 *   areas   — area breakdown sorted by failure count
 */
export function analyzeRun(report: RunReport): RunAnalysis {
    const tests = buildTestRows(report).sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);

    const counts: RunCounts = { passed: 0, failed: 0, flaky: 0, skipped: 0, environment: 0, regression: 0 };
    for (const test of tests) counts[test.status] += 1;
    for (const failure of report.failures) {
        if (failure.category === "environment" || failure.category === "regression") {
            counts[failure.category] += 1;
        }
    }

    return {
        tests,
        counts,
        causes: buildCauseGroups(report.failures),
        areas: [...report.areas].sort((a, b) => b.failed - a.failed || a.area.localeCompare(b.area)),
    };
}

// Tests are shown in this order: failed first, then flaky, then passed, then skipped
const STATUS_ORDER: Record<TestStatus, number> = { failed: 0, flaky: 1, passed: 2, skipped: 3 };

/**
 * Merges the tests[] array with failures[] to produce a unified TestRow list.
 * Falls back to failures[] + flaky[] for older reports that don't have tests[].
 */
function buildTestRows({ tests, failures, flaky }: RunReport): TestRow[] {
    // Build a lookup so we can attach failure details to each test row
    const failureByKey = new Map(failures.map((f) => [`${f.file}::${f.title}`, f]));

    if (tests) {
        return tests.map((test) => {
            const key = `${test.file}::${test.title}`;
            const failure = failureByKey.get(key);
            // If a future reporter adds an unknown status, degrade gracefully instead of breaking
            const status: TestStatus = Object.hasOwn(STATUS_ORDER, test.status)
                ? test.status
                : failure ? "failed" : "skipped";
            return { ...test, key, status, failure };
        });
    }

    // Older report format — only failures and flaky titles known
    return [
        ...failures.map((f): TestRow => ({
            key: `${f.file}::${f.title}`,
            title: f.title,
            area: f.file,
            file: f.file,
            line: f.line,
            status: "failed",
            retries: f.retries,
            failure: f,
        })),
        ...flaky.map((title): TestRow => ({
            key: `::${title}`,
            title,
            area: "",
            file: "",
            line: 0,
            status: "flaky",
            retries: 1,
        })),
    ];
}

/** Groups failures by their root cause string, largest group first. */
function buildCauseGroups(failures: readonly FailureEntry[]): CauseGroup[] {
    const groups = new Map<string, CauseGroup>();
    for (const f of failures) {
        const group = groups.get(f.cause) ?? { cause: f.cause, category: f.category, reason: f.reason, tests: [] };
        group.tests.push({ title: f.title, file: f.file, line: f.line, retries: f.retries });
        groups.set(f.cause, group);
    }
    return [...groups.values()].sort((a, b) => b.tests.length - a.tests.length || a.cause.localeCompare(b.cause));
}
