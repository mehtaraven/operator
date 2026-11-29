import { Logger } from "../shared/logger";
import { LruCache } from "../shared/lru-cache";
import { SingleFlight } from "../shared/single-flight";
import { ReportRepository } from "./repository";
import { encodeRunId } from "./run-id";
import { RunKey, RunRef, RunReport } from "./types";

export interface CacheOptions {
    /** How long a listing is reused before storage is asked again. */
    listingTtlMs: number;
    /** Parsed reports kept in memory (LRU). */
    maxReports: number;
    now?: () => number;
}

/**
 * Caching decorator for any ReportRepository:
 * - listing: reused for `listingTtlMs`; concurrent refreshes collapse into one call; when a refresh fails the last
 *   good listing is served (stale-if-error) so a storage blip does not take the dashboard down.
 * - reports: LRU of parsed bodies. A build's report is written once and never changes, so entries need no TTL.
 *   Misses (not found / unreadable) are not cached: the upload may simply not have finished yet.
 */
export class CachedReportRepository implements ReportRepository {
    readonly name: string;
    private listing?: { fetchedAt: number; runs: readonly RunRef[] };
    private readonly reports: LruCache<string, RunReport>;
    private readonly listingFlight = new SingleFlight<"listing", readonly RunRef[]>();
    private readonly reportFlight = new SingleFlight<string, RunReport | undefined>();
    private readonly now: () => number;

    constructor(
        private readonly inner: ReportRepository,
        private readonly options: CacheOptions,
        private readonly log: Logger,
    ) {
        this.name = inner.name;
        this.reports = new LruCache(options.maxReports);
        this.now = options.now ?? Date.now;
    }

    async listRuns(): Promise<readonly RunRef[]> {
        if (this.listing && this.now() - this.listing.fetchedAt < this.options.listingTtlMs) return this.listing.runs;
        try {
            return await this.listingFlight.run("listing", async () => {
                const runs = await this.inner.listRuns();
                this.listing = { fetchedAt: this.now(), runs };
                return runs;
            });
        } catch (error) {
            if (!this.listing) throw error;
            this.log.warn("serving stale run listing", { ageMs: this.now() - this.listing.fetchedAt, err: error });
            return this.listing.runs;
        }
    }

    /** Deliberately uncached: the point is to ask storage right now. */
    ping(): Promise<void> {
        return this.inner.ping();
    }

    async getReport(key: RunKey): Promise<RunReport | undefined> {
        const id = encodeRunId(key);
        const cached = this.reports.get(id);
        if (cached) return cached;
        return this.reportFlight.run(id, async () => {
            const report = await this.inner.getReport(key);
            if (report) this.reports.set(id, report);
            return report;
        });
    }
}
