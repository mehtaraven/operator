import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { getJson } from "../../lib/http";
import { BranchSummary, RunDetail, RunFilter, RunMode, RunPage, StorageStatus, Trends } from "./types";

export const RUNS_PAGE_SIZE = 30;

/** Query keys in one place so invalidation stays consistent. */
export const reportKeys = {
    all: ["reports"] as const,
    runs: (filter: RunFilter) => [...reportKeys.all, "runs", filter] as const,
    run: (id: string) => [...reportKeys.all, "run", id] as const,
    trends: (filter: RunFilter, limit: number) => [...reportKeys.all, "trends", filter, limit] as const,
    branches: () => [...reportKeys.all, "branches"] as const,
    status: () => [...reportKeys.all, "status"] as const,
};

/** Runs, newest first, a page at a time (cursor pagination from the server). */
export function useRuns(filter: RunFilter) {
    return useInfiniteQuery({
        queryKey: reportKeys.runs(filter),
        queryFn: ({ pageParam, signal }) =>
            getJson<RunPage>("/reports/runs", { ...filter, limit: RUNS_PAGE_SIZE, cursor: pageParam }, signal),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
        placeholderData: keepPreviousData,
    });
}

export function useRun(id: string) {
    return useQuery({
        queryKey: reportKeys.run(id),
        queryFn: ({ signal }) => getJson<RunDetail>(`/reports/runs/${encodeURIComponent(id)}`, undefined, signal),
        // A run's report never changes once uploaded.
        staleTime: Infinity,
    });
}

export function useTrends(filter: RunFilter, limit: number) {
    return useQuery({
        queryKey: reportKeys.trends(filter, limit),
        queryFn: ({ signal }) => getJson<Trends>("/reports/trends", { ...filter, limit }, signal),
        placeholderData: keepPreviousData,
    });
}

export function useBranches() {
    return useQuery({
        queryKey: reportKeys.branches(),
        queryFn: ({ signal }) => getJson<{ branches: BranchSummary[] }>("/reports/branches", undefined, signal),
        select: (data) => data.branches,
    });
}

/** Is report storage reachable right now? Checked on each page load so an access problem is explained instead of showing an empty list. */
export function useStorageStatus() {
    return useQuery({
        queryKey: reportKeys.status(),
        queryFn: ({ signal }) => getJson<StorageStatus>("/reports/status", undefined, signal),
        staleTime: 0,
        retry: false,
    });
}

const isMode = (value: string | null): value is RunMode => value === "mock" || value === "real";

/** Branch/mode filter backed by the URL query string, so a filtered view can be shared as a link. */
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
