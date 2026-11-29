import { HttpError, badRequest, notFound } from "../shared/errors";
import { mapWithConcurrency } from "../shared/pool";
import { IdentifiedReport, analyzeRun, buildTrends, passRate } from "./aggregate";
import { ReportRepository, compareNewestFirst } from "./repository";
import { decodeCursor, decodeRunId, encodeCursor } from "./run-id";
import { BranchSummary, RunDetail, RunMode, RunPage, RunRef, RunReport, RunSummary, StorageStatus, Trends } from "./types";

export interface RunFilter {
    branch?: string;
    mode?: RunMode;
    /** `meta.status` as written by Playwright: passed, failed, timedout, interrupted. */
    status?: string;
}

export interface ReportsServiceOptions {
    /** Parallel report reads per request. */
    fetchConcurrency: number;
    /**
     * Upper bound on runs examined per request when a filter needs report bodies (mode/status). Keeps one request's
     * storage cost bounded; the response carries a cursor so the caller can continue.
     */
    maxScan: number;
}

interface Collected {
    matches: IdentifiedReport[];
    /** Index in the listing after the last examined run. */
    nextIndex: number;
    skipped: number;
}

/**
 * The e2e reports use cases. No HTTP in here: routes call it today, and a future scheduled job (digest, cleanup)
 * can call the same methods directly.
 *
 * Cost model: the listing is cheap (cached S3 ListObjects); report bodies are the expensive part, so every method
 * reads only as many bodies as it returns (plus filtered-out ones, capped by `maxScan`), never the whole bucket.
 */
export class ReportsService {
    constructor(
        private readonly repository: ReportRepository,
        private readonly options: ReportsServiceOptions,
    ) {}

    /** One page of runs, newest first. `cursor` comes from the previous page's `nextCursor`. */
    async listRuns(filter: RunFilter, { limit, cursor }: { limit: number; cursor?: string }): Promise<RunPage> {
        const runs = this.onBranch(await this.repository.listRuns(), filter.branch);
        const start = cursor === undefined ? 0 : this.indexAfter(runs, cursor);
        const { matches, nextIndex, skipped } = await this.collect(runs, start, filter, limit);
        const hasMore = nextIndex < runs.length && nextIndex > 0;
        return {
            runs: matches.map(toSummary),
            nextCursor: hasMore ? encodeCursor(runs[nextIndex - 1]) : null,
            skipped,
        };
    }

    async getRun(id: string): Promise<RunDetail> {
        const key = decodeRunId(id);
        if (!key) throw badRequest("Run id is not valid");
        const report = await this.repository.getReport(key);
        if (!report) throw notFound("Run not found");
        return { ...report, id, passRate: passRate(report.totals), analysis: analyzeRun(report) };
    }

    /** Trends over the latest `limit` runs that match the filter. */
    async getTrends(filter: RunFilter, limit: number): Promise<Trends> {
        const runs = this.onBranch(await this.repository.listRuns(), filter.branch);
        const { matches, skipped } = await this.collect(runs, 0, filter, limit);
        return { ...buildTrends(matches), skipped };
    }

    /** Branches with stored runs, most recently active first. Listing only, no report reads. */
    async listBranches(): Promise<BranchSummary[]> {
        const branches = new Map<string, BranchSummary>();
        for (const run of await this.repository.listRuns()) {
            const existing = branches.get(run.branch);
            // The listing is newest first, so the first run seen per branch is its latest.
            if (existing) existing.runs += 1;
            else branches.set(run.branch, { branch: run.branch, runs: 1, latestStoredAt: new Date(run.storedAt).toISOString() });
        }
        return [...branches.values()];
    }

    /**
     * Is report storage reachable right now (not from cache)? Never throws: an unreachable store is a normal answer here, so the
     * dashboard can say why (e.g. `AccessDenied`) instead of showing an empty page.
     */
    async status(): Promise<StorageStatus> {
        const source = this.repository.name;
        try {
            await this.repository.ping();
            return { source, reachable: true };
        } catch (error) {
            return { source, reachable: false, reason: (error instanceof HttpError && error.reason) || "Unavailable" };
        }
    }

    private onBranch(runs: readonly RunRef[], branch: string | undefined): readonly RunRef[] {
        return branch === undefined ? runs : runs.filter((run) => run.branch === branch);
    }

    /** First index strictly after the cursor position: binary search over the sorted listing, O(log n). */
    private indexAfter(runs: readonly RunRef[], cursor: string): number {
        const position = decodeCursor(cursor);
        if (!position) throw badRequest('"cursor" is not valid');
        let low = 0;
        let high = runs.length;
        while (low < high) {
            const mid = (low + high) >>> 1;
            if (compareNewestFirst(runs[mid], position) <= 0) low = mid + 1;
            else high = mid;
        }
        return low;
    }

    /**
     * Reads reports from `start` in listing order until `limit` match the filter, the listing ends, or `maxScan` runs
     * have been examined. Each batch is exactly the number still needed, so no more bodies are read than can be used.
     */
    private async collect(runs: readonly RunRef[], start: number, filter: RunFilter, limit: number): Promise<Collected> {
        const scanEnd = Math.min(runs.length, start + this.options.maxScan);
        const matches: IdentifiedReport[] = [];
        let skipped = 0;
        let index = start;
        while (matches.length < limit && index < scanEnd) {
            const batch = runs.slice(index, Math.min(scanEnd, index + limit - matches.length));
            const reports = await mapWithConcurrency(batch, this.options.fetchConcurrency, (run) => this.repository.getReport(run));
            reports.forEach((report, offset) => {
                if (!report) skipped += 1;
                else if (matchesFilter(report, filter)) matches.push({ id: batch[offset].id, report });
            });
            index += batch.length;
        }
        return { matches, nextIndex: index, skipped };
    }
}

function matchesFilter({ meta }: RunReport, { mode, status }: RunFilter): boolean {
    return (mode === undefined || meta.mode === mode) && (status === undefined || meta.status === status);
}

function toSummary({ id, report: { meta, totals } }: IdentifiedReport): RunSummary {
    return { id, meta, totals, passRate: passRate(totals) };
}
