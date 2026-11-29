/** Display formatting only. Numbers (pass rates, counts, averages) come computed from the server. */

export function formatDuration(ms: number): string {
    const seconds = Math.round(ms / 1000);
    return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function formatDate(iso: string): string {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

const MINUTE = 60;
const HOUR = 3600;
const DAY = 86400;

/** "3 hours ago"; the plain date for anything older than a month. */
export function relativeTime(iso: string, now = Date.now()): string {
    const then = Date.parse(iso);
    if (Number.isNaN(then)) return iso;
    const seconds = Math.round((now - then) / 1000);
    if (seconds < 45) return "just now";
    const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
    if (seconds < HOUR) return rtf.format(-Math.round(seconds / MINUTE), "minute");
    if (seconds < DAY) return rtf.format(-Math.round(seconds / HOUR), "hour");
    if (seconds < DAY * 30) return rtf.format(-Math.round(seconds / DAY), "day");
    return new Date(then).toLocaleDateString();
}

export const shortCommit = (commit: string | null): string => (commit ? commit.slice(0, 7) : "—");

export const percent = (value: number): string => `${Math.round(value * 10) / 10}%`;

export const count = (value: number): string => String(Math.round(value));

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

export const retryCount = (n: number): string => `${n} ${n === 1 ? "retry" : "retries"}`;
