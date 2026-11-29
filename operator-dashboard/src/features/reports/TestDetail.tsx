import { useState } from "react";
import { formatDuration, retryCount } from "../../lib/format";
import { CategoryTag, StatusBadge } from "../../ui/Status";
import { TestRow } from "./types";

function CopyButton({ text, label }: { text: string; label: string }) {
    const [copied, setCopied] = useState(false);
    return (
        <button
            type="button"
            className="btn"
            onClick={() => {
                void navigator.clipboard.writeText(text).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1200);
                });
            }}
        >
            {copied ? "✓ Copied" : label}
        </button>
    );
}

/** Playwright code frame: the failing line starts with `>`; highlight it. */
function CodeFrame({ snippet }: { snippet: string }) {
    return (
        <pre className="code">
            {snippet.split("\n").map((line, i) => (
                <span key={i} className={line.startsWith(">") ? "code-hit" : undefined}>
                    {line}
                    {"\n"}
                </span>
            ))}
        </pre>
    );
}

export function TestDetail({ row }: { row: TestRow }) {
    const { failure } = row;
    const rerun = row.file ? `npx playwright test ${row.file}:${row.line}` : undefined;
    const where = failure?.errorLocation;

    return (
        <article className="detail panel" aria-label={`Details for ${row.title}`}>
            <header>
                <StatusBadge status={row.status} /> {failure && <CategoryTag category={failure.category} />}
                <h3>{row.title}</h3>
                <p className="muted">
                    {row.area && <>{row.area} · </>}
                    {row.file && (
                        <code>
                            {row.file}:{row.line}
                        </code>
                    )}
                    {row.durationMs !== undefined && <> · {formatDuration(row.durationMs)}</>}
                    {row.retries > 0 && <> · {retryCount(row.retries)}</>}
                </p>
                <div className="actions">
                    <CopyButton text={row.title} label="Copy test name" />
                    {rerun && <CopyButton text={rerun} label="Copy re-run command" />}
                    {failure && <CopyButton text={failure.reason} label="Copy error" />}
                </div>
            </header>

            {!failure && row.status === "flaky" && (
                <p>Failed at least once, then passed on retry. Treat as unstable until it passes without retries.</p>
            )}
            {!failure && row.status !== "flaky" && row.status !== "failed" && <p className="muted">No problems recorded for this test.</p>}

            {failure && (
                <>
                    <h4>Why it failed</h4>
                    <p className="cause-line">{failure.cause}</p>
                    {failure.failedStep && (
                        <p className="muted">
                            Failed step: <code>{failure.failedStep}</code>
                        </p>
                    )}

                    {(failure.expected !== undefined || failure.received !== undefined) && (
                        <div className="diff">
                            <div className="diff-exp">
                                <span>Expected</span>
                                <code>{failure.expected ?? "—"}</code>
                            </div>
                            <div className="diff-rec">
                                <span>Received</span>
                                <code>{failure.received ?? "—"}</code>
                            </div>
                        </div>
                    )}

                    <h4>Error</h4>
                    <pre>{failure.reason}</pre>

                    {failure.snippet ? (
                        <>
                            <h4>
                                Failing code{" "}
                                {where && (
                                    <span className="muted">
                                        <code>
                                            {where.file}:{where.line}:{where.column}
                                        </code>
                                    </span>
                                )}
                            </h4>
                            <CodeFrame snippet={failure.snippet} />
                        </>
                    ) : (
                        where && (
                            <p className="muted">
                                Failed at{" "}
                                <code>
                                    {where.file}:{where.line}:{where.column}
                                </code>
                            </p>
                        )
                    )}

                    {failure.attempts && failure.attempts.length > 0 && (
                        <>
                            <h4>Attempts</h4>
                            <ol className="attempts">
                                {failure.attempts.map((attempt) => (
                                    <li key={attempt.attempt}>
                                        <strong>{attempt.attempt === 0 ? "First try" : `Retry ${attempt.attempt}`}</strong> ·{" "}
                                        <StatusBadge status={attempt.status === "passed" ? "passed" : "failed"} />{" "}
                                        <span className="muted">
                                            {attempt.status} · {formatDuration(attempt.durationMs)}
                                        </span>
                                        {attempt.error && <div className="muted attempt-error">{attempt.error}</div>}
                                    </li>
                                ))}
                            </ol>
                        </>
                    )}

                    {failure.stack && (
                        <details>
                            <summary>Stack trace</summary>
                            <pre>{failure.stack}</pre>
                        </details>
                    )}
                    {!failure.snippet && !failure.stack && (
                        <p className="muted">This report was written before code frames were captured; re-run the suite for the full detail.</p>
                    )}
                </>
            )}
        </article>
    );
}
