/**
 * Bounded least-recently-used cache. `Map` keeps insertion order, so the first key is always the least recently
 * used one: get/set/evict are all O(1) with no extra linked list.
 */
export class LruCache<K, V> {
    private readonly entries = new Map<K, V>();

    constructor(private readonly capacity: number) {
        if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError(`LRU capacity must be a positive integer, got ${capacity}`);
    }

    get size(): number {
        return this.entries.size;
    }

    get(key: K): V | undefined {
        if (!this.entries.has(key)) return undefined;
        const value = this.entries.get(key) as V;
        // Re-insert to mark as most recently used.
        this.entries.delete(key);
        this.entries.set(key, value);
        return value;
    }

    set(key: K, value: V): void {
        this.entries.delete(key);
        this.entries.set(key, value);
        if (this.entries.size > this.capacity) {
            const oldest = this.entries.keys().next().value as K;
            this.entries.delete(oldest);
        }
    }
}
