/**
 * Collapses concurrent calls for the same key into one in-flight promise, so ten dashboard tabs opening at once
 * cause one S3 request, not ten (cache-stampede protection). The entry is dropped as soon as the call settles.
 */
export class SingleFlight<K, V> {
    private readonly inFlight = new Map<K, Promise<V>>();

    run(key: K, task: () => Promise<V>): Promise<V> {
        const existing = this.inFlight.get(key);
        if (existing) return existing;
        const promise = task().finally(() => this.inFlight.delete(key));
        this.inFlight.set(key, promise);
        return promise;
    }
}
