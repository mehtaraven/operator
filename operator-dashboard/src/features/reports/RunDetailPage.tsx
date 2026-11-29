import { KeyboardEvent, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { formatDate, formatDuration, percent, plural, relativeTime, retryCount, shortCommit } from "../../lib/format";
import { CategoryTag, Empty, QueryState, StackBar, StatusBadge } from "../../ui/Status";
import { useRun } from "./api";
import { TestDetail } from "./TestDetail";
import { CauseGroup, RunCounts, RunDetail, TestRow } from "./types";

type Tab = "tests" | "causes" | "areas";
type Chip = "all" | keyof RunCounts;

const CHIPS: Array<[Chip, string]> = [
    ["all", "All"],
    ["failed", "Failed"],
    ["flaky", "Flaky"],
    ["passed", "Passed"],
    ["skipped", "Skipped"],
    ["environment", "Likely environment"],
    ["regression", "Likely regression"],
];

export function RunDetailPage() {
    const { id = "" } = useParams();
    const run = useRun(id);
    return (
        <>
            <div className="crumbs">
                <Link to="/">E2E runs</Link> / Build detail
            </div>
            <QueryState query={run}>{(data) => <RunView run={data} />}</QueryState>
        </>
    );
}

function matchesChip(row: TestRow, chip: Chip): boolean {
    if (chip === "all") return true;
    if (chip === "environment" || chip === "regression") return row.failure?.category === chip;
    return row.status === chip;
}

function RunView({ run }: { run: RunDetail }) {
    const { meta, totals, analysis } = run;
    const { counts } = analysis;
    const [tab, setTab] = useState<Tab>("tests");
    const [chip, setChip] = useState<Chip>(totals.failed ? "failed" : "all");
    const [query, setQuery] = useState("");
    const [selectedKey, setSelectedKey] = useState<string>();
    const listRef = useRef<HTMLUListElement>(null);

    // View state only: the server already merged, sorted and counted the rows.
    const visible = useMemo(() => {
        const needle = query.trim().toLowerCase();
        return analysis.tests.filter(
            (row) => matchesChip(row, chip) && (!needle || `${row.title} ${row.area} ${row.failure?.cause ?? ""}`.toLowerCase().includes(needle)),
        );
    }, [analysis.tests, chip, query]);
    const selected = visible.find((row) => row.key === selectedKey) ?? visible[0];

    const onListKey = (event: KeyboardEvent<HTMLUListElement>) => {
        const step = ({ ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 } as Record<string, number>)[event.key];
        if (!step || !selected) return;
        event.preventDefault();
        const index = visible.indexOf(selected);
        const next = visible[Math.min(visible.length - 1, Math.max(0, index + step))];
        setSelectedKey(next.key);
        requestAnimationFrame(() => listRef.current?.querySelector<HTMLButtonElement>(`[data-key="${CSS.escape(next.key)}"]`)?.focus());
    };

    const headline = totals.failed
        ? `${plural(totals.failed, "test")} failed` +
          (counts.regression || counts.environment
              ? ` · ${plural(counts.regression, "likely regression")}, ${counts.environment} likely environment`
              : "")
        : "All tests passed";
    const chipCount = (key: Chip): number => (key === "all" ? analysis.tests.length : counts[key]);

    return (
        <>
            <div className="page-head">
                <div>
                    <h1>Build #{meta.buildNumber ?? "local"}</h1>
                    <p className="muted">
                        {meta.branch ?? "—"} · <code>{shortCommit(meta.commit)}</code> · {relativeTime(meta.finishedAt)}
                    </p>
                </div>
                {meta.buildLink && (
                    <a className="btn" href={meta.buildLink} target="_blank" rel="noreferrer">
                        Open Drone build ↗
                    </a>
                )}
            </div>

            <section className={`banner ${totals.failed ? "banner-failed" : "banner-passed"}`} aria-live="polite">
                <span className="banner-icon" aria-hidden="true">
                    {totals.failed ? "✕" : "✓"}
                </span>
                <div className="grow">
                    <strong>{headline}</strong>
                    <span className="muted">
                        {percent(run.passRate)} pass rate · {totals.passed} of {totals.total} passed
                        {totals.flaky ? ` · ${totals.flaky} flaky` : ""} · {formatDuration(meta.durationMs)}
                    </span>
                    <div className="banner-bar">
                        <StackBar totals={totals} legend />
                    </div>
                </div>
            </section>

            <dl className="meta panel">
                {[
                    ["Finished", formatDate(meta.finishedAt)],
                    ["Mode", meta.mode],
                    ["Environment", meta.environment],
                    ["Cluster", meta.cluster],
                    ["TLA", meta.tla],
                ].map(([term, value]) => (
                    <div key={term}>
                        <dt>{term}</dt>
                        <dd>{value}</dd>
                    </div>
                ))}
            </dl>

            <div className="tabs" role="tablist">
                {(
                    [
                        ["tests", `Tests (${analysis.tests.length})`],
                        ["causes", `Failure causes (${analysis.causes.length})`],
                        ["areas", `Areas (${analysis.areas.length})`],
                    ] as Array<[Tab, string]>
                ).map(([key, label]) => (
                    <button key={key} type="button" role="tab" aria-selected={tab === key} className={tab === key ? "tab active" : "tab"} onClick={() => setTab(key)}>
                        {label}
                    </button>
                ))}
            </div>

            {tab === "tests" && (
                <>
                    <div className="filters">
                        {CHIPS.map(([key, label]) => (
                            <button key={key} type="button" className={chip === key ? "chip active" : "chip"} onClick={() => setChip(key)} aria-pressed={chip === key}>
                                {label} <span className="chip-n">{chipCount(key)}</span>
                            </button>
                        ))}
                        <input
                            type="search"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder="Search tests, areas, causes…"
                            aria-label="Search tests"
                        />
                    </div>
                    {visible.length === 0 ? (
                        <Empty title="No tests match these filters" />
                    ) : (
                        <div className="split">
                            <div>
                                <ul className="list panel" aria-label="Tests" ref={listRef} onKeyDown={onListKey}>
                                    {visible.map((row) => (
                                        <li key={row.key}>
                                            <button
                                                type="button"
                                                data-key={row.key}
                                                className={row.key === selected?.key ? "row active" : "row"}
                                                onClick={() => setSelectedKey(row.key)}
                                            >
                                                <StatusBadge status={row.status} />
                                                <span className="row-main">
                                                    <span className="row-title">{row.title}</span>
                                                    <span className="muted row-sub">{row.failure ? row.failure.cause : row.area}</span>
                                                </span>
                                                {row.durationMs !== undefined && <span className="muted row-dur">{formatDuration(row.durationMs)}</span>}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                                <p className="kbd-hint">
                                    <kbd>↑</kbd> <kbd>↓</kbd> or <kbd>j</kbd> <kbd>k</kbd> to move through tests
                                </p>
                            </div>
                            {selected && <TestDetail row={selected} />}
                        </div>
                    )}
                </>
            )}

            {tab === "causes" && (
                <Causes
                    causes={analysis.causes}
                    onOpen={(title) => {
                        setChip("all");
                        setQuery(title);
                        setTab("tests");
                    }}
                />
            )}

            {tab === "areas" && (
                <div className="panel table-wrap">
                    <table className="data">
                        <thead>
                            <tr>
                                <th>Area</th>
                                <th className="num">Total</th>
                                <th className="num">Passed</th>
                                <th className="num">Failed</th>
                            </tr>
                        </thead>
                        <tbody>
                            {analysis.areas.map((area) => (
                                <tr key={area.area}>
                                    <td>{area.area}</td>
                                    <td className="num">{area.total}</td>
                                    <td className="num">{area.passed}</td>
                                    <td className="num">
                                        {area.failed ? <StatusBadge status="failed" /> : null} {area.failed}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </>
    );
}

function Causes({ causes, onOpen }: { causes: CauseGroup[]; onOpen: (title: string) => void }) {
    if (causes.length === 0) return <Empty title="No failures in this run" />;
    return (
        <>
            {causes.map((group) => (
                <details key={group.cause} className="cause panel" open>
                    <summary>
                        <CategoryTag category={group.category} /> <strong>{group.tests.length}×</strong> {group.cause}
                    </summary>
                    <pre>{group.reason}</pre>
                    <ul>
                        {group.tests.map((test) => (
                            <li key={`${test.file}:${test.line}:${test.title}`}>
                                <button type="button" className="link" onClick={() => onOpen(test.title)}>
                                    {test.title}
                                </button>{" "}
                                <span className="muted">
                                    {test.file}:{test.line}
                                    {test.retries ? ` · ${retryCount(test.retries)}` : ""}
                                </span>
                            </li>
                        ))}
                    </ul>
                </details>
            ))}
        </>
    );
}
