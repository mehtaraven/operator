/* istanbul ignore file */
import express from "express";
import { OPERATOR_API_PATH, createApiRouter } from "../api";
import { OperatorSettings, resolveSettings } from "../settings";
import { createLogger } from "../shared/logger";

/**
 * `npm run dev:operator`: just the operator API on its own (default port 7575), reading the sample reports in `dev/samples`.
 * No Auth0, Mongo or Oracle, so the dashboard can be developed without the full portal service.
 *   REPORT_SOURCE=s3 AWS_PROFILE=<profile> npm run dev:operator    reads the real bucket instead (needs your AWS access)
 */
const port = Number(process.env.PORT ?? 7575);
const log = createLogger("debug", { service: "operator-dev" });
// This server picks its own source (sample files unless REPORT_SOURCE=s3), so the ENVIRONMENT switch in settings.ts does not apply here.
const settings: OperatorSettings = { ...resolveSettings(), source: process.env.REPORT_SOURCE === "s3" ? "s3" : "local" };

express()
    .use(OPERATOR_API_PATH, createApiRouter(settings, log))
    .listen(port, () =>
        log.info("listening", { port, source: settings.source, api: `http://localhost:${port}${OPERATOR_API_PATH}/reports/runs` }),
    );
