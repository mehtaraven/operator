import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import { createRouter } from "./App";
import { ApiError } from "./lib/http";
import "./styles.css";

const MAX_RETRIES = 2;

const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            // The server caches listings for 30s; refetching sooner gains nothing.
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            // Retry only blips (network, 502/503/504); a 400/403/404 will not fix itself.
            retry: (failureCount, error) => failureCount < MAX_RETRIES && (!(error instanceof ApiError) || error.isTransient),
        },
    },
});

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <QueryClientProvider client={queryClient}>
            <RouterProvider router={createRouter()} />
        </QueryClientProvider>
    </StrictMode>,
);
