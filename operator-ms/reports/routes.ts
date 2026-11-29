import { Router } from "express";
import { asyncHandler } from "../shared/async-handler";
import { badRequest } from "../shared/errors";
import { intInRange, optionalEnum, optionalString } from "../shared/validate";
import { isValidBranch } from "./run-id";
import { ReportsService, RunFilter } from "./service";
import { RUN_MODES } from "./types";

export const DEFAULT_LIMIT = 30;
export const MAX_LIMIT = 100;

/** Listings change with every upload; a run's report never changes once written. */
const LISTING_CACHE_CONTROL = "private, max-age=30";
const REPORT_CACHE_CONTROL = "private, max-age=86400, immutable";

type Query = Record<string, unknown>;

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

/**
 * HTTP layer for e2e reports: validate input, call the service, send JSON. No business logic here.
 * Mounted at `/reports` of the operator API.
 *
 *   GET /runs?branch&mode&status&limit&cursor   page of run summaries, newest first
 *   GET /runs/:id                               full report for one run
 *   GET /trends?branch&mode&status&limit        pass-rate points + most failing / flaky tests
 *   GET /branches                               branches with runs, most recently active first
 *   GET /status                                 is report storage reachable (and why not)
 *
 * @param storageInfo non-secret facts about where reports come from (bucket, prefix), added to the status answer
 */
export function createReportsRouter(service: ReportsService, storageInfo: Readonly<Record<string, string>> = {}): Router {
    const router = Router();

    router.get(
        "/runs",
        asyncHandler(async (req, res) => {
            const query = req.query as Query;
            const page = await service.listRuns(readFilter(query), {
                limit: readLimit(query),
                cursor: optionalString(query, "cursor", /^[A-Za-z0-9_.~-]+$/, 340),
            });
            res.setHeader("Cache-Control", LISTING_CACHE_CONTROL).json(page);
        }),
    );

    router.get(
        "/runs/:id",
        asyncHandler(async (req, res) => {
            const run = await service.getRun(req.params.id);
            res.setHeader("Cache-Control", REPORT_CACHE_CONTROL).json(run);
        }),
    );

    router.get(
        "/trends",
        asyncHandler(async (req, res) => {
            const query = req.query as Query;
            const trends = await service.getTrends(readFilter(query), readLimit(query));
            res.setHeader("Cache-Control", LISTING_CACHE_CONTROL).json(trends);
        }),
    );

    router.get(
        "/branches",
        asyncHandler(async (_req, res) => {
            res.setHeader("Cache-Control", LISTING_CACHE_CONTROL).json({ branches: await service.listBranches() });
        }),
    );

    router.get(
        "/status",
        asyncHandler(async (_req, res) => {
            res.json({ ...storageInfo, ...(await service.status()) });
        }),
    );

    return router;
}
