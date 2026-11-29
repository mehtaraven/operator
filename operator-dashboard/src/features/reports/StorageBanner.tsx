import { useStorageStatus } from "./api";

/** What a staff member can do about each known reason; anything else gets the generic text. */
const HINTS: Record<string, string> = {
    AccessDenied: "The portal's AWS role is not allowed to read the reports bucket. Ask the bucket owner to grant it read access.",
    NoSuchBucket: "The reports bucket does not exist or the name is wrong.",
    CredentialsProviderError: "The portal server has no AWS credentials. Ask DevOps whether its pod has an AWS role.",
};

/**
 * Shown above the data when report storage cannot be read, with the short reason from the server. Renders nothing while loading
 * and while storage is reachable, so a healthy dashboard looks exactly as before.
 */
export function StorageBanner() {
    const status = useStorageStatus();
    if (status.isPending || status.isError || status.data.reachable) return null;
    const { reason = "Unavailable", source, bucket } = status.data;
    return (
        <section className="banner banner-failed" role="alert">
            <span className="banner-icon" aria-hidden="true">
                !
            </span>
            <div className="grow">
                <strong>Cannot read the e2e reports ({source})</strong>
                <span className="muted">
                    {HINTS[reason] ?? "Report storage is unavailable right now."} Reason: <code>{reason}</code>
                    {bucket ? (
                        <>
                            {" "}
                            · bucket <code>{bucket}</code>
                        </>
                    ) : null}
                </span>
            </div>
        </section>
    );
}
