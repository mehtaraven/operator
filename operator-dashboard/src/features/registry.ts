import { DashboardFeature } from "./feature";
import { reportsFeature } from "./reports";

/** Every feature in the dashboard, in top-bar order. Routes and navigation are generated from this list. */
export const features: readonly DashboardFeature[] = [reportsFeature];
