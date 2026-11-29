import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { THEME_STORAGE_KEY, useTheme } from "./useTheme";

describe("useTheme (shared with the developer portal)", () => {
    beforeEach(() => {
        localStorage.clear();
        delete document.documentElement.dataset.theme;
    });

    it("uses the same storage key the portal uses", () => {
        expect(THEME_STORAGE_KEY).toBe("theme");
    });

    it("starts from the portal's saved choice and applies it as data-theme on <html>", () => {
        localStorage.setItem("theme", "dark");
        const { result } = renderHook(() => useTheme());
        expect(result.current[0]).toBe("dark");
        expect(document.documentElement.dataset.theme).toBe("dark");
    });

    it("saves a toggle where the portal will read it", () => {
        localStorage.setItem("theme", "light");
        const { result } = renderHook(() => useTheme());
        act(() => result.current[1]());
        expect(result.current[0]).toBe("dark");
        expect(localStorage.getItem("theme")).toBe("dark");
        expect(document.documentElement.dataset.theme).toBe("dark");
        act(() => result.current[1]());
        expect(localStorage.getItem("theme")).toBe("light");
    });

    it("ignores an unknown stored value and falls back to the OS preference", () => {
        localStorage.setItem("theme", "sepia");
        const { result } = renderHook(() => useTheme());
        expect(["light", "dark"]).toContain(result.current[0]);
    });
});
