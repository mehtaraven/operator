/**
 * Reads e2e reports from local disk files.
 *
 * Used in development instead of S3. The paths can be individual .json files
 * or directories (every .json file directly inside is included).
 *
 * Run keys come from the report's meta fields (meta.branch / meta.buildNumber).
 * Reports from local runs (no Drone metadata) get branch "local" and their
 * finish timestamp as the build number.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Logger } from "../shared/logger";
import { ReportRepository, compareNewestFirst, parseReport } from "./repository";
import { encodeRunId, isValidBranch } from "./run-id";
import { RunKey, RunRef, RunReport } from "./types";

/** Branch name used for reports that have no meta.branch (e.g. a local dev run). */
const LOCAL_BRANCH = "local";

export class LocalReportRepository implements ReportRepository {
    readonly name = "local";

    constructor(
        private readonly paths: readonly string[],
        private readonly log: Logger,
    ) {}

    async listRuns(): Promise<RunRef[]> {
        const index = await this.buildIndex();
        return [...index.values()].map(({ ref }) => ref).sort(compareNewestFirst);
    }

    async getReport(key: RunKey): Promise<RunReport | undefined> {
        return (await this.buildIndex()).get(encodeRunId(key))?.report;
    }

    /** Local files are always "reachable" — an empty list just means no runs yet. */
    async ping(): Promise<void> {}

    /**
     * Builds a map of run ID → { ref, report } by reading all configured files.
     * Re-reads every time (no caching) because this is dev-only and files change frequently.
     * Only files found by expanding the configured paths can ever be returned —
     * there is no way to request an arbitrary file path through this interface.
     */
    private async buildIndex(): Promise<Map<string, { ref: RunRef; report: RunReport }>> {
        const index = new Map<string, { ref: RunRef; report: RunReport }>();
        for (const file of await this.expand()) {
            const report = await this.read(file);
            if (!report) continue;
            const key = this.keyOf(report);
            const id = encodeRunId(key);
            if (index.has(id)) {
                this.log.warn("duplicate local report ignored", { file, branch: key.branch, build: key.build });
                continue;
            }
            index.set(id, { ref: { ...key, id, storedAt: Date.parse(report.meta.finishedAt) }, report });
        }
        return index;
    }

    /** Derives a RunKey from the report's meta fields. Falls back to safe defaults for local runs. */
    private keyOf(report: RunReport): RunKey {
        const branch = report.meta.branch && isValidBranch(report.meta.branch) ? report.meta.branch : LOCAL_BRANCH;
        const build =
            report.meta.buildNumber && /^\d{1,15}$/.test(report.meta.buildNumber)
                ? report.meta.buildNumber
                : String(Date.parse(report.meta.finishedAt));
        return { branch, build };
    }

    /** Expands each configured path: directories become a sorted list of their .json files. */
    private async expand(): Promise<string[]> {
        const files: string[] = [];
        for (const entry of this.paths) {
            try {
                const stat = await fs.stat(entry);
                if (stat.isDirectory()) {
                    const names = (await fs.readdir(entry)).filter((name) => name.endsWith(".json")).sort();
                    files.push(...names.map((name) => path.join(entry, name)));
                } else {
                    files.push(entry);
                }
            } catch {
                // Path doesn't exist yet — that's fine, the run hasn't happened yet
            }
        }
        return files;
    }

    private async read(file: string): Promise<RunReport | undefined> {
        try {
            const report = parseReport(await fs.readFile(file, "utf8"));
            if (!report) this.log.warn("unreadable local report skipped", { file });
            return report;
        } catch (error) {
            this.log.warn("local report could not be read", { file, err: error });
            return undefined;
        }
    }
}
