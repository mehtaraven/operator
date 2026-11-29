/**
 * The `k` highest-ranked items, best first, in O(n log k) time and O(k) memory.
 * Keeps a min-heap of the current best `k`; each new item only has to beat the heap root (the worst kept item).
 *
 * @param rank comparator: positive when `a` ranks above `b`, negative when below, 0 when equal.
 */
export function topK<T>(items: Iterable<T>, k: number, rank: (a: T, b: T) => number): T[] {
    if (k <= 0) return [];
    const heap: T[] = [];
    const ranksBelow = (i: number, j: number): boolean => rank(heap[i], heap[j]) < 0;
    const swap = (i: number, j: number): void => {
        [heap[i], heap[j]] = [heap[j], heap[i]];
    };
    const siftUp = (start: number): void => {
        let i = start;
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (!ranksBelow(i, parent)) return;
            swap(i, parent);
            i = parent;
        }
    };
    const siftDown = (start: number): void => {
        let i = start;
        for (;;) {
            const left = 2 * i + 1;
            const right = left + 1;
            let lowest = i;
            if (left < heap.length && ranksBelow(left, lowest)) lowest = left;
            if (right < heap.length && ranksBelow(right, lowest)) lowest = right;
            if (lowest === i) return;
            swap(i, lowest);
            i = lowest;
        }
    };

    for (const item of items) {
        if (heap.length < k) {
            heap.push(item);
            siftUp(heap.length - 1);
        } else if (rank(item, heap[0]) > 0) {
            heap[0] = item;
            siftDown(0);
        }
    }
    return heap.sort((a, b) => rank(b, a));
}
