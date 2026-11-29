import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { RunDetailPage } from "./RunDetailPage";
import { RunDetail } from "./types";

const run: RunDetail = {
    id: "ZGV2.102",
    meta: {
        finishedAt: "2026-10-17T14:00:00.000Z",
        status: "failed",
        environment: "ci",
        hostPage: "http://localhost:3000",
        cluster: "k8",
        tla: "DEMO",
        durationMs: 99_100,
        mode: "mock",
        branch: "dev",
        commit: "abcdef1234",
        buildNumber: "102",
        buildLink: null,
    },
    totals: { total: 3, passed: 2, failed: 1, skipped: 0, flaky: 1 },
    passRate: 66.7,
    analysis: {
        tests: [
            {
                key: "a::expiry",
                title: "expiry rejects past date",
                area: "card",
                file: "a",
                line: 1,
                status: "failed",
                retries: 1,
                failure: { title: "expiry rejects past date", file: "a", line: 1, reason: "Expected x", retries: 1, category: "regression", cause: "assertion" },
            },
            { key: "a::shaky", title: "empty state shown", area: "wallets", file: "a", line: 2, status: "flaky", retries: 1 },
            { key: "a::ok", title: "saves card", area: "card", file: "a", line: 3, status: "passed", retries: 0 },
        ],
        counts: { passed: 1, failed: 1, flaky: 1, skipped: 0, environment: 0, regression: 1 },
        causes: [{ cause: "assertion", category: "regression", reason: "Expected x", tests: [{ title: "expiry rejects past date", file: "a", line: 1, retries: 1 }] }],
        areas: [{ area: "card", total: 2, passed: 1, failed: 1 }],
    },
};

function renderPage() {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(run), { status: 200 }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <MemoryRouter initialEntries={["/runs/ZGV2.102"]}>
                <Routes>
                    <Route path="/runs/:id" element={<RunDetailPage />} />
                </Routes>
            </MemoryRouter>
        </QueryClientProvider>,
    );
}

describe("RunDetailPage", () => {
    it("renders the server's analysis: headline, counts and failures first", async () => {
        renderPage();
        expect(await screen.findByRole("heading", { name: "Build #102" })).toBeInTheDocument();
        expect(screen.getByText(/1 test failed · 1 likely regression, 0 likely environment/)).toBeInTheDocument();
        expect(globalThis.fetch).toHaveBeenCalledWith("/developer-portal/api/operator/reports/runs/ZGV2.102", expect.anything());
        // Starts on the failed chip because the run failed; counts come straight from analysis.counts.
        expect(screen.getByRole("button", { name: /Failed 1/, pressed: true })).toBeInTheDocument();
        expect(screen.getByRole("heading", { name: "expiry rejects past date" })).toBeInTheDocument();
    });

    it("filters and searches the loaded rows locally", async () => {
        renderPage();
        fireEvent.click(await screen.findByRole("button", { name: /^All 3/ }));
        expect(screen.getAllByRole("listitem")).toHaveLength(3);
        fireEvent.change(screen.getByRole("searchbox", { name: "Search tests" }), { target: { value: "wallets" } });
        expect(screen.getAllByRole("listitem")).toHaveLength(1);
        expect(screen.getByText(/Failed at least once, then passed on retry/)).toBeInTheDocument();
    });

    it("shows the error message and a retry when the run cannot load", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: "Run not found" } }), { status: 404 }));
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(
            <QueryClientProvider client={client}>
                <MemoryRouter initialEntries={["/runs/ZGV2.9"]}>
                    <Routes>
                        <Route path="/runs/:id" element={<RunDetailPage />} />
                    </Routes>
                </MemoryRouter>
            </QueryClientProvider>,
        );
        expect(await screen.findByText("Run not found")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    });
});
