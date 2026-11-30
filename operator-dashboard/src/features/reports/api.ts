/**
 * React Query hooks for the operator API.
 * Each hook maps to one API endpoint. Components import these hooks and get
 * loading/error/data states automatically — no manual fetch calls needed.
 */

import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { getJson } from "../../lib/http";
import { BranchSummary, RunDetail, RunFilter, RunMode, RunPage, StorageStatus, Trends } from "./types";

const RUNS_PAGE_SIZE = 30;

/** Query keys in one place so cache invalidation stays consistent across hooks. */
const reportKeys = {
    all: ["reports"] as const,
    runs: (filter: RunFilter) => [...reportKeys.all, "runs", filter] as const,
    run: (id: string) => [...reportKeys.all, "run", id] as const,
    trends: (filter: RunFilter, limit: number) => [...reportKeys.all, "trends", filter, limit] as const,
    branches: () => [...reportKeys.all, "branches"] as const,
    status: () => [...reportKeys.all, "status"] as const,
};

/**
 * Fetches runs newest first, one page at a time.
 * Uses offset-based pagination: each page response includes `nextOffset` which is passed
 * back as the `offset` query param to fetch the next page.
 */
export function useRuns(filter: RunFilter) {
    return useInfiniteQuery({
        queryKey: reportKeys.runs(filter),
        queryFn: ({ pageParam, signal }) =>
            getJson<RunPage>("/reports/runs", { ...filter, limit: RUNS_PAGE_SIZE, offset: pageParam }, signal),
        initialPageParam: 0,
        // When the server returns nextOffset, use it as the param for the next page fetch
        getNextPageParam: (lastPage) => lastPage.nextOffset ?? undefined,
        placeholderData: keepPreviousData,
    });
}

/** Fetches the full detail for one run. staleTime: Infinity because a run's report never changes. */
export function useRun(id: string) {
    return useQuery({
        queryKey: reportKeys.run(id),
        queryFn: ({ signal }) => getJson<RunDetail>(`/reports/runs/${encodeURIComponent(id)}`, undefined, signal),
        staleTime: Infinity,
    });
}

/** Fetches trend data for the most recent `limit` runs matching the filter. */
export function useTrends(filter: RunFilter, limit: number) {
    return useQuery({
        queryKey: reportKeys.trends(filter, limit),
        queryFn: ({ signal }) => getJson<Trends>("/reports/trends", { ...filter, limit }, signal),
        placeholderData: keepPreviousData,
    });
}

/** Fetches the list of branches that have stored runs. Used to populate the branch filter dropdown. */
export function useBranches() {
    return useQuery({
        queryKey: reportKeys.branches(),
        queryFn: ({ signal }) => getJson<{ branches: BranchSummary[] }>("/reports/branches", undefined, signal),
        select: (data) => data.branches,
    });
}

/**
 * Checks whether report storage (S3) is reachable right now.
 * staleTime: 0 so this is re-checked on every page load.
 * retry: false because a storage config problem won't fix itself on retry.
 */
export function useStorageStatus() {
    return useQuery({
        queryKey: reportKeys.status(),
        queryFn: ({ signal }) => getJson<StorageStatus>("/reports/status", undefined, signal),
        staleTime: 0,
        retry: false,
    });
}

const isMode = (value: string | null): value is RunMode => value === "mock" || value === "real";

/**
 * Manages the branch/mode filter as URL query params so a filtered view can be shared as a link.
 * Returns [current filter, setFilter function].
 */
export function useRunFilter(): [RunFilter, (next: RunFilter) => void] {
    const [params, setParams] = useSearchParams();
    const branch = params.get("branch") || undefined;
    const modeParam = params.get("mode");
    const filter = useMemo<RunFilter>(() => ({ branch, mode: isMode(modeParam) ? modeParam : undefined }), [branch, modeParam]);
    const setFilter = useCallback(
        (next: RunFilter) =>
            setParams(
                (current) => {
                    const updated = new URLSearchParams(current);
                    for (const [name, value] of Object.entries(next)) {
                        if (value) updated.set(name, value);
                        else updated.delete(name);
                    }
                    return updated;
                },
                { replace: true },
            ),
        [setParams],
    );
    return [filter, setFilter];
}
