/**
 * Business logic for e2e reports.
 * HTTP routes call these methods — no Express or HTTP logic lives here.
 *
 * Storage cost model:
 *   listRuns() on the repository is cheap (just a listing of keys + timestamps).
 *   Report bodies (the actual JSON files in S3) are only read when needed.
 */

import { HttpError, badRequest, notFound } from "../shared/errors";
import { IdentifiedReport, analyzeRun, buildTrends, passRate } from "./aggregate";
import { ReportRepository } from "./repository";
import { decodeRunId } from "./run-id";
import { BranchSummary, RunDetail, RunMode, RunPage, RunRef, RunReport, RunSummary, StorageStatus, Trends } from "./types";

export interface RunFilter {
    branch?: string;
    mode?: RunMode;
    /** Status as written by Playwright: "passed", "failed", "timedout", "interrupted". */
    status?: string;
}

export class ReportsService {
    constructor(private readonly repository: ReportRepository) {}

    /**
     * Returns one page of runs, newest first.
     * offset: how many runs to skip (0 = first page, 30 = second page, etc.)
     * limit:  how many runs to return
     */
    async listRuns(filter: RunFilter, { limit, offset = 0 }: { limit: number; offset?: number }): Promise<RunPage> {
        // Get the full listing — cheap, no S3 body reads
        let runs = await this.repository.listRuns();

        // Filter by branch from the listing (no body reads needed — branch is in the listing)
        if (filter.branch) runs = runs.filter((r) => r.branch === filter.branch);

        const needsBodyFilter = filter.mode !== undefined || filter.status !== undefined;

        // Decide which runs to fetch bodies for:
        // - mode/status filter active: fetch all, filter, then paginate
        // - no body filter: fetch only the current page
        const runsToFetch = needsBodyFilter ? (runs as RunRef[]) : (runs as RunRef[]).slice(offset, offset + limit);
        const bodies = await Promise.all(runsToFetch.map((r) => this.repository.getReport(r)));

        // Apply mode/status filter and collect skipped (unreadable) count
        const matched: Array<{ run: RunRef; report: RunReport }> = [];
        let skipped = 0;
        bodies.forEach((report, i) => {
            if (!report) { skipped++; return; }
            if (filter.mode && report.meta.mode !== filter.mode) return;
            if (filter.status && report.meta.status !== filter.status) return;
            matched.push({ run: runsToFetch[i], report });
        });

        const page = needsBodyFilter ? matched.slice(offset, offset + limit) : matched;
        const total = needsBodyFilter ? matched.length : runs.length;
        const nextOffset = offset + limit < total ? offset + limit : null;

        return {
            runs: page.map(({ run, report }) => toSummary(run.id, report)),
            nextOffset,
            skipped,
        };
    }

    /** Returns the full detail for a single run, including per-test analysis. */
    async getRun(id: string): Promise<RunDetail> {
        const key = decodeRunId(id);
        if (!key) throw badRequest("Run id is not valid");
        const report = await this.repository.getReport(key);
        if (!report) throw notFound("Run not found");
        return { ...report, id, passRate: passRate(report.totals), analysis: analyzeRun(report) };
    }

    /** Returns trend chart data and top failing/flaky tests over the latest `limit` runs. */
    async getTrends(filter: RunFilter, limit: number): Promise<Trends> {
        let runs = await this.repository.listRuns();
        if (filter.branch) runs = runs.filter((r) => r.branch === filter.branch);

        const page = (runs as RunRef[]).slice(0, limit);
        const bodies = await Promise.all(page.map((r) => this.repository.getReport(r)));

        const identified: IdentifiedReport[] = [];
        let skipped = 0;
        bodies.forEach((report, i) => {
            if (!report) { skipped++; return; }
            if (filter.mode && report.meta.mode !== filter.mode) return;
            if (filter.status && report.meta.status !== filter.status) return;
            identified.push({ id: page[i].id, report });
        });

        return { ...buildTrends(identified), skipped };
    }

    /** Returns all branches with stored runs, most recently active first. No body reads. */
    async listBranches(): Promise<BranchSummary[]> {
        const branches = new Map<string, BranchSummary>();
        for (const run of await this.repository.listRuns()) {
            const existing = branches.get(run.branch);
            // Listing is newest first, so the first time we see a branch it's the latest run
            if (existing) {
                existing.runs += 1;
            } else {
                branches.set(run.branch, { branch: run.branch, runs: 1, latestStoredAt: new Date(run.storedAt).toISOString() });
            }
        }
        return [...branches.values()];
    }

    /**
     * Checks whether S3 is reachable right now. Never throws.
     * The dashboard uses this to show a helpful banner when storage is misconfigured.
     */
    async status(): Promise<StorageStatus> {
        const source = this.repository.name;
        try {
            await this.repository.ping();
            return { source, reachable: true };
        } catch (error) {
            const reason = (error instanceof HttpError && error.reason) || "Unavailable";
            return { source, reachable: false, reason };
        }
    }
}

function toSummary(id: string, report: RunReport): RunSummary {
    return { id, meta: report.meta, totals: report.totals, passRate: passRate(report.totals) };
}
