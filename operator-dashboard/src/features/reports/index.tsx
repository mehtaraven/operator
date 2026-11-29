import { DashboardFeature } from "../feature";
import { RunDetailPage } from "./RunDetailPage";
import { RunsPage } from "./RunsPage";
import { TrendsPage } from "./TrendsPage";

/** E2E reports, backed by the operator module of developer-portal-ms (/developer-portal/api/operator/reports). */
export const reportsFeature: DashboardFeature = {
    id: "reports",
    nav: [
        { label: "E2E runs", path: "/", matches: (pathname) => pathname === "/" || pathname.startsWith("/runs/") },
        { label: "Trends", path: "/trends" },
    ],
    routes: [
        { path: "/", element: <RunsPage /> },
        { path: "/runs/:id", element: <RunDetailPage /> },
        { path: "/trends", element: <TrendsPage /> },
    ],
};
