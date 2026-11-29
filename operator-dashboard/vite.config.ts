/// <reference types="vitest" />
import react from "@vitejs/plugin-react";
import { ProxyOptions, defineConfig } from "vite";

// Vite loads this file in Node; declare just what is read so the app does not need @types/node.
declare const process: { env: Record<string, string | undefined> };

/**
 * Served by developer-portal-ms at /operator/home/ (services/developer-portal-ms/modules/operator-ms).
 *
 * The browser always calls /developer-portal/api/operator/*, which the operator module serves at exactly that path, so the dev
 * proxy needs no rewriting. Where it goes:
 * - default: the full developer-portal-ms (`npm run dev` in developer-portal-ms, port 7373; its dev mode skips Auth0).
 * - DEVELOPER_PORTAL_MS=http://localhost:7575: the module's standalone dev server (`npm run dev:operator`, sample reports,
 *   no Auth0/Mongo/Oracle).
 */
const API_PREFIX = "/developer-portal/api/operator";
const apiTarget = process.env.DEVELOPER_PORTAL_MS ?? "http://localhost:7373";

const apiProxy: ProxyOptions = { target: apiTarget, changeOrigin: true };

export default defineConfig({
    base: "/operator/home/",
    plugins: [react()],
    server: {
        port: 4100,
        strictPort: true,
        proxy: { [API_PREFIX]: apiProxy },
    },
    build: { outDir: "build", sourcemap: true },
    test: {
        environment: "jsdom",
        globals: true,
        setupFiles: ["src/test/setup.ts"],
    },
});
