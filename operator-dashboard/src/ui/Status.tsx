import { UseQueryResult } from "@tanstack/react-query";
import { ReactNode } from "react";
import { ApiError } from "../lib/http";

const LABEL: Record<string, string> = {
    passed: "✓ Passed",
    failed: "✕ Failed",
    flaky: "↻ Flaky",
    skipped: "– Skipped",
    interrupted: "! Interrupted",
    timedout: "✕ Timed out",
};

/** Status is always icon + text, never colour alone. */
export function StatusBadge({ status }: { status: string }) {
    const key = status in LABEL ? status : "skipped";
    return <span className={`badge badge-${key}`}>{LABEL[key]}</span>;
}

const CATEGORY: Record<string, string> = {
    environment: "likely environment",
    regression: "likely regression",
    unknown: "unknown",
};

export function CategoryTag({ category }: { category: string }) {
    return <span className={`tag tag-${category}`}>{CATEGORY[category] ?? category}</span>;
}

export interface Totals {
    total: number;
    passed: number;
    failed: number;
    skipped: number;
    flaky: number;
}

/** Proportional pass / flaky / fail / skipped bar. Flaky tests are counted inside `passed`, so they are split out. */
export function StackBar({ totals, legend = false }: { totals: Totals; legend?: boolean }) {
    const { total, failed, skipped, flaky } = totals;
    const segments: Array<[key: string, label: string, n: number]> = [
        ["passed", "Passed", Math.max(0, totals.passed - flaky)],
        ["flaky", "Flaky", flaky],
        ["failed", "Failed", failed],
        ["skipped", "Skipped", skipped],
    ];
    return (
        <>
            <div className="stackbar" role="img" aria-label={segments.map(([, label, n]) => `${n} ${label.toLowerCase()}`).join(", ")}>
                {segments.map(
                    ([key, label, n]) =>
                        n > 0 && <span key={key} className={`seg-${key}`} style={{ flexGrow: n / (total || 1) }} title={`${label}: ${n}`} />,
                )}
            </div>
            {legend && (
                <div className="legend">
                    {segments.map(([key, label, n]) => (
                        <span key={key}>
                            <i className={`seg-${key}`} />
                            {label} {n}
                        </span>
                    ))}
                </div>
            )}
        </>
    );
}

export function Skeleton({ height = 16, width = "100%" }: { height?: number; width?: string }) {
    return <div className="skeleton" style={{ height, width }} aria-hidden="true" />;
}

export function PageSkeleton() {
    return (
        <div role="status" aria-label="Loading" className="stack">
            <Skeleton height={28} width="30%" />
            <Skeleton height={90} />
            <Skeleton height={260} />
        </div>
    );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
    return (
        <div className="empty panel">
            <strong>{title}</strong>
            {children}
        </div>
    );
}

/** Loading / error / content for a query. Errors show the server's message and offer a retry. */
export function QueryState<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
    if (query.isPending) return <PageSkeleton />;
    if (query.isError) {
        const error = query.error;
        const message = error instanceof ApiError ? error.message : "Something went wrong.";
        return (
            <Empty title="Could not load data">
                <p>{message}</p>
                <button type="button" className="btn btn-primary" onClick={() => void query.refetch()}>
                    Try again
                </button>
            </Empty>
        );
    }
    return <>{children(query.data)}</>;
}
