import * as path from "node:path";
import { ConfigError } from "./shared/errors";

export type ReportSourceKind = "local" | "s3";

export interface OperatorSettings {
    source: ReportSourceKind;
    s3: { bucket: string; region: string; prefix: string; maxReportBytes: number };
    /** local source: report files / directories. */
    localPaths: string[];
    listingTtlMs: number;
    cacheSize: number;
    fetchConcurrency: number;
    maxScan: number;
}

/** Optional overrides from the host's command-line options (all have defaults, so none is required in any environment). */
export interface OperatorSettingsInput {
    operatorReportSource?: string;
    operatorReportBucket?: string;
    operatorReportRegion?: string;
    operatorReportPrefix?: string;
}

/** Defaults match the Drone `upload-e2e-reports` step (paymentus-web-sdk `.drone-k8s.yml`). */
export const DEFAULT_BUCKET = "paymentus-web-sdk-e2e-reports";
export const DEFAULT_REGION = "us-west-2";
export const DEFAULT_PREFIX = "e2e/";

const BUCKET_PATTERN = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const REGION_PATTERN = /^[a-z]{2}(-[a-z]+)+-\d$/;
const PREFIX_PATTERN = /^([A-Za-z0-9._-]+\/)+$/;

/**
 * Settings with safe defaults, validated up front: every problem is reported at once. Local sample reports are the default source
 * in development; everywhere else the default is S3.
 */
export function resolveSettings(
    input: OperatorSettingsInput = {},
    { development, moduleDir = __dirname }: { development: boolean; moduleDir?: string },
): OperatorSettings {
    const problems: string[] = [];
    const clean = (value: string | undefined): string | undefined => (value && value.trim() !== "" ? value.trim() : undefined);

    const requestedSource = clean(input.operatorReportSource);
    if (requestedSource && requestedSource !== "local" && requestedSource !== "s3")
        problems.push(`--operator-report-source must be local or s3 (got "${requestedSource}")`);
    const source: ReportSourceKind =
        requestedSource === "local" || requestedSource === "s3" ? requestedSource : development ? "local" : "s3";

    const bucket = clean(input.operatorReportBucket) ?? DEFAULT_BUCKET;
    if (!BUCKET_PATTERN.test(bucket)) problems.push(`--operator-report-bucket is not a valid bucket name (got "${bucket}")`);
    const region = clean(input.operatorReportRegion) ?? DEFAULT_REGION;
    if (!REGION_PATTERN.test(region)) problems.push(`--operator-report-region is not a valid region (got "${region}")`);
    const prefix = clean(input.operatorReportPrefix) ?? DEFAULT_PREFIX;
    if (!PREFIX_PATTERN.test(prefix)) problems.push(`--operator-report-prefix must be a key prefix ending in "/" (got "${prefix}")`);

    if (problems.length > 0) throw new ConfigError(`Invalid operator settings:\n  - ${problems.join("\n  - ")}`);
    return {
        source,
        s3: { bucket, region, prefix, maxReportBytes: 10 * 1024 * 1024 },
        localPaths: [path.join(moduleDir, "dev", "samples")],
        listingTtlMs: 30_000,
        cacheSize: 200,
        fetchConcurrency: 8,
        maxScan: 500,
    };
}
