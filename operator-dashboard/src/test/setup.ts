import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

/**
 * Recent Node versions (25+) define their own `localStorage` global that is unusable without a flag and hides jsdom's.
 * Fall back to a minimal in-memory Storage so tests behave the same on every Node version. Browsers are unaffected.
 */
if (typeof localStorage === "undefined" || typeof localStorage.getItem !== "function") {
    const data = new Map<string, string>();
    const memoryStorage: Storage = {
        get length() {
            return data.size;
        },
        clear: () => data.clear(),
        getItem: (key) => data.get(key) ?? null,
        key: (index) => [...data.keys()][index] ?? null,
        removeItem: (key) => void data.delete(key),
        setItem: (key, value) => void data.set(key, String(value)),
    };
    Object.defineProperty(globalThis, "localStorage", { value: memoryStorage, configurable: true });
}

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});
