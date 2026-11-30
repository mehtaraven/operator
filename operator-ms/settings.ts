/**
 * Configuration for the operator module.
 *
 * Every field has a default, so nothing has to be configured to run in SIT.
 * The host may optionally override the S3 bucket, region and prefix.
 */

import * as path from "node:path";
import { ConfigError } from "./shared/errors";

/**
 * THE ONE SWITCH: where the reports are read from.
 *
 *   "SIT"   = the real S3 bucket. This is the default and is what runs in SIT.
 *   "local" = the sample files in dev/samples. No AWS access needed.
 *
 * To test locally, change "SIT" to "local" and restart. Change it back before committing.
 */
const ENVIRONMENT: "SIT" | "local" = "SIT";

export type ReportSourceKind = "local" | "s3";

export interface OperatorSettings {
    /** Where reports are read from. Derived from ENVIRONMENT above. */
    source: ReportSourceKind;
    /** S3 configuration (only used when source is "s3"). */
    s3: { bucket: string; region: string; prefix: string; maxReportBytes: number };
    /** Local file paths to report.json files or directories (only used when source is "local"). */
    localPaths: string[];
}

/** Optional overrides the host can pass in via command-line options. All have defaults. */
export interface OperatorSettingsInput {
    /**
     * Ignored. The source is chosen by ENVIRONMENT above. Kept only so an options object that the host
     * already builds with this field still compiles. Safe to delete once the host stops passing it.
     */
    operatorReportSource?: string;
    operatorReportBucket?: string;
    operatorReportRegion?: string;
    operatorReportPrefix?: string;
}

/** Defaults match the Drone pipeline's upload-e2e-reports step. */
const DEFAULT_BUCKET = "paymentus-web-sdk-e2e-reports";
const DEFAULT_REGION = "us-west-2";
const DEFAULT_PREFIX = "e2e/";

// Validation patterns for S3 settings
const BUCKET_PATTERN = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const REGION_PATTERN = /^[a-z]{2}(-[a-z]+)+-\d$/;
const PREFIX_PATTERN = /^([A-Za-z0-9._-]+\/)+$/;

/**
 * Resolves settings with defaults and validates the S3 values up front.
 * All problems are reported at once (not one at a time).
 * Throws a ConfigError if anything is invalid. The caller catches this and disables the module.
 */
export function resolveSettings(input: OperatorSettingsInput = {}): OperatorSettings {
    const problems: string[] = [];

    // Treat a blank string as "not set"
    const clean = (value: string | undefined): string | undefined =>
        value && value.trim() !== "" ? value.trim() : undefined;

    // S3 settings are validated even when ENVIRONMENT is "local", so a typo is caught early
    const bucket = clean(input.operatorReportBucket) ?? DEFAULT_BUCKET;
    if (!BUCKET_PATTERN.test(bucket)) problems.push(`--operator-report-bucket is not a valid bucket name (got "${bucket}")`);

    const region = clean(input.operatorReportRegion) ?? DEFAULT_REGION;
    if (!REGION_PATTERN.test(region)) problems.push(`--operator-report-region is not a valid region (got "${region}")`);

    const prefix = clean(input.operatorReportPrefix) ?? DEFAULT_PREFIX;
    if (!PREFIX_PATTERN.test(prefix)) problems.push(`--operator-report-prefix must be a key prefix ending in "/" (got "${prefix}")`);

    if (problems.length > 0) throw new ConfigError(`Invalid operator settings:\n  - ${problems.join("\n  - ")}`);

    return {
        source: ENVIRONMENT === "SIT" ? "s3" : "local",
        s3: { bucket, region, prefix, maxReportBytes: 10 * 1024 * 1024 },
        // The sample reports live in dev/samples, next to this file
        localPaths: [path.join(__dirname, "dev", "samples")],
    };
}
