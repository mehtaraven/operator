import { ConfigError, HttpError, badRequest, notFound, upstreamUnavailable } from "../shared/errors";
import { asyncHandler } from "../shared/async-handler";
import { createLogger } from "../shared/logger";
import { LruCache } from "../shared/lru-cache";
import { mapWithConcurrency } from "../shared/pool";
import { SingleFlight } from "../shared/single-flight";
import { topK } from "../shared/top-k";
import { intInRange, optionalEnum, optionalString } from "../shared/validate";

describe("LruCache", () => {
    it("evicts the least recently used entry, counting reads as use", () => {
        const cache = new LruCache<string, number>(2);
        cache.set("a", 1);
        cache.set("b", 2);
        expect(cache.get("a")).toBe(1); // a is now most recent
        cache.set("c", 3);
        expect(cache.get("b")).toBeUndefined();
        expect(cache.get("a")).toBe(1);
        expect(cache.get("c")).toBe(3);
        expect(cache.size).toBe(2);
    });

    it("overwrites without growing and rejects a bad capacity", () => {
        const cache = new LruCache<string, number>(1);
        cache.set("a", 1);
        cache.set("a", 2);
        expect(cache.size).toBe(1);
        expect(cache.get("a")).toBe(2);
        expect(() => new LruCache(0)).toThrow(RangeError);
        expect(() => new LruCache(1.5)).toThrow(RangeError);
    });
});

describe("SingleFlight", () => {
    it("shares one in-flight call per key and forgets it once settled", async () => {
        const flight = new SingleFlight<string, number>();
        let calls = 0;
        const task = async () => {
            calls += 1;
            return calls;
        };
        const [a, b] = await Promise.all([flight.run("k", task), flight.run("k", task)]);
        expect([a, b, calls]).toEqual([1, 1, 1]);
        expect(await flight.run("k", task)).toBe(2);
    });

    it("forgets failed calls too", async () => {
        const flight = new SingleFlight<string, number>();
        await expect(flight.run("k", () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
        await expect(flight.run("k", async () => 7)).resolves.toBe(7);
    });
});

describe("mapWithConcurrency", () => {
    it("keeps order and never exceeds the concurrency limit", async () => {
        let running = 0;
        let peak = 0;
        const result = await mapWithConcurrency([5, 1, 4, 2, 3], 2, async (value, index) => {
            running += 1;
            peak = Math.max(peak, running);
            await new Promise((resolve) => setTimeout(resolve, value));
            running -= 1;
            return `${index}:${value}`;
        });
        expect(result).toEqual(["0:5", "1:1", "2:4", "3:2", "4:3"]);
        expect(peak).toBe(2);
    });

    it("handles empty input and rejects a bad limit", async () => {
        await expect(mapWithConcurrency([], 3, async () => 1)).resolves.toEqual([]);
        await expect(mapWithConcurrency([1], 0, async () => 1)).rejects.toThrow(RangeError);
    });
});

describe("topK", () => {
    const byValue = (a: number, b: number) => a - b;

    it("matches a full sort on random input", () => {
        for (let trial = 0; trial < 50; trial++) {
            const items = Array.from({ length: Math.floor(Math.random() * 200) }, () => Math.floor(Math.random() * 1000));
            const k = Math.floor(Math.random() * 15);
            expect(topK(items, k, byValue)).toEqual([...items].sort((a, b) => b - a).slice(0, k));
        }
    });

    it("returns nothing for k <= 0 and everything (sorted) when k exceeds n", () => {
        expect(topK([3, 1, 2], 0, byValue)).toEqual([]);
        expect(topK([3, 1, 2], 10, byValue)).toEqual([3, 2, 1]);
    });
});

describe("validate", () => {
    it("reads optional strings, enums and bounded ints", () => {
        expect(optionalString({ a: "dev" }, "a", /^[a-z]+$/, 10)).toBe("dev");
        expect(optionalString({ a: "" }, "a", /^[a-z]+$/, 10)).toBeUndefined();
        expect(optionalEnum({ m: "mock" }, "m", ["mock", "real"])).toBe("mock");
        expect(optionalEnum({}, "m", ["mock", "real"])).toBeUndefined();
        expect(intInRange({ n: "5" }, "n", { min: 1, max: 10, fallback: 3 })).toBe(5);
        expect(intInRange({}, "n", { min: 1, max: 10, fallback: 3 })).toBe(3);
    });

    it.each([
        () => optionalString({ a: "DEV" }, "a", /^[a-z]+$/, 10),
        () => optionalString({ a: "abcdefghijk" }, "a", /^[a-z]+$/, 10),
        () => optionalString({ a: ["x", "y"] }, "a", /^[a-z]+$/, 10),
        () => optionalEnum({ m: "other" }, "m", ["mock", "real"]),
        () => intInRange({ n: "1.5" }, "n", { min: 1, max: 10, fallback: 3 }),
        () => intInRange({ n: "11" }, "n", { min: 1, max: 10, fallback: 3 }),
        () => intInRange({ n: "-1" }, "n", { min: 1, max: 10, fallback: 3 }),
    ])("rejects bad input with a 400 (%#)", (read) => {
        expect(read).toThrow(expect.objectContaining({ status: 400 }));
    });
});

describe("errors", () => {
    it("carry status, code and headers", () => {
        expect(badRequest("x")).toMatchObject({ status: 400, code: "BAD_REQUEST", message: "x", name: "HttpError" });
        expect(notFound("x")).toMatchObject({ status: 404 });
        expect(upstreamUnavailable("x", 9)).toMatchObject({ status: 503, headers: { "Retry-After": "9" }, reason: undefined });
        expect(upstreamUnavailable("x", 9, "AccessDenied")).toMatchObject({ reason: "AccessDenied" });
        expect(new ConfigError("bad")).toBeInstanceOf(Error);
        expect(new HttpError(418, "TEAPOT", "short")).toBeInstanceOf(Error);
    });
});

describe("logger", () => {
    it("writes JSON lines above the threshold, with bindings and serialized errors", () => {
        const lines: string[] = [];
        const log = createLogger("info", { service: "test" }, (line) => lines.push(line)).child({ requestId: "r1" });
        log.debug("hidden");
        log.info("shown", { n: 1 });
        log.warn("warned");
        log.error("failed", { err: new Error("boom") });
        const parsed = lines.map((line) => JSON.parse(line));
        expect(parsed.map((entry) => entry.level)).toEqual(["info", "warn", "error"]);
        expect(parsed[0]).toMatchObject({ message: "shown", service: "test", requestId: "r1", n: 1 });
        expect(parsed[2].err).toMatchObject({ name: "Error", message: "boom" });
    });
});

describe("asyncHandler", () => {
    it("passes a rejected promise to next() instead of leaving the request hanging (Express 4)", async () => {
        const failure = new Error("boom");
        const next = jest.fn();
        asyncHandler(async () => Promise.reject(failure))({} as never, {} as never, next);
        await new Promise((resolve) => setImmediate(resolve));
        expect(next).toHaveBeenCalledWith(failure);
    });

    it("does not call next() when the handler succeeds", async () => {
        const next = jest.fn();
        asyncHandler(async () => "done")({} as never, {} as never, next);
        await new Promise((resolve) => setImmediate(resolve));
        expect(next).not.toHaveBeenCalled();
    });
});
