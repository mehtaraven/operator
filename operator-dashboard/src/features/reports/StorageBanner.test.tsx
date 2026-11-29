import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StorageBanner } from "./StorageBanner";

/** Let the query settle inside act() so React does not warn about updates outside of it. */
const settle = () =>
    act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
    });

function renderBanner(status: unknown, httpStatus = 200) {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(status), { status: httpStatus }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <StorageBanner />
        </QueryClientProvider>,
    );
}

describe("StorageBanner", () => {
    it("explains an access problem with the short reason and the bucket", async () => {
        renderBanner({ source: "s3", reachable: false, reason: "AccessDenied", bucket: "paymentus-web-sdk-e2e-reports" });
        expect(await screen.findByRole("alert")).toHaveTextContent("Cannot read the e2e reports (s3)");
        expect(screen.getByRole("alert")).toHaveTextContent("AccessDenied");
        expect(screen.getByRole("alert")).toHaveTextContent("not allowed to read the reports bucket");
        expect(screen.getByRole("alert")).toHaveTextContent("paymentus-web-sdk-e2e-reports");
        expect(globalThis.fetch).toHaveBeenCalledWith("/developer-portal/api/operator/reports/status", expect.anything());
    });

    it("falls back to a generic hint for an unknown reason", async () => {
        renderBanner({ source: "s3", reachable: false, reason: "SomethingNew" });
        expect(await screen.findByRole("alert")).toHaveTextContent("Report storage is unavailable right now");
    });

    it("renders nothing when storage is reachable", async () => {
        const { container } = renderBanner({ source: "s3", reachable: true });
        await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
        await settle();
        expect(container).toBeEmptyDOMElement();
    });

    it("renders nothing (and does not break the page) when the status call itself fails", async () => {
        const { container } = renderBanner({ error: { code: "FORBIDDEN", message: "no" } }, 403);
        await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
        await settle();
        expect(container).toBeEmptyDOMElement();
    });
});
