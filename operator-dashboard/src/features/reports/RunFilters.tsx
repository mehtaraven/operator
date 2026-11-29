import { ReactNode } from "react";
import { useBranches } from "./api";
import { RunFilter } from "./types";

/** Branch + mode selectors. Options come from the server (`/branches`); filtering happens server-side. */
export function RunFilters({ filter, onChange, children }: { filter: RunFilter; onChange: (next: RunFilter) => void; children?: ReactNode }) {
    const branches = useBranches();
    return (
        <div className="filters">
            <label>
                Branch
                <select
                    value={filter.branch ?? ""}
                    onChange={(event) => onChange({ ...filter, branch: event.target.value || undefined })}
                    disabled={branches.isPending}
                >
                    <option value="">All</option>
                    {branches.data?.map((branch) => (
                        <option key={branch.branch} value={branch.branch}>
                            {branch.branch} ({branch.runs})
                        </option>
                    ))}
                </select>
            </label>
            <label>
                Mode
                <select
                    value={filter.mode ?? ""}
                    onChange={(event) => onChange({ ...filter, mode: (event.target.value || undefined) as RunFilter["mode"] })}
                >
                    <option value="">All</option>
                    <option value="mock">mock</option>
                    <option value="real">real</option>
                </select>
            </label>
            {children}
        </div>
    );
}
