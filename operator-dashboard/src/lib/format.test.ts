import { describe, expect, it } from "vitest";
import { formatDuration, percent, plural, relativeTime, retryCount, shortCommit } from "./format";

describe("format", () => {
    it("formats durations, percentages and counts", () => {
        expect(formatDuration(42_400)).toBe("42s");
        expect(formatDuration(99_100)).toBe("1m 39s");
        expect(percent(81.25)).toBe("81.3%");
        expect(plural(1, "test")).toBe("1 test");
        expect(plural(3, "test")).toBe("3 tests");
        expect(retryCount(1)).toBe("1 retry");
        expect(retryCount(2)).toBe("2 retries");
        expect(shortCommit("abcdef1234")).toBe("abcdef1");
        expect(shortCommit(null)).toBe("—");
    });

    it("describes recent times relatively and old ones as dates", () => {
        const now = Date.parse("2026-11-05T12:00:00.000Z");
        expect(relativeTime("2026-11-05T11:59:30.000Z", now)).toBe("just now");
        expect(relativeTime("2026-11-05T09:00:00.000Z", now)).toMatch(/3 hours ago/);
        expect(relativeTime("2026-08-01T00:00:00.000Z", now)).not.toMatch(/ago/);
        expect(relativeTime("not a date", now)).toBe("not a date");
    });
});
