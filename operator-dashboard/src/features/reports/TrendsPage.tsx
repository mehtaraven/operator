import { useSearchParams } from "react-router-dom";
import { count, formatDuration, percent } from "../../lib/format";
import { LineChart } from "../../ui/LineChart";
import { Empty, QueryState } from "../../ui/Status";
import { useRunFilter, useTrends } from "./api";
import { RunFilters } from "./RunFilters";
import { StorageBanner } from "./StorageBanner";
import { TestHistoryEntry } from "./types";

/** Range options map to the server's `limit` (max 100); the server picks the runs and aggregates them. */
const RANGES = [10, 30, 100] as const;
const DEFAULT_RANGE = 30;

function useRange(): [number, (range: number) => void] {
    const [params, setParams] = useSearchParams();
    const parsed = Number(params.get("range"));
    const range = (RANGES as readonly number[]).includes(parsed) ? parsed : DEFAULT_RANGE;
    const setRange = (next: number) =>
        setParams(
            (current) => {
                const updated = new URLSearchParams(current);
                updated.set("range", String(next));
                return updated;
            },
            { replace: true },
        );
    return [range, setRange];
}

export function TrendsPage() {
    const [filter, setFilter] = useRunFilter();
    const [range, setRange] = useRange();
    const trends = useTrends(filter, range);

    return (
        <>
            <div className="page-head">
                <div>
                    <h1>Trends</h1>
                    <p className="muted">How the suite is doing over time, and which tests cause the most trouble.</p>
                </div>
            </div>
            <StorageBanner />
            <RunFilters filter={filter} onChange={setFilter}>
                <div className="segmented" role="group" aria-label="Range">
                    {RANGES.map((value) => (
                        <button key={value} type="button" aria-pressed={range === value} onClick={() => setRange(value)}>
                            Last {value}
                        </button>
                    ))}
                </div>
            </RunFilters>
            <QueryState query={trends}>
                {({ points, stats, mostFailing, mostFlaky }) =>
                    points.length === 0 ? (
                        <Empty title="No runs for these filters" />
                    ) : (
                        <>
                            <p className="muted">
                                {stats.runs} runs · average pass rate {percent(stats.avgPassRate)} · average duration{" "}
                                {formatDuration(stats.avgDurationMs)}
                            </p>
                            <div className="charts">
                                <LineChart points={points} label="Pass rate" value={(p) => p.passRate} format={percent} domain={[0, 100]} />
                                <LineChart points={points} label="Failed tests" value={(p) => p.failed} format={count} />
                                <LineChart points={points} label="Duration" value={(p) => p.durationMs} format={formatDuration} />
                            </div>
                            <div className="two-col">
                                <History title="Most failing tests" rows={mostFailing} field="failures" />
                                <History title="Most flaky tests" rows={mostFlaky} field="flakes" />
                            </div>
                        </>
                    )
                }
            </QueryState>
        </>
    );
}

function History({ title, rows, field }: { title: string; rows: TestHistoryEntry[]; field: "failures" | "flakes" }) {
    return (
        <section className="panel">
            <h2>{title}</h2>
            {rows.length === 0 ? (
                <p className="muted panel-note">None in this range.</p>
            ) : (
                <table className="data">
                    <thead>
                        <tr>
                            <th>Test</th>
                            <th className="num">{field === "failures" ? "Failed" : "Flaky"}</th>
                            <th className="num">Runs</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => (
                            <tr key={`${row.area}::${row.title}`}>
                                <td>{row.title}</td>
                                <td className="num">{row[field]}</td>
                                <td className="num">{row.runs}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </section>
    );
}
