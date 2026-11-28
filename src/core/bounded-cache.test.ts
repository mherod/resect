import { describe, expect, test } from "bun:test";
import {
	enforceCacheLimit,
	setCacheEntry,
	touchCacheEntry,
	WeightedLruCache,
} from "./bounded-cache.ts";

describe("bounded cache groups", () => {
	test("evicts the least recently used key from every map", () => {
		const primary = new Map<string, number>([
			["first", 1],
			["second", 2],
		]);
		const metadata = new Map<string, string>([
			["first", "one"],
			["second", "two"],
		]);

		expect(touchCacheEntry(primary, "first")).toBe(1);
		setCacheEntry(primary, "third", 3);
		setCacheEntry(metadata, "third", "three");
		enforceCacheLimit(primary, [primary, metadata], 2);

		expect([...primary.keys()]).toEqual(["first", "third"]);
		expect([...metadata.keys()].sort()).toEqual(["first", "third"]);
	});

	test("removes every overflow entry from a cache group", () => {
		const primary = new Map<string, number>([
			["first", 1],
			["second", 2],
			["third", 3],
		]);
		const metadata = new Map(primary);

		enforceCacheLimit(primary, [primary, metadata], 1);

		expect([...primary.keys()]).toEqual(["third"]);
		expect([...metadata.keys()]).toEqual(["third"]);
	});
});

describe("weighted cache policy", () => {
	test("only get updates recency and weight pressure evicts as many old entries as needed", () => {
		const removed: string[] = [];
		const cache = new WeightedLruCache<string, number>(8, 4, (key) => {
			removed.push(key);
		});
		cache.set("first", 1, 2);
		cache.set("second", 2, 2);
		cache.set("third", 3, 2);

		expect(cache.get("first")).toBe(1);
		expect(cache.peek("second")).toBe(2);
		expect(cache.set("fourth", 4, 6)).toBeTrue();

		expect(removed).toEqual(["second", "third"]);
		expect(cache.peek("first")).toBe(1);
		expect(cache.peek("fourth")).toBe(4);
		expect(cache.get("second")).toBeUndefined();
		expect(cache.peek("third")).toBeUndefined();
		expect(cache.size).toBe(2);
	});

	test("an admitted replacement adjusts the weight and becomes most recent", () => {
		const removed: string[] = [];
		const cache = new WeightedLruCache<string, number>(8, 4, (key) => {
			removed.push(key);
		});
		cache.set("first", 1, 3);
		cache.set("second", 2, 3);
		cache.set("third", 3, 2);

		expect(cache.set("first", 10, 1)).toBeTrue();
		expect(cache.set("fourth", 4, 2)).toBeTrue();
		expect(cache.size).toBe(4);
		expect(removed).toEqual([]);

		expect(cache.set("third", 30, 4)).toBeTrue();
		expect(removed).toEqual(["second"]);
		expect(cache.peek("first")).toBe(10);
		expect(cache.peek("third")).toBe(30);
		expect(cache.peek("fourth")).toBe(4);
		expect(cache.size).toBe(3);
	});

	test("zero weight uses an entry slot and oversized weights leave unrelated entries warm", () => {
		const removed: string[] = [];
		const cache = new WeightedLruCache<string, number>(4, 2, (key) => {
			removed.push(key);
		});
		expect(cache.set("first", 1, 0)).toBeTrue();
		expect(cache.set("second", 2, 0)).toBeTrue();
		expect(cache.set("third", 3, 2)).toBeTrue();
		expect(removed).toEqual(["first"]);

		expect(cache.set("oversized", 4, 5)).toBeFalse();
		expect(cache.size).toBe(2);
		expect(cache.peek("oversized")).toBeUndefined();
		expect(removed).toEqual(["first"]);

		expect(cache.set("third", 30, 5)).toBeFalse();
		expect(cache.peek("third")).toBeUndefined();
		expect(cache.peek("second")).toBe(2);
		expect(removed).toEqual(["first", "third"]);
		expect(cache.set("full", 4, 4)).toBeTrue();
		expect(cache.size).toBe(2);
	});

	test("delete and clear release weight and notify once per removed key", () => {
		const removed: string[] = [];
		const cache = new WeightedLruCache<string, number>(4, 4, (key) => {
			removed.push(key);
		});
		cache.set("first", 1, 4);
		expect(cache.delete("missing")).toBeFalse();
		expect(cache.delete("first")).toBeTrue();
		expect(cache.delete("first")).toBeFalse();
		expect(removed).toEqual(["first"]);
		expect(cache.size).toBe(0);

		expect(cache.set("second", 2, 2)).toBeTrue();
		expect(cache.set("third", 3, 2)).toBeTrue();
		expect(cache.size).toBe(2);
		cache.clear();
		cache.clear();

		expect([...removed].sort()).toEqual(["first", "second", "third"]);
		expect(cache.peek("second")).toBeUndefined();
		expect(cache.peek("third")).toBeUndefined();
		expect(cache.size).toBe(0);
		expect(cache.set("full", 4, 4)).toBeTrue();
		expect(cache.peek("full")).toBe(4);
	});
});
