/**
 * HTTP routes for the e2e reports API.
 *
 * This file is the HTTP layer only — it validates inputs and calls the service.
 * No business logic lives here. All endpoints are read-only (GET).
 *
 * Endpoints (all mounted under /reports):
 *   GET /runs            — Paginated list of runs, newest first. Use ?offset=30 for the next page.
 *   GET /runs/:id        — Full report for one run, including per-test analysis.
 *   GET /trends          — Pass-rate chart data + most failing/flaky tests over recent runs.
 *   GET /branches        — All branches that have stored runs, most recently active first.
 *   GET /status          — Whether report storage (S3) is reachable right now.
 */

import { Router } from "express";
import { asyncHandler } from "../shared/async-handler";
import { badRequest } from "../shared/errors";
import { intInRange, optionalEnum, optionalString } from "../shared/validate";
import { isValidBranch } from "./run-id";
import { ReportsService, RunFilter } from "./service";
import { RUN_MODES } from "./types";

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

// Cache headers:
// - Listings change whenever a new run is uploaded, so we cache them for a short time only.
// - Individual run reports never change once written to S3, so we cache them for a day.
const LISTING_CACHE_CONTROL = "private, max-age=30";
const REPORT_CACHE_CONTROL = "private, max-age=86400, immutable";

type Query = Record<string, unknown>;

/** Reads and validates the branch/mode/status filter from the query string. Throws 400 on bad input. */
function readFilter(query: Query): RunFilter {
    const branch = optionalString(query, "branch", /^[\x21-\x7e]+$/, 200);
    if (branch !== undefined && !isValidBranch(branch)) throw badRequest('"branch" is not valid');
    return {
        branch,
        mode: optionalEnum(query, "mode", RUN_MODES),
        status: optionalString(query, "status", /^[a-z]+$/, 20),
    };
}

const readLimit = (query: Query): number => intInRange(query, "limit", { min: 1, max: MAX_LIMIT, fallback: DEFAULT_LIMIT });
const readOffset = (query: Query): number => intInRange(query, "offset", { min: 0, max: 10_000, fallback: 0 });

/**
 * Creates the Express router for all report endpoints.
 * @param storageInfo - Non-secret facts about storage (bucket, prefix) added to the /status response.
 */
export function createReportsRouter(service: ReportsService, storageInfo: Readonly<Record<string, string>> = {}): Router {
    const router = Router();

    // List runs — paginated, newest first. Pass ?offset=30 to get the second page.
    router.get(
        "/runs",
        asyncHandler(async (req, res) => {
            const query = req.query as Query;
            const page = await service.listRuns(readFilter(query), {
                limit: readLimit(query),
                offset: readOffset(query),
            });
            res.setHeader("Cache-Control", LISTING_CACHE_CONTROL).json(page);
        }),
    );

    // Single run — full report with per-test analysis.
    router.get(
        "/runs/:id",
        asyncHandler(async (req, res) => {
            const run = await service.getRun(req.params.id);
            res.setHeader("Cache-Control", REPORT_CACHE_CONTROL).json(run);
        }),
    );

    // Trends — chart data and most failing/flaky tests over the most recent runs.
    router.get(
        "/trends",
        asyncHandler(async (req, res) => {
            const query = req.query as Query;
            const trends = await service.getTrends(readFilter(query), readLimit(query));
            res.setHeader("Cache-Control", LISTING_CACHE_CONTROL).json(trends);
        }),
    );

    // Branches — all branches with stored runs, most recently active first.
    router.get(
        "/branches",
        asyncHandler(async (_req, res) => {
            res.setHeader("Cache-Control", LISTING_CACHE_CONTROL).json({ branches: await service.listBranches() });
        }),
    );

    // Status — is S3 reachable right now? Used by the dashboard's warning banner.
    router.get(
        "/status",
        asyncHandler(async (_req, res) => {
            res.json({ ...storageInfo, ...(await service.status()) });
        }),
    );

    return router;
}
