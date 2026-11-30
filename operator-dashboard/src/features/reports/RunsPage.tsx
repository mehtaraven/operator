import { Link } from "react-router-dom";
import { formatDate, formatDuration, percent, relativeTime, shortCommit } from "../../lib/format";
import { Empty, QueryState, Skeleton, StackBar, StatusBadge } from "../../ui/Status";
import { useRunFilter, useRuns, useTrends } from "./api";
import { RunFilters } from "./RunFilters";
import { StorageBanner } from "./StorageBanner";
import { RunFilter, RunSummary, Trends } from "./types";

/** How many recent runs the summary tiles (latest result, sparkline, averages) cover. */
const SUMMARY_RUNS = 20;

export function RunsPage() {
    const [filter, setFilter] = useRunFilter();
    return (
        <>
            <div className="page-head">
                <div>
                    <h1>E2E runs</h1>
                    <p className="muted">Every Playwright run published by the pipeline, newest first.</p>
                </div>
            </div>
            <StorageBanner />
            <SummaryTiles filter={filter} />
            <RunFilters filter={filter} onChange={setFilter} />
            <RunsTable filter={filter} />
        </>
    );
}

function SummaryTiles({ filter }: { filter: RunFilter }) {
    const trends = useTrends(filter, SUMMARY_RUNS);
    if (trends.isPending) return <Skeleton height={96} />;
    if (trends.isError || !trends.data.stats.latest) return null;
    return <Tiles trends={trends.data} />;
}

function Tiles({ trends: { stats, points } }: { trends: Trends }) {
    const latest = stats.latest!;
    return (
        <section className="tiles" aria-label="Summary">
            <div className="tile panel">
                <div className="tile-label">Latest pass rate</div>
                <div className="tile-value">{percent(latest.passRate)}</div>
                <div className="tile-sub">
                    Build #{latest.buildNumber ?? "local"} · {relativeTime(latest.finishedAt)}
                </div>
            </div>
            <div className={`tile panel ${latest.failed ? "tile-failed" : "tile-passed"}`}>
                <div className="tile-label">Failing in latest</div>
                <div className="tile-value">{latest.failed}</div>
                <div className="tile-sub">tests</div>
            </div>
            <div className="tile panel tile-flaky">
                <div className="tile-label">Flaky in latest</div>
                <div className="tile-value">{latest.flaky}</div>
                <div className="tile-sub">passed only on retry</div>
            </div>
            <div className="tile panel">
                <div className="tile-label">Last {stats.runs} runs</div>
                <div className="spark" role="img" aria-label={`Pass rate of the last ${stats.runs} runs, average ${percent(stats.avgPassRate)}`}>
                    {points.map((point) => (
                        <span
                            key={point.id}
                            title={`#${point.buildNumber ?? "local"} · ${percent(point.passRate)}`}
                            className={point.failed ? "spark-failed" : "spark-passed"}
                            style={{ height: `${Math.max(12, point.passRate)}%` }}
                        />
                    ))}
                </div>
                <div className="tile-sub">
                    avg {percent(stats.avgPassRate)} · avg duration {formatDuration(stats.avgDurationMs)}
                </div>
            </div>
        </section>
    );
}

function RunsTable({ filter }: { filter: RunFilter }) {
    const runs = useRuns(filter);
    return (
        <QueryState query={runs}>
            {(data) => {
                const rows = data.pages.flatMap((page) => page.runs);
                const skipped = data.pages.reduce((sum, page) => sum + page.skipped, 0);
                if (rows.length === 0) {
                    return (
                        <Empty title={filter.branch || filter.mode ? "No runs match these filters" : "No runs yet"}>
                            {!filter.branch && !filter.mode && <p>Runs appear here once the Drone e2e step uploads a report.</p>}
                        </Empty>
                    );
                }
                return (
                    <>
                        <div className="panel table-wrap">
                            <table className="data">
                                <thead>
                                    <tr>
                                        <th>Result</th>
                                        <th>Build</th>
                                        <th>Finished</th>
                                        <th>Branch</th>
                                        <th>Commit</th>
                                        <th>Mode</th>
                                        <th>Tests</th>
                                        <th className="num">Failed</th>
                                        <th className="num">Flaky</th>
                                        <th className="num">Duration</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((run) => (
                                        <RunRow key={run.id} run={run} />
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <div className="pager">
                            {skipped > 0 && <span className="muted">{skipped} unreadable reports skipped</span>}
                            {runs.hasNextPage && (
                                <button type="button" className="btn btn-primary" onClick={() => void runs.fetchNextPage()} disabled={runs.isFetchingNextPage}>
                                    {runs.isFetchingNextPage ? "Loading…" : "Load more"}
                                </button>
                            )}
                        </div>
                    </>
                );
            }}
        </QueryState>
    );
}

function RunRow({ run }: { run: RunSummary }) {
    return (
        <tr>
            <td>
                <StatusBadge status={run.totals.failed ? "failed" : "passed"} />
            </td>
            <td>
                {/* The id is "branch~build" and a branch can contain "/", so it must be URL-encoded to stay one path segment. */}
                <Link to={`/runs/${encodeURIComponent(run.id)}`}>#{run.meta.buildNumber ?? "local"}</Link>
            </td>
            <td title={formatDate(run.meta.finishedAt)}>{relativeTime(run.meta.finishedAt)}</td>
            <td>{run.meta.branch ?? "—"}</td>
            <td>
                <code>{shortCommit(run.meta.commit)}</code>
            </td>
            <td>{run.meta.mode}</td>
            <td>
                <div className="progress">
                    <StackBar totals={run.totals} />
                    <b>{percent(run.passRate)}</b>
                </div>
            </td>
            <td className="num">{run.totals.failed}</td>
            <td className="num">{run.totals.flaky}</td>
            <td className="num">{formatDuration(run.meta.durationMs)}</td>
        </tr>
    );
}
