/**
 * Creates the JSON API router for the operator dashboard.
 *
 * Picks the right storage backend (S3 in SIT, local files in development),
 * wires it to the reports service, and mounts all the routes.
 *
 * This router has no access control — the caller (router.ts) adds that before mounting it.
 * To add a new feature, create a folder shaped like `reports/` and mount its router here.
 */

import { S3Client } from "@aws-sdk/client-s3";
import { Router } from "express";
import { LocalReportRepository } from "./reports/local-repository";
import { createReportsRouter } from "./reports/routes";
import { S3ReportRepository } from "./reports/s3-repository";
import { ReportsService } from "./reports/service";
import { OperatorSettings } from "./settings";
import { errorHandler, notFoundHandler, requestContext, securityHeaders } from "./security/http";
import { Logger } from "./shared/logger";

/** The URL path where this API is mounted (matches what the dashboard fetches). */
export const OPERATOR_API_PATH = "/developer-portal/api/operator";

export function createApiRouter(settings: OperatorSettings, log: Logger): Router {
    // Pick the storage backend: S3 in SIT, local disk files for development
    const repository =
        settings.source === "s3"
            ? new S3ReportRepository(
                  new S3Client({ region: settings.s3.region }),
                  settings.s3,
                  log.child({ component: "s3-reports" }),
              )
            : new LocalReportRepository(settings.localPaths, log.child({ component: "local-reports" }));

    const service = new ReportsService(repository);

    // Non-secret facts about where reports come from, included in the /status response for debugging
    const storageInfo: Record<string, string> =
        settings.source === "s3" ? { bucket: settings.s3.bucket, prefix: settings.s3.prefix } : {};

    const router = Router();
    router.use(requestContext(log));   // assigns request ID and logs each request
    router.use(securityHeaders);       // sets X-Content-Type-Options, CSP, etc.
    router.use("/reports", createReportsRouter(service, storageInfo));
    router.use(notFoundHandler);       // 404 for any path not matched above
    router.use(errorHandler);          // turns thrown errors into { error: { code, message } } JSON
    return router;
}
