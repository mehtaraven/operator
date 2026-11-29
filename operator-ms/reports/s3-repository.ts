import { GetObjectCommand, ListObjectsV2Command, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { upstreamUnavailable } from "../shared/errors";
import { Logger } from "../shared/logger";
import { ReportRepository, compareNewestFirst, parseReport } from "./repository";
import { encodeRunId, isValidRunKey } from "./run-id";
import { RunKey, RunRef, RunReport } from "./types";

export interface S3RepositoryOptions {
    bucket: string;
    /** Key prefix the Drone `upload-e2e-reports` step writes under, ending in `/` (e.g. `e2e/`). */
    prefix: string;
    /** Reports larger than this are skipped instead of being buffered into memory. */
    maxReportBytes: number;
}

const REPORT_FILE = "report.json";

/**
 * Maps any storage failure to a 503 whose `reason` is the error's short name (`AccessDenied`, `NoSuchBucket`,
 * `CredentialsProviderError`, ...). Only a plain identifier is kept, so no message text, ARN or secret can leak.
 */
function storageUnavailable(error: unknown) {
    const name = (error as { name?: unknown } | null)?.name;
    const reason = typeof name === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(name) ? name : "Error";
    return upstreamUnavailable("Report storage is unavailable", 5, reason);
}

/**
 * Reads `<prefix><branch>/<build>/report.json`, as uploaded by the Drone e2e pipeline.
 * Credentials come from the AWS default chain (IRSA role in the cluster, AWS_PROFILE locally); never static keys.
 */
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
                    if (key && object.LastModified) runs.push({ ...key, id: encodeRunId(key), storedAt: object.LastModified.getTime() });
                    else if (object.Key?.endsWith(`/${REPORT_FILE}`)) ignored += 1;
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
        // Callers pass decoded, validated keys; re-check anyway because this builds a storage path.
        if (!isValidRunKey(key)) return undefined;
        const objectKey = `${this.options.prefix}${key.branch}/${key.build}/${REPORT_FILE}`;
        let text: string | undefined;
        try {
            const object = await this.client.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: objectKey }));
            if ((object.ContentLength ?? 0) > this.options.maxReportBytes) {
                this.log.warn("report too large, skipped", { key: objectKey, bytes: object.ContentLength });
                // Release the socket instead of downloading the body. In Node the body is a Readable stream.
                (object.Body as { destroy?: () => void } | undefined)?.destroy?.();
                return undefined;
            }
            text = await object.Body?.transformToString("utf-8");
        } catch (error) {
            if (error instanceof S3ServiceException && (error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404))
                return undefined;
            this.log.warn("s3 read failed", { key: objectKey, err: error });
            throw storageUnavailable(error);
        }
        const report = text === undefined ? undefined : parseReport(text);
        if (!report) this.log.warn("unreadable report skipped", { key: objectKey });
        return report;
    }

    /** One-key listing: proves the credentials, bucket and prefix work without reading any report. */
    async ping(): Promise<void> {
        try {
            await this.client.send(new ListObjectsV2Command({ Bucket: this.options.bucket, Prefix: this.options.prefix, MaxKeys: 1 }));
        } catch (error) {
            this.log.warn("s3 ping failed", { bucket: this.options.bucket, err: error });
            throw storageUnavailable(error);
        }
    }

    /** `<prefix><branch...>/<build>/report.json` -> { branch, build }; undefined for anything else. */
    private parseKey(objectKey: string): RunKey | undefined {
        if (!objectKey.startsWith(this.options.prefix) || !objectKey.endsWith(`/${REPORT_FILE}`)) return undefined;
        const path = objectKey.slice(this.options.prefix.length, -(REPORT_FILE.length + 1));
        const slash = path.lastIndexOf("/");
        if (slash <= 0) return undefined;
        const key: RunKey = { branch: path.slice(0, slash), build: path.slice(slash + 1) };
        return isValidRunKey(key) ? key : undefined;
    }
}
