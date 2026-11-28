export const MAX_PROJECT_CACHE_ENTRIES = 32;

interface CacheKeyStore<Key> {
	delete(key: Key): boolean;
}

/** Create one reset operation for a cache and all its companion maps. */
export function createCacheResetter(
	...caches: { clear(): void }[]
): () => void {
	return () => {
		for (const cache of caches) {
			cache.clear();
		}
	};
}

/** Mark a cache hit as most recently used without changing its value. */
export function touchCacheEntry<Key, Value>(
	cache: Map<Key, Value>,
	key: Key
): Value | undefined {
	if (!cache.has(key)) {
		return undefined;
	}
	const value = cache.get(key) as Value;
	cache.delete(key);
	cache.set(key, value);
	return value;
}

/** Store a value as the most recently used entry. */
export function setCacheEntry<Key, Value>(
	cache: Map<Key, Value>,
	key: Key,
	value: Value
): void {
	cache.delete(key);
	cache.set(key, value);
}

/** Retain complete entries within both an estimated weight and an entry cap. */
export class WeightedLruCache<Key, Value> {
	private readonly entries = new Map<Key, { value: Value; weight: number }>();
	private readonly maxWeight: number;
	private readonly maxEntries: number;
	private readonly onDelete: ((key: Key) => void) | undefined;
	private retainedWeight = 0;

	constructor(
		maxWeight: number,
		maxEntries = MAX_PROJECT_CACHE_ENTRIES,
		onDelete?: (key: Key) => void
	) {
		this.maxWeight = maxWeight;
		this.maxEntries = maxEntries;
		this.onDelete = onDelete;
	}

	get size(): number {
		return this.entries.size;
	}

	get(key: Key): Value | undefined {
		return touchCacheEntry(this.entries, key)?.value;
	}

	peek(key: Key): Value | undefined {
		return this.entries.get(key)?.value;
	}

	set(key: Key, value: Value, weight: number): boolean {
		if (weight > this.maxWeight || this.maxEntries === 0) {
			this.delete(key);
			return false;
		}
		this.retainedWeight += weight - (this.entries.get(key)?.weight ?? 0);
		setCacheEntry(this.entries, key, { value, weight });
		while (
			this.retainedWeight > this.maxWeight ||
			this.size > this.maxEntries
		) {
			const oldest = this.entries.keys().next();
			if (oldest.done) {
				break;
			}
			this.delete(oldest.value);
		}
		return true;
	}

	delete(key: Key): boolean {
		const entry = this.entries.get(key);
		if (!entry) {
			return false;
		}
		this.entries.delete(key);
		this.retainedWeight -= entry.weight;
		this.onDelete?.(key);
		return true;
	}

	clear(): void {
		for (const key of this.entries.keys()) {
			this.delete(key);
		}
	}
}

/**
 * Bound a group of maps that share keys, using the primary map's insertion
 * order as the LRU order and evicting dependent metadata with the same key.
 */
export function enforceCacheLimit<Key>(
	primary: ReadonlyMap<Key, unknown>,
	cacheGroup: readonly CacheKeyStore<Key>[],
	maxEntries = MAX_PROJECT_CACHE_ENTRIES
): void {
	while (primary.size > maxEntries) {
		const oldest = primary.keys().next();
		if (oldest.done) {
			return;
		}
		for (const cache of cacheGroup) {
			cache.delete(oldest.value);
		}
	}
}
