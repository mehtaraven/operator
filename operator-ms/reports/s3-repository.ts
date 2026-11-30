/**
 * Reads e2e reports from AWS S3.
 *
 * Reports are stored at: <prefix><branch>/<buildNumber>/report.json
 * Example: e2e/feature/my-branch/42/report.json
 *
 * Credentials come from the AWS default chain (IRSA role in the cluster, AWS_PROFILE locally).
 * Static AWS keys are never used.
 */

import { GetObjectCommand, ListObjectsV2Command, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { upstreamUnavailable } from "../shared/errors";
import { Logger } from "../shared/logger";
import { ReportRepository, compareNewestFirst, parseReport } from "./repository";
import { encodeRunId, isValidRunKey } from "./run-id";
import { RunKey, RunRef, RunReport } from "./types";

interface S3RepositoryOptions {
    bucket: string;
    /** Key prefix the Drone upload step writes under, ending in "/" (e.g. "e2e/"). */
    prefix: string;
    /** Reports larger than this are skipped rather than buffered into memory. Default: 10MB. */
    maxReportBytes: number;
}

const REPORT_FILE = "report.json";

/**
 * Maps any S3 failure to a 503 response whose `reason` is the error's short name
 * (e.g. "AccessDenied", "NoSuchBucket", "CredentialsProviderError").
 * Only the short identifier is kept — no message text, ARN, or secret can leak.
 */
function storageUnavailable(error: unknown) {
    const name = (error as { name?: unknown } | null)?.name;
    const reason = typeof name === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(name) ? name : "Error";
    return upstreamUnavailable("Report storage is unavailable", 5, reason);
}

export class S3ReportRepository implements ReportRepository {
    readonly name = "s3";

    constructor(
        private readonly client: S3Client,
        private readonly options: S3RepositoryOptions,
        private readonly log: Logger,
    ) {}

    async listRuns(): Promise<RunRef[]> {
        const runs: RunRef[] = [];
        let ignored = 0;
        let continuationToken: string | undefined;

        try {
            // S3 returns at most 1000 objects per request. We loop using the continuation
            // token until IsTruncated is false, meaning we have the complete listing.
            do {
                const page = await this.client.send(
                    new ListObjectsV2Command({
                        Bucket: this.options.bucket,
                        Prefix: this.options.prefix,
                        ContinuationToken: continuationToken,
                    }),
                );
                for (const object of page.Contents ?? []) {
                    const key = object.Key && this.parseKey(object.Key);
                    if (key && object.LastModified) {
                        runs.push({ ...key, id: encodeRunId(key), storedAt: object.LastModified.getTime() });
                    } else if (object.Key?.endsWith(`/${REPORT_FILE}`)) {
                        // This is a report.json but its key doesn't match our expected layout
                        ignored += 1;
                    }
                }
                continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
            } while (continuationToken);
        } catch (error) {
            this.log.warn("s3 listing failed", { bucket: this.options.bucket, err: error });
            throw storageUnavailable(error);
        }

        if (ignored > 0) this.log.warn("s3 report keys with an unexpected layout were ignored", { count: ignored });
        return runs.sort(compareNewestFirst);
    }

    async getReport(key: RunKey): Promise<RunReport | undefined> {
        // Always re-validate the key — it was validated when stored, but re-check here
        // because we use it to build an S3 path, and a path traversal would be bad.
        if (!isValidRunKey(key)) return undefined;

        const objectKey = `${this.options.prefix}${key.branch}/${key.build}/${REPORT_FILE}`;
        let text: string | undefined;

        try {
            const object = await this.client.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: objectKey }));

            // Skip reports that are too large to buffer safely in memory
            if ((object.ContentLength ?? 0) > this.options.maxReportBytes) {
                this.log.warn("report too large, skipped", { key: objectKey, bytes: object.ContentLength });
                // Destroy the stream immediately so we don't buffer the whole body before discarding it
                (object.Body as { destroy?: () => void } | undefined)?.destroy?.();
                return undefined;
            }

            text = await object.Body?.transformToString("utf-8");
        } catch (error) {
            if (error instanceof S3ServiceException && (error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404)) {
                return undefined; // Run exists in listing but report.json was deleted or not yet written
            }
            this.log.warn("s3 read failed", { key: objectKey, err: error });
            throw storageUnavailable(error);
        }

        const report = text === undefined ? undefined : parseReport(text);
        if (!report) this.log.warn("unreadable report skipped", { key: objectKey });
        return report;
    }

    /**
     * Does a minimal S3 request (list up to 1 key) to verify that credentials,
     * the bucket name, and the prefix are all working. Used by the /status endpoint.
     */
    async ping(): Promise<void> {
        try {
            await this.client.send(
                new ListObjectsV2Command({ Bucket: this.options.bucket, Prefix: this.options.prefix, MaxKeys: 1 }),
            );
        } catch (error) {
            this.log.warn("s3 ping failed", { bucket: this.options.bucket, err: error });
            throw storageUnavailable(error);
        }
    }

    /**
     * Parses an S3 object key into a RunKey.
     * Expected format: <prefix><branch...>/<build>/report.json
     * Example: "e2e/feature/my-branch/42/report.json" → { branch: "feature/my-branch", build: "42" }
     * Returns undefined for any key that doesn't match this format.
     */
    private parseKey(objectKey: string): RunKey | undefined {
        if (!objectKey.startsWith(this.options.prefix) || !objectKey.endsWith(`/${REPORT_FILE}`)) return undefined;
        // Strip the prefix from the front and "/report.json" from the end
        const path = objectKey.slice(this.options.prefix.length, -(REPORT_FILE.length + 1));
        // The last "/" separates the branch path from the build number
        const slash = path.lastIndexOf("/");
        if (slash <= 0) return undefined;
        const key: RunKey = { branch: path.slice(0, slash), build: path.slice(slash + 1) };
        return isValidRunKey(key) ? key : undefined;
    }
}
