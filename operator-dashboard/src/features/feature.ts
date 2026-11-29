import { RouteObject } from "react-router-dom";

export interface NavItem {
    label: string;
    path: string;
    /** Whether this item is "current" for a pathname; defaults to an exact match. */
    matches?: (pathname: string) => boolean;
}

/**
 * A dashboard feature: its pages and top-bar links. Mirrors the backend module's feature folders
 * (developer-portal-ms modules/operator-ms/<feature>/). To add one, create `features/<name>/` with an `index.tsx`
 * exporting a DashboardFeature, then add it to `registry.ts`.
 */
export interface DashboardFeature {
    id: string;
    nav: NavItem[];
    routes: RouteObject[];
}
