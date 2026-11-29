import { useCallback, useEffect, useState } from "react";

export type Theme = "light" | "dark";

/**
 * The developer portal (Docusaurus) stores its light/dark choice under `localStorage.theme` and sets `data-theme` on <html>.
 * The dashboard is served from the same origin, so using the same key and attribute shares the preference both ways.
 */
export const THEME_STORAGE_KEY = "theme";

function initialTheme(): Theme {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Follows the OS theme until the user picks one; the choice is remembered and shared with the portal. */
export function useTheme(): [Theme, () => void] {
    const [theme, setTheme] = useState<Theme>(initialTheme);
    useEffect(() => {
        document.documentElement.dataset.theme = theme;
    }, [theme]);
    const toggle = useCallback(() => {
        setTheme((current) => {
            const next = current === "dark" ? "light" : "dark";
            localStorage.setItem(THEME_STORAGE_KEY, next);
            return next;
        });
    }, []);
    return [theme, toggle];
}
