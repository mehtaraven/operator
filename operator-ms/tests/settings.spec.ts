import * as path from "node:path";
import { DEFAULT_BUCKET, DEFAULT_PREFIX, DEFAULT_REGION, resolveSettings } from "../settings";
import { ConfigError } from "../shared/errors";

describe("resolveSettings", () => {
    it("defaults to local sample reports in development", () => {
        const settings = resolveSettings({}, { development: true, moduleDir: "/module" });
        expect(settings.source).toBe("local");
        expect(settings.localPaths).toEqual([path.join("/module", "dev", "samples")]);
        expect(settings.s3).toMatchObject({ bucket: DEFAULT_BUCKET, region: DEFAULT_REGION, prefix: DEFAULT_PREFIX });
        expect(settings).toMatchObject({ listingTtlMs: 30_000, cacheSize: 200, fetchConcurrency: 8, maxScan: 500 });
    });

    it("defaults to S3 outside development, so nothing has to be configured per environment", () => {
        expect(resolveSettings({}, { development: false }).source).toBe("s3");
        expect(resolveSettings({}, { development: false }).s3).toMatchObject({
            bucket: "paymentus-web-sdk-e2e-reports",
            region: "us-west-2",
            prefix: "e2e/",
        });
    });

    it("accepts overrides and ignores blank ones", () => {
        const settings = resolveSettings(
            {
                operatorReportSource: "s3",
                operatorReportBucket: "other-bucket",
                operatorReportRegion: "eu-west-1",
                operatorReportPrefix: "reports/e2e/",
            },
            { development: true },
        );
        expect(settings).toMatchObject({ source: "s3", s3: { bucket: "other-bucket", region: "eu-west-1", prefix: "reports/e2e/" } });
        expect(resolveSettings({ operatorReportBucket: "  ", operatorReportSource: "" }, { development: false }).s3.bucket).toBe(
            DEFAULT_BUCKET,
        );
    });

    it("reports every problem at once", () => {
        let error: unknown;
        try {
            resolveSettings(
                {
                    operatorReportSource: "ftp",
                    operatorReportBucket: "Bad_Bucket",
                    operatorReportRegion: "mars",
                    operatorReportPrefix: "/abs",
                },
                { development: false },
            );
        } catch (caught) {
            error = caught;
        }
        expect(error).toBeInstanceOf(ConfigError);
        for (const name of [
            "--operator-report-source",
            "--operator-report-bucket",
            "--operator-report-region",
            "--operator-report-prefix",
        ]) {
            expect((error as Error).message).toContain(name);
        }
    });
});
