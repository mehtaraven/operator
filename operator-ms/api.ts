import { S3Client } from "@aws-sdk/client-s3";
import { Router } from "express";
import { CachedReportRepository } from "./reports/cached-repository";
import { LocalReportRepository } from "./reports/local-repository";
import { ReportRepository } from "./reports/repository";
import { createReportsRouter } from "./reports/routes";
import { S3ReportRepository } from "./reports/s3-repository";
import { ReportsService } from "./reports/service";
import { OperatorSettings } from "./settings";
import { errorHandler, notFoundHandler, requestContext, securityHeaders } from "./shared/http";
import { Logger } from "./shared/logger";

/** JSON API the dashboard calls. */
export const OPERATOR_API_PATH = "/developer-portal/api/operator";

function buildRepository(settings: OperatorSettings, log: Logger): ReportRepository {
    const storage: ReportRepository =
        settings.source === "s3"
            ? new S3ReportRepository(new S3Client({ region: settings.s3.region }), settings.s3, log.child({ component: "s3-reports" }))
            : new LocalReportRepository(settings.localPaths, log.child({ component: "local-reports" }));
    return new CachedReportRepository(storage, { listingTtlMs: settings.listingTtlMs, maxReports: settings.cacheSize }, log);
}

/**
 * The operator JSON API, without any access control (callers add it). Features mount under `/<name>`; to add one, create a
 * folder shaped like `reports/` and mount its router here. Has no dependency on the host service, so `dev/server.ts` can run it alone.
 */
export function createApiRouter(settings: OperatorSettings, log: Logger): Router {
    const service = new ReportsService(buildRepository(settings, log), {
        fetchConcurrency: settings.fetchConcurrency,
        maxScan: settings.maxScan,
    });
    const storageInfo: Record<string, string> = settings.source === "s3" ? { bucket: settings.s3.bucket, prefix: settings.s3.prefix } : {};

    const router = Router();
    router.use(requestContext(log));
    router.use(securityHeaders);
    router.use("/reports", createReportsRouter(service, storageInfo));
    router.use(notFoundHandler);
    router.use(errorHandler);
    return router;
}
